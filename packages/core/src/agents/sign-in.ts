import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { hashKey } from '../access/access.guard.js';
import type { Staff } from '../access/callers.js';
import { can, canGive } from '../access/permissions.js';
import { audit } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { agentKeys, agentTokens, oauthClients, roles, stores } from '../db/schema.js';
import { AppError, forbidden, invalid } from '../errors.js';
import { OutsideCallError, OutsideCalls } from '../http/outside-calls.js';
import { PublicAddress } from '../http/public-address.js';
import { KEY_DAYS } from './agent-keys.js';

/*
 * Sign-in for agents (OAuth 2.1, as the MCP authorization spec asks): an app such as Claude or ChatGPT is given the
 * store's MCP address, a person there signs in and allows it with one of the store's roles, and the app gets tokens
 * for a new agent key. From then on it is an agent like any other: its role, a person's approval for money and what
 * cannot be undone, its calls an hour, and its name in Activity. Stopping the key cuts the app off at once.
 */

/** An access token works for an hour; the app renews it with its refresh token, which works once. */
export const ACCESS_SECONDS = 3600;
const CODE_SECONDS = 600;
export const SIGN_IN_DAYS = 90;
/** Apps that registered and never signed in are forgotten after a day; no more than this many wait at once. */
const WAITING_APPS = 500;

type Kind = 'code' | 'access' | 'refresh';
const PREFIX: Record<Kind, string> = { code: 'ac', access: 'at', refresh: 'ar' };
/** A sign-in token: its kind, its store (22 characters), and 32 random bytes. */
export const SIGN_IN_TOKEN = /^a[ctr]_[A-Za-z0-9_-]{65}$/;

/** Each token carries its store, so it is looked for inside that store only, like everything else. */
export function makeToken(kind: Kind, storeId: string): string {
  const store = Buffer.from(storeId.replaceAll('-', ''), 'hex').toString('base64url');
  return `${PREFIX[kind]}_${store}${randomBytes(32).toString('base64url')}`;
}

export function storeOfToken(token: string, kind: Kind): string | null {
  if (!SIGN_IN_TOKEN.test(token) || !token.startsWith(`${PREFIX[kind]}_`)) return null;
  const hex = Buffer.from(token.slice(3, 25), 'base64url').toString('hex');
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** PKCE: the app proves it is the one that started the sign-in. Only S256. */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const made = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const given = Buffer.from(challenge);
  return made.length === given.length && timingSafeEqual(made, given);
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An address an app may be sent back to: https, or this computer for an app running on it. */
export function returnAllowed(address: string): boolean {
  const url = URL.parse(address);
  if (!url || url.hash || url.username || url.password) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
}

/** Exactly one the app registered; on this computer, whatever port it opened (RFC 8252). */
export function returnMatches(registered: readonly string[], given: string): boolean {
  if (registered.includes(given)) return true;
  const url = URL.parse(given);
  if (!url || url.protocol !== 'http:' || !LOOPBACK.has(url.hostname) || url.hash) return false;
  return registered.some((each) => {
    const known = URL.parse(each);
    return (
      known?.protocol === 'http:' &&
      known.hostname === url.hostname &&
      known.pathname === url.pathname &&
      known.search === url.search
    );
  });
}

const text = (max: number) => z.string().max(max).optional();

/** What an app sends to start signing in, as the dashboard passes it on. Checked by hand, to answer as OAuth asks. */
export const signInRequest = z.object({
  client_id: text(2000),
  redirect_uri: text(2000),
  response_type: text(50),
  code_challenge: text(200),
  code_challenge_method: text(20),
  resource: text(2000),
  state: text(2000),
  scope: text(2000),
});
export type SignInRequestInput = z.output<typeof signInRequest>;

export const signInDecision = signInRequest.extend({
  decision: z.enum(['allow', 'deny']),
  roleId: z.uuid().optional(),
  days: z.literal(KEY_DAYS).default(SIGN_IN_DAYS),
});

const registration = z.looseObject({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().trim().max(100).optional(),
});

const metadataDocument = z.looseObject({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(100),
  redirect_uris: z.array(z.string().max(2000)).min(1).max(20),
});

/** An app that may sign in: one that registered here, or one known by the address of its own description (CIMD). */
export interface App {
  id: string;
  name: string;
  redirectUris: string[];
  /** Known by its description's address, rather than registered here. */
  described: boolean;
}

/** A request that cannot be answered to the app, because the app or its address to return to is not right. */
export class NotSendable extends Error {}

/** A request to answer to the app, at the address it gave, with an OAuth error. */
export class SendBack extends Error {
  constructor(
    readonly to: string,
    readonly error: string,
    readonly description: string,
  ) {
    super(description);
  }
}

/** An OAuth error from the token, register or revoke endpoint. */
export class OAuthProblem extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
}

/** A request read and checked: the app, where it goes back to, and the store it wants. */
interface Checked {
  app: App;
  redirectUri: string;
  state: string | undefined;
  codeChallenge: string;
  resource: string;
  store: { id: string; slug: string; name: string };
}

@Injectable()
export class AgentSignIn {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(OutsideCalls) private readonly outside: OutsideCalls,
  ) {}

  get issuer(): string {
    return this.address.origin;
  }

  /** The store's MCP address, which is also the name its tokens are for (the OAuth resource). */
  mcpAddress(storeId: string): string {
    return `${this.issuer}/v1/stores/${storeId}/mcp`;
  }

  /** Where an app reads how to sign in to the store's MCP address (RFC 9728). */
  resourceMetadataAddress(storeId: string): string {
    return `${this.issuer}/.well-known/oauth-protected-resource/v1/stores/${storeId}/mcp`;
  }

  /** How to sign in here (RFC 8414). */
  metadata() {
    const at = (path: string) => `${this.issuer}${path}`;
    return {
      issuer: this.issuer,
      authorization_endpoint: at('/oauth/authorize'),
      token_endpoint: at('/oauth/token'),
      registration_endpoint: at('/oauth/register'),
      revocation_endpoint: at('/oauth/revoke'),
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  /** What the store's MCP address is and who signs apps in to it. Null for a store that does not exist. */
  async resourceMetadata(storeId: string) {
    if (!z.uuid().safeParse(storeId).success) return null;
    const store = await this.store(storeId);
    if (!store) return null;
    return {
      resource: this.mcpAddress(storeId),
      authorization_servers: [this.issuer],
      bearer_methods_supported: ['header'],
      resource_name: store.name,
    };
  }

  /** An app registers itself (RFC 7591). It gets nothing until a person in a store allows it. */
  async register(body: unknown) {
    const read = registration.safeParse(body);
    if (!read.success) throw new OAuthProblem('invalid_client_metadata', 'Send redirect_uris, and client_name.');
    const wrong = read.data.redirect_uris.find((each) => !returnAllowed(each));
    if (wrong !== undefined) {
      throw new OAuthProblem(
        'invalid_redirect_uri',
        `Each redirect URI must be https, or http on localhost or 127.0.0.1: ${wrong.slice(0, 200)}`,
      );
    }
    const name = read.data.client_name || 'An app';
    const made = await this.db.shared(async (tx) => {
      // Registering is open to anyone, so what nobody signed in with is forgotten, and only so many may wait.
      await tx
        .delete(oauthClients)
        .where(and(isNull(oauthClients.lastUsedAt), lt(oauthClients.createdAt, new Date(Date.now() - 86_400_000))));
      const [{ waiting }] = (await tx
        .select({ waiting: sql<number>`count(*)::int` })
        .from(oauthClients)
        .where(isNull(oauthClients.lastUsedAt))) as [{ waiting: number }];
      if (waiting >= WAITING_APPS) return undefined;
      const [row] = await tx
        .insert(oauthClients)
        .values({ name, redirectUris: [...new Set(read.data.redirect_uris)] })
        .returning();
      return row!;
    });
    if (!made)
      throw new OAuthProblem('temporarily_unavailable', 'Too many apps are registering. Try again later.', 429);
    // Only public apps: they prove themselves with PKCE, never with a secret.
    return {
      client_id: made.id,
      client_id_issued_at: Math.floor(made.createdAt.getTime() / 1000),
      client_name: made.name,
      redirect_uris: made.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  /** The start of signing in: checked, then on to the dashboard for a person to allow it. */
  async authorize(query: Record<string, unknown>): Promise<string> {
    const read = signInRequest.safeParse(query);
    if (!read.success) throw new NotSendable('This sign-in request is not complete.');
    const checked = await this.check(read.data);
    const pass = new URLSearchParams();
    for (const [name, value] of Object.entries(read.data)) if (value !== undefined) pass.set(name, value);
    return this.address.dashboard(`/${encodeURIComponent(checked.store.slug)}/agents/allow?${pass}`);
  }

  /** What the dashboard shows the person: the app, where it goes back to, and the roles they may give it. */
  async describe(staff: Staff, input: SignInRequestInput) {
    const checked = await this.forStaff(staff, input);
    const mayAllow = can(staff.permissions, 'agents.edit');
    const all = mayAllow
      ? await this.db.inStore(staff.storeId, (tx) =>
          tx.select({ id: roles.id, name: roles.name, permissions: roles.permissions }).from(roles),
        )
      : [];
    return {
      app: {
        name: checked.app.name,
        id: checked.app.id,
        described: checked.app.described,
        returnsTo: new URL(checked.redirectUri).host,
      },
      mayAllow,
      roles: all
        .filter((role) => canGive(staff.permissions, role.permissions))
        .map((role) => ({ id: role.id, name: role.name })),
      days: [...KEY_DAYS],
      defaultDays: SIGN_IN_DAYS,
    };
  }

  /** The person's answer, sent back to the app: a one-time code for a new agent key, or a refusal. */
  async decide(staff: Staff, input: z.output<typeof signInDecision>): Promise<{ to: string }> {
    const checked = await this.forStaff(staff, input);
    const back = (values: Record<string, string>) => ({ to: this.back(checked, values) });
    if (input.decision === 'deny') {
      return back({ error: 'access_denied', error_description: 'The person did not allow it.' });
    }
    if (!can(staff.permissions, 'agents.edit')) {
      throw forbidden('Only someone who may manage agents can connect an app to this store.');
    }
    if (!input.roleId) throw invalid({ roleId: 'Choose a role' });
    const roleId = input.roleId;
    const code = makeToken('code', staff.storeId);
    await this.db.inStore(staff.storeId, async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, roleId));
      if (!role) throw invalid({ roleId: 'This store has no such role' });
      if (!canGive(staff.permissions, role.permissions)) {
        throw forbidden('This role can do more than you can, so you cannot give it to an app.');
      }
      const name = await freeName(tx, `${checked.app.name} · ${staff.name}`);
      const [key] = await tx
        .insert(agentKeys)
        .values({
          storeId: staff.storeId,
          name,
          roleId: role.id,
          keyHash: null,
          appId: checked.app.id,
          appName: checked.app.name,
          madeBy: staff.name,
          expiresAt: new Date(Date.now() + input.days * 86_400_000),
        })
        .returning();
      await tx.insert(agentTokens).values({
        storeId: staff.storeId,
        keyId: key!.id,
        kind: 'code',
        tokenHash: hashKey(code),
        appId: checked.app.id,
        expiresAt: new Date(Date.now() + CODE_SECONDS * 1000),
        redirectUri: checked.redirectUri,
        codeChallenge: checked.codeChallenge,
        resource: checked.resource,
      });
      await audit(tx, staff, {
        storeId: staff.storeId,
        action: 'agent_key.made',
        subject: name,
        details: { app: checked.app.name, appId: checked.app.id, role: role.name, days: input.days, signedIn: true },
      });
    });
    return back({ code });
  }

  /** The token endpoint: a code for the first tokens, then a refresh token for each next pair. */
  async token(form: Record<string, string>) {
    const clientId = form['client_id'];
    if (!clientId) throw new OAuthProblem('invalid_request', 'Send client_id.');
    if (form['grant_type'] === 'authorization_code') return this.exchange(form, clientId);
    if (form['grant_type'] === 'refresh_token') return this.refresh(form, clientId);
    throw new OAuthProblem('unsupported_grant_type', 'Use authorization_code or refresh_token.');
  }

  /** The app signs out (RFC 7009): its key stops. Answers the same whether or not the token was known. */
  async revoke(form: Record<string, string>): Promise<void> {
    const token = form['token'] ?? '';
    const kind = token.startsWith('at_') ? 'access' : token.startsWith('ar_') ? 'refresh' : undefined;
    const storeId = kind && storeOfToken(token, kind);
    if (!kind || !storeId) return;
    await this.db.inStore(storeId, async (tx) => {
      const [row] = await tx
        .select({ keyId: agentTokens.keyId, appId: agentTokens.appId })
        .from(agentTokens)
        .where(and(eq(agentTokens.tokenHash, hashKey(token)), eq(agentTokens.kind, kind)));
      if (row && (!form['client_id'] || form['client_id'] === row.appId)) {
        await stop(tx, row.keyId, 'The app signed out.');
      }
    });
  }

  private async exchange(form: Record<string, string>, clientId: string) {
    const code = form['code'] ?? '';
    const storeId = storeOfToken(code, 'code');
    if (!storeId) throw new OAuthProblem('invalid_grant', 'This code is not valid.');
    const answer = await this.db.inStore(storeId, async (tx) => {
      const hash = hashKey(code);
      const [row] = await tx
        .update(agentTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(agentTokens.tokenHash, hash), eq(agentTokens.kind, 'code'), isNull(agentTokens.usedAt)))
        .returning();
      if (!row) {
        // A code used twice may have been stolen: the key it gave stops (OAuth 2.1, 4.1.3).
        const [used] = await tx
          .select({ keyId: agentTokens.keyId })
          .from(agentTokens)
          .where(and(eq(agentTokens.tokenHash, hash), eq(agentTokens.kind, 'code')));
        if (used) await stop(tx, used.keyId, 'Its sign-in code was used twice.');
        return grantRefused('This code has been used, or does not exist.');
      }
      if (row.expiresAt.getTime() <= Date.now()) return grantRefused('This code has ended. Sign in again.');
      if (row.appId !== clientId) return grantRefused('This code was given to another app.');
      if (form['redirect_uri'] !== undefined && form['redirect_uri'] !== row.redirectUri) {
        return grantRefused('The redirect_uri is not the one this code was given for.');
      }
      if (!pkceMatches(form['code_verifier'] ?? '', row.codeChallenge!)) {
        return grantRefused('The code_verifier does not match.');
      }
      if (form['resource'] !== undefined && form['resource'] !== row.resource) {
        return { problem: new OAuthProblem('invalid_target', 'The resource is not the one this code was given for.') };
      }
      const key = await workingKey(tx, row.keyId);
      if (!key) return grantRefused('The agent key has been stopped.');
      return { tokens: await this.issue(tx, key, clientId) };
    });
    if ('problem' in answer) throw answer.problem;
    if (isUuid(clientId)) {
      await this.db.shared((tx) =>
        tx.update(oauthClients).set({ lastUsedAt: new Date() }).where(eq(oauthClients.id, clientId)),
      );
    }
    return answer.tokens;
  }

  private async refresh(form: Record<string, string>, clientId: string) {
    const token = form['refresh_token'] ?? '';
    const storeId = storeOfToken(token, 'refresh');
    if (!storeId) throw new OAuthProblem('invalid_grant', 'This refresh token is not valid.');
    if (form['resource'] !== undefined && form['resource'] !== this.mcpAddress(storeId)) {
      throw new OAuthProblem('invalid_target', 'The resource is not the one this token was given for.');
    }
    const answer = await this.db.inStore(storeId, async (tx) => {
      const hash = hashKey(token);
      const [row] = await tx
        .update(agentTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(agentTokens.tokenHash, hash), eq(agentTokens.kind, 'refresh'), isNull(agentTokens.usedAt)))
        .returning();
      if (!row) {
        // A refresh token works once. Used again, it may have been stolen: the key stops, for the app and the thief.
        const [used] = await tx
          .select({ keyId: agentTokens.keyId })
          .from(agentTokens)
          .where(and(eq(agentTokens.tokenHash, hash), eq(agentTokens.kind, 'refresh')));
        if (used) await stop(tx, used.keyId, 'A refresh token was used twice.');
        return grantRefused('This refresh token has been used, or does not exist. Sign in again.');
      }
      if (row.appId !== clientId) return grantRefused('This refresh token was given to another app.');
      if (row.expiresAt.getTime() <= Date.now()) return grantRefused('This refresh token has ended. Sign in again.');
      const key = await workingKey(tx, row.keyId);
      if (!key) return grantRefused('The agent key has been stopped. Sign in again.');
      return { tokens: await this.issue(tx, key, clientId) };
    });
    if ('problem' in answer) throw answer.problem;
    return answer.tokens;
  }

  /** A new access token and refresh token, neither working past the key's own end. */
  private async issue(tx: StoreTx, key: { id: string; expiresAt: Date }, appId: string) {
    const now = Date.now();
    const access = makeToken('access', tx.storeId);
    const refresh = makeToken('refresh', tx.storeId);
    const accessEnds = Math.min(now + ACCESS_SECONDS * 1000, key.expiresAt.getTime());
    // Tokens that have ended are of no more use, used ones included.
    await tx.delete(agentTokens).where(and(eq(agentTokens.keyId, key.id), lt(agentTokens.expiresAt, new Date(now))));
    await tx.insert(agentTokens).values([
      {
        storeId: tx.storeId,
        keyId: key.id,
        kind: 'access',
        tokenHash: hashKey(access),
        appId,
        expiresAt: new Date(accessEnds),
      },
      {
        storeId: tx.storeId,
        keyId: key.id,
        kind: 'refresh',
        tokenHash: hashKey(refresh),
        appId,
        expiresAt: key.expiresAt,
      },
    ]);
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: Math.max(1, Math.floor((accessEnds - now) / 1000)),
      refresh_token: refresh,
    };
  }

  /** The request, for the store the person is in: the dashboard page is the store the app asked for. */
  private async forStaff(staff: Staff, input: SignInRequestInput): Promise<Checked> {
    try {
      const checked = await this.check(input);
      if (checked.store.id !== staff.storeId) throw new NotSendable('This app asked to connect to another store.');
      return checked;
    } catch (error) {
      if (error instanceof NotSendable || error instanceof SendBack) {
        throw new AppError(422, 'SIGN_IN_REQUEST_INVALID', error.message);
      }
      throw error;
    }
  }

  /**
   * Checks a request the way OAuth asks: first the app and where it goes back to, which are never sent back to when
   * wrong; then the rest, which is answered at that address.
   */
  private async check(input: SignInRequestInput): Promise<Checked> {
    const { client_id: clientId, redirect_uri: redirectUri, state } = input;
    if (!clientId) throw new NotSendable('The app did not say who it is (client_id).');
    if (!redirectUri) throw new NotSendable('The app did not say where to go back to (redirect_uri).');
    const app = await this.app(clientId);
    if (!returnAllowed(redirectUri) || !returnMatches(app.redirectUris, redirectUri)) {
      throw new NotSendable('The address to go back to is not one this app registered.');
    }
    const refuse = (error: string, description: string) => {
      const to = new URL(redirectUri);
      to.searchParams.set('error', error);
      to.searchParams.set('error_description', description);
      if (state !== undefined) to.searchParams.set('state', state);
      to.searchParams.set('iss', this.issuer);
      return new SendBack(to.toString(), error, description);
    };
    if (input.response_type !== 'code') throw refuse('unsupported_response_type', 'Use response_type=code.');
    if (input.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(input.code_challenge ?? '')) {
      throw refuse('invalid_request', 'Send a PKCE code_challenge with code_challenge_method=S256.');
    }
    const storeId = this.storeOfResource(input.resource);
    const store = storeId ? await this.store(storeId) : undefined;
    if (!store) throw refuse('invalid_target', 'Send resource: the MCP address of a store here.');
    return { app, redirectUri, state, codeChallenge: input.code_challenge!, resource: input.resource!, store };
  }

  /** The address the app goes back to, with the answer, the state it sent, and who answers (RFC 9207). */
  private back(checked: Checked, values: Record<string, string>): string {
    const to = new URL(checked.redirectUri);
    for (const [name, value] of Object.entries(values)) to.searchParams.set(name, value);
    if (checked.state !== undefined) to.searchParams.set('state', checked.state);
    to.searchParams.set('iss', this.issuer);
    return to.toString();
  }

  private storeOfResource(resource: string | undefined): string | null {
    const prefix = `${this.issuer}/v1/stores/`;
    if (!resource?.startsWith(prefix) || !resource.endsWith('/mcp')) return null;
    const id = resource.slice(prefix.length, -'/mcp'.length);
    return isUuid(id) && this.mcpAddress(id) === resource ? id : null;
  }

  private async store(storeId: string) {
    const [store] = await this.db.inStore(storeId, (tx) =>
      tx.select({ id: stores.id, slug: stores.slug, name: stores.name }).from(stores),
    );
    return store;
  }

  /** The app: registered here, or read from its description's address, which must name itself. */
  private async app(clientId: string): Promise<App> {
    if (isUuid(clientId)) {
      const [row] = await this.db.shared((tx) => tx.select().from(oauthClients).where(eq(oauthClients.id, clientId)));
      if (!row) throw new NotSendable('This app is not registered here. Remove the connector and add it again.');
      return { id: row.id, name: row.name, redirectUris: row.redirectUris, described: false };
    }
    const url = URL.parse(clientId);
    if (!url || url.pathname === '/' || url.hash || this.outside.refuses(clientId)) {
      throw new NotSendable(
        'This app is not registered here, and its client_id is not the https address of its description.',
      );
    }
    let answer;
    try {
      answer = await this.outside.request(clientId, { method: 'GET' });
    } catch (error) {
      if (error instanceof OutsideCallError) throw new NotSendable(`The app's description ${error.message}.`);
      throw error;
    }
    let json: unknown;
    try {
      json = answer.status === 200 ? JSON.parse(answer.body) : undefined;
    } catch {
      json = undefined;
    }
    const read = metadataDocument.safeParse(json);
    if (!read.success || read.data.client_id !== clientId) {
      throw new NotSendable("The app's description could not be read, or does not name itself as its client_id.");
    }
    const redirectUris = read.data.redirect_uris.filter(returnAllowed);
    return { id: clientId, name: read.data.client_name, redirectUris, described: true };
  }
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

const grantRefused = (description: string) => ({ problem: new OAuthProblem('invalid_grant', description) });

async function workingKey(tx: StoreTx, keyId: string) {
  const [key] = await tx
    .select({ id: agentKeys.id, expiresAt: agentKeys.expiresAt })
    .from(agentKeys)
    .where(and(eq(agentKeys.id, keyId), isNull(agentKeys.cancelledAt), gt(agentKeys.expiresAt, new Date())));
  return key;
}

/** Stops a key an app signed in for, and forgets its tokens. Recorded in Activity as the key's own doing. */
async function stop(tx: StoreTx, keyId: string, why: string): Promise<void> {
  const [key] = await tx
    .update(agentKeys)
    .set({ cancelledAt: new Date() })
    .where(and(eq(agentKeys.id, keyId), isNull(agentKeys.cancelledAt)))
    .returning();
  await tx.delete(agentTokens).where(eq(agentTokens.keyId, keyId));
  if (!key) return;
  await audit(
    tx,
    { userId: key.id, name: key.name, agentKeyId: key.id },
    {
      storeId: tx.storeId,
      action: 'agent_key.cancelled',
      subject: key.name,
      details: { why },
    },
  );
}

/** The name, or the name with a number, so no two working keys share one. */
async function freeName(tx: StoreTx, wanted: string): Promise<string> {
  const base = wanted.slice(0, 54);
  const taken = new Set(
    (
      await tx
        .select({ name: agentKeys.name })
        .from(agentKeys)
        .where(and(isNull(agentKeys.cancelledAt), gt(agentKeys.expiresAt, new Date())))
    ).map((row) => row.name),
  );
  if (!taken.has(base)) return base;
  for (let number = 2; ; number++) if (!taken.has(`${base} ${number}`)) return `${base} ${number}`;
}
