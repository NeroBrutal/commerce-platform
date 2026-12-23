import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

/*
 * Sign-in for agents (OAuth), as Claude and ChatGPT do it. The app is the MCP SDK's own client: it finds where to sign
 * in, registers, and trades its code for tokens exactly as it would against any server. The person's part (the
 * dashboard's Allow page) is played through the same endpoints the page calls.
 */

const ISSUER = 'https://api.test';
const BACK = 'http://127.0.0.1:7777/callback';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let demo: string;
let other: string;
let describedApp: Server;
let described: string;

/** The platform's public address is https://api.test: the app's calls are sent to the test server instead. */
const viaTest: typeof fetch = (input, init) => {
  const url = (input instanceof Request ? input.url : String(input)).replace(ISSUER, platform.base);
  return fetch(input instanceof Request ? new Request(url, input) : url, init);
};
const raw = (path: string, init: RequestInit = {}) => fetch(`${platform.base}${path}`, { redirect: 'manual', ...init });

/** An app that signs in, as the SDK expects one: it keeps what it is given, in memory. */
class TestApp implements OAuthClientProvider {
  information?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = '';
  sentTo?: URL;

  constructor(readonly name = 'Test app') {}

  get redirectUrl() {
    return BACK;
  }
  get clientMetadata() {
    return {
      client_name: this.name,
      redirect_uris: [BACK],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }
  state() {
    return 'state-123';
  }
  clientInformation() {
    return this.information;
  }
  saveClientInformation(information: OAuthClientInformationMixed) {
    this.information = information;
  }
  tokens() {
    return this.saved;
  }
  saveTokens(tokens: OAuthTokens) {
    this.saved = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.sentTo = url;
  }
  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }
  codeVerifier() {
    return this.verifier;
  }
}

const mcpOf = (store: string) => `${ISSUER}/v1/stores/${store}/mcp`;
const transportFor = (app: TestApp, store = demo) =>
  new StreamableHTTPClientTransport(new URL(mcpOf(store)), { authProvider: app, fetch: viaTest });

const roleId = async (name: string) =>
  (await admin('GET', `/stores/${demo}/roles`)).body.find((role: { name: string }) => role.name === name).id;

/** Follows the app to the dashboard: the query the Allow page is opened with. */
async function toAllowPage(authorize: URL): Promise<string> {
  const sent = await viaTest(authorize, { redirect: 'manual' });
  expect(sent.status).toBe(302);
  const page = new URL(sent.headers.get('location')!);
  expect(page.origin).toBe('https://dashboard.test');
  expect(page.pathname).toBe('/cedar-and-salt/agents/allow');
  return page.search.slice(1);
}

/** The whole sign-in, from the app's first call to its first tokens. */
async function signIn(app: TestApp, role = 'Manager', as = admin) {
  const client = new Client({ name: app.name, version: '1.0.0' });
  await expect(client.connect(transportFor(app))).rejects.toBeInstanceOf(UnauthorizedError);
  const query = await toAllowPage(app.sentTo!);
  const decided = await as('POST', `/stores/${demo}/agents/sign-in`, {
    ...Object.fromEntries(new URLSearchParams(query)),
    decision: 'allow',
    roleId: await roleId(role),
    days: 30,
  });
  expect(decided.status, JSON.stringify(decided.body)).toBe(200);
  const back = new URL(decided.body.to);
  expect(`${back.origin}${back.pathname}`).toBe(BACK);
  expect(back.searchParams.get('state')).toBe('state-123');
  expect(back.searchParams.get('iss')).toBe(ISSUER);
  const transport = transportFor(app);
  await transport.finishAuth(back.searchParams.get('code')!);
  const connected = new Client({ name: app.name, version: '1.0.0' });
  await connected.connect(transportFor(app));
  return connected;
}

const form = (values: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(values).toString(),
});
const textOf = (result: Awaited<ReturnType<Client['callTool']>>) =>
  (result.content as { type: string; text: string }[])[0]!.text;

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  demo = (await admin('GET', '/me')).body.stores[0].id;
  other = (
    await admin('POST', '/stores', {
      slug: 'sign-in-other',
      name: 'Other store',
      country: 'KW',
      currency: 'KWD',
      languages: ['ar'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    })
  ).body.id;
  // An app known by the address of its own description (CIMD), on this machine.
  describedApp = createServer((request, response) => {
    const self = `http://127.0.0.1:${(describedApp.address() as AddressInfo).port}${request.url}`;
    const name = request.url === '/liar.json' ? 'https://elsewhere.example/app.json' : self;
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ client_id: name, client_name: 'Described app', redirect_uris: [BACK] }));
  });
  await new Promise<void>((resolve) => describedApp.listen(0, '127.0.0.1', resolve));
  described = `http://127.0.0.1:${(describedApp.address() as AddressInfo).port}/app.json`;
});
afterAll(async () => {
  describedApp?.close();
  await platform?.stop();
});

describe('sign-in for agents', () => {
  it('says where to sign in, as apps look for it', async () => {
    const turnedAway = await raw(`/v1/stores/${demo}/mcp`, { method: 'POST' });
    expect(turnedAway.status).toBe(401);
    expect(turnedAway.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${ISSUER}/.well-known/oauth-protected-resource/v1/stores/${demo}/mcp"`,
    );

    const resource = await raw(`/.well-known/oauth-protected-resource/v1/stores/${demo}/mcp`);
    expect(await resource.json()).toEqual({
      resource: mcpOf(demo),
      authorization_servers: [ISSUER],
      bearer_methods_supported: ['header'],
      resource_name: 'Cedar & Salt',
    });
    expect((await raw(`/.well-known/oauth-protected-resource/v1/stores/${crypto.randomUUID()}/mcp`)).status).toBe(404);

    const metadata = await (await raw('/.well-known/oauth-authorization-server')).json();
    expect(metadata).toMatchObject({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/oauth/authorize`,
      token_endpoint: `${ISSUER}/oauth/token`,
      registration_endpoint: `${ISSUER}/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });

  it('lets an app in with the role a person gives it, as an agent like any other', async () => {
    const app = new TestApp('Claude');
    const client = await signIn(app);
    expect(app.saved).toMatchObject({ token_type: 'Bearer', expires_in: 3600 });
    expect(app.saved!.access_token).toMatch(/^at_[\w-]{65}$/);

    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    expect(tools).toEqual(expect.arrayContaining(['get_products', 'post_products']));
    const added = await client.callTool({
      name: 'post_products',
      arguments: {
        body: {
          title: { en: 'Signed-in lamp', ar: '' },
          description: {},
          price: 9000,
          status: 'draft',
          imageUrl: null,
        },
      },
    });
    expect(added.isError, textOf(added)).toBeFalsy();
    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry, JSON.stringify(entry)).toMatchObject({
      actorName: 'Claude · admin',
      byAgent: true,
      subject: 'Signed-in lamp',
    });

    const keys = (await admin('GET', `/stores/${demo}/agents`)).body.keys;
    expect(keys[0]).toMatchObject({ name: 'Claude · admin', appName: 'Claude', roleName: 'Manager', state: 'active' });
    const rows = await platform.adminQuery(`select key_hash, app_id from agent_keys where name = 'Claude · admin'`);
    expect(rows[0]).toMatchObject({ key_hash: null, app_id: app.information!.client_id });
    // Only hashes are kept.
    const tokens = await platform.adminQuery(`select token_hash from agent_tokens`);
    expect(JSON.stringify(tokens)).not.toContain(app.saved!.access_token);
    await client.close();
  });

  it('renews tokens once each, and stops the key when a refresh token is used twice', async () => {
    const app = new TestApp('Renewer');
    (await signIn(app)).close();
    const first = app.saved!;
    const client = app.information!.client_id;
    const renewed = await raw(
      '/oauth/token',
      form({ grant_type: 'refresh_token', refresh_token: first.refresh_token!, client_id: client }),
    );
    expect(renewed.status).toBe(200);
    expect(renewed.headers.get('cache-control')).toBe('no-store');
    const next = await renewed.json();
    expect(next.refresh_token).not.toBe(first.refresh_token);
    const asNext = await raw(`/v1/stores/${demo}/products?limit=1`, {
      headers: { authorization: `Bearer ${next.access_token}` },
    });
    expect(asNext.status).toBe(200);

    const again = await raw(
      '/oauth/token',
      form({ grant_type: 'refresh_token', refresh_token: first.refresh_token!, client_id: client }),
    );
    expect(again.status).toBe(400);
    expect((await again.json()).error).toBe('invalid_grant');
    // Stolen or not, the key stops: the newest token no longer works either.
    const stopped = await raw(`/v1/stores/${demo}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${next.access_token}` },
    });
    expect(stopped.status).toBe(401);
    expect(stopped.headers.get('www-authenticate')).toContain('resource_metadata=');
    const keys = (await admin('GET', `/stores/${demo}/agents`)).body.keys;
    expect(keys.find((key: { appName: string }) => key.appName === 'Renewer').state).toBe('cancelled');
    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ action: 'agent_key.cancelled', details: { why: 'A refresh token was used twice.' } });
  });

  it('refuses a wrong verifier, another app, and a code used twice', async () => {
    const register = await raw('/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Hand-made', redirect_uris: [BACK] }),
    });
    expect(register.status).toBe(201);
    const { client_id: clientId, token_endpoint_auth_method } = await register.json();
    expect(token_endpoint_auth_method).toBe('none');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const request = {
      client_id: clientId,
      redirect_uri: BACK,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: mcpOf(demo),
      state: 's',
    };
    const decided = await admin('POST', `/stores/${demo}/agents/sign-in`, {
      ...request,
      decision: 'allow',
      roleId: await roleId('Viewer'),
    });
    const code = new URL(decided.body.to).searchParams.get('code')!;
    const trade = (values: Record<string, string>) =>
      raw(
        '/oauth/token',
        form({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: BACK, ...values }),
      );

    expect(await (await trade({ code_verifier: randomBytes(32).toString('base64url') })).json()).toMatchObject({
      error: 'invalid_grant',
    });
    // A failed try uses the code up as well: the app starts again.
    expect((await trade({ code_verifier: verifier })).status).toBe(400);
    const key = (await admin('GET', `/stores/${demo}/agents`)).body.keys.find(
      (each: { appName: string }) => each.appName === 'Hand-made',
    );
    expect(key.state).toBe('cancelled');
  });

  it('sends nobody to an address the app did not register, and answers the rest at the app', async () => {
    const app = new TestApp('Careful');
    await expect(new Client({ name: 'x', version: '1' }).connect(transportFor(app))).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    const sent = new URL(app.sentTo!);
    sent.searchParams.set('redirect_uri', 'https://evil.example/callback');
    const wrong = await viaTest(sent, { redirect: 'manual' });
    expect(wrong.status).toBe(400);
    expect(wrong.headers.get('location')).toBeNull();

    const plain = new URL(app.sentTo!);
    plain.searchParams.delete('code_challenge');
    const refused = await viaTest(plain, { redirect: 'manual' });
    const back = new URL(refused.headers.get('location')!);
    expect(`${back.origin}${back.pathname}`).toBe(BACK);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({
      error: 'invalid_request',
      state: 'state-123',
      iss: ISSUER,
    });

    const unknownStore = new URL(app.sentTo!);
    unknownStore.searchParams.set('resource', mcpOf(crypto.randomUUID()));
    const lost = new URL((await viaTest(unknownStore, { redirect: 'manual' })).headers.get('location')!);
    expect(lost.searchParams.get('error')).toBe('invalid_target');

    const registered = await raw('/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Plain web', redirect_uris: ['http://evil.example/callback'] }),
    });
    expect(registered.status).toBe(400);
    expect((await registered.json()).error).toBe('invalid_redirect_uri');

    const denied = await admin('POST', `/stores/${demo}/agents/sign-in`, {
      ...Object.fromEntries(new URL(app.sentTo!).searchParams),
      decision: 'deny',
    });
    expect(Object.fromEntries(new URL(denied.body.to).searchParams)).toMatchObject({
      error: 'access_denied',
      state: 'state-123',
      iss: ISSUER,
    });
  });

  it('gives no role above the person’s own, and asks for permission to manage agents', async () => {
    const maker = await admin('POST', `/stores/${demo}/roles`, {
      name: 'App connector',
      permissions: ['agents.edit', 'products.view'],
    });
    await admin('POST', `/stores/${demo}/members`, {
      name: 'Rania',
      email: 'rania@example.com',
      roleId: maker.body.id,
    });
    const rania = platform.as('rania@example.com');
    const viewer = await roleId('Viewer');
    await admin('POST', `/stores/${demo}/members`, { name: 'Lina', email: 'lina@example.com', roleId: viewer });
    const lina = platform.as('lina@example.com');

    const app = new TestApp('Limited');
    await expect(new Client({ name: 'x', version: '1' }).connect(transportFor(app))).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    const query = Object.fromEntries(new URLSearchParams(await toAllowPage(app.sentTo!)));
    const shown = await rania('GET', `/stores/${demo}/agents/sign-in?${new URLSearchParams(query)}`);
    expect(shown.status).toBe(200);
    expect(shown.body).toMatchObject({
      app: { name: 'Limited', returnsTo: '127.0.0.1:7777', described: false },
      mayAllow: true,
    });
    expect(shown.body.roles.map((role: { name: string }) => role.name)).not.toContain('Manager');
    const above = await rania('POST', `/stores/${demo}/agents/sign-in`, {
      ...query,
      decision: 'allow',
      roleId: await roleId('Manager'),
    });
    expect(above.status).toBe(403);

    const asViewer = await lina('GET', `/stores/${demo}/agents/sign-in?${new URLSearchParams(query)}`);
    expect(asViewer.body).toMatchObject({ mayAllow: false, roles: [] });
    expect(
      (await lina('POST', `/stores/${demo}/agents/sign-in`, { ...query, decision: 'allow', roleId: viewer })).status,
    ).toBe(403);
  });

  it('keeps an app to the store it was allowed into', async () => {
    const app = new TestApp('One store');
    (await signIn(app)).close();
    const token = app.saved!.access_token;
    const elsewhere = await raw(`/v1/stores/${other}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(elsewhere.status).toBe(401);
    expect((await raw(`/v1/stores/${other}/products`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(
      401,
    );
    // Nor as a person.
    expect((await raw('/v1/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(403);

    // A request for another store is not allowed from this one's page.
    const forOther = { ...Object.fromEntries(new URL(app.sentTo!).searchParams), resource: mcpOf(other) };
    const refused = await admin('POST', `/stores/${demo}/agents/sign-in`, {
      ...forOther,
      decision: 'allow',
      roleId: await roleId('Viewer'),
    });
    expect(refused.status).toBe(422);

    // A refresh token works only with the store's own address.
    const renewed = await raw(
      '/oauth/token',
      form({
        grant_type: 'refresh_token',
        refresh_token: app.saved!.refresh_token!,
        client_id: app.information!.client_id,
        resource: mcpOf(other),
      }),
    );
    expect((await renewed.json()).error).toBe('invalid_target');
  });

  it('signs out when the app revokes its token, or when a person stops the key', async () => {
    const app = new TestApp('Leaver');
    (await signIn(app)).close();
    const out = await raw(
      '/oauth/revoke',
      form({ token: app.saved!.refresh_token!, client_id: app.information!.client_id }),
    );
    expect(out.status).toBe(200);
    expect(
      (await raw(`/v1/stores/${demo}/products`, { headers: { authorization: `Bearer ${app.saved!.access_token}` } }))
        .status,
    ).toBe(401);

    const stays = new TestApp('Stopped');
    (await signIn(stays)).close();
    const key = (await admin('GET', `/stores/${demo}/agents`)).body.keys.find(
      (each: { appName: string }) => each.appName === 'Stopped',
    );
    expect((await admin('DELETE', `/stores/${demo}/agents/${key.id}`)).status).toBe(204);
    const renewed = await raw(
      '/oauth/token',
      form({
        grant_type: 'refresh_token',
        refresh_token: stays.saved!.refresh_token!,
        client_id: stays.information!.client_id,
      }),
    );
    expect((await renewed.json()).error).toBe('invalid_grant');
  });

  it('knows an app by the address of its own description', async () => {
    const verifier = randomBytes(32).toString('base64url');
    const ask = (clientId: string) =>
      raw(
        `/oauth/authorize?${new URLSearchParams({
          client_id: clientId,
          redirect_uri: BACK,
          response_type: 'code',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
          code_challenge_method: 'S256',
          resource: mcpOf(demo),
        })}`,
      );
    const sent = await ask(described);
    expect(sent.status).toBe(302);
    const query = new URL(sent.headers.get('location')!).search;
    const shown = await admin('GET', `/stores/${demo}/agents/sign-in${query}`);
    expect(shown.body.app).toMatchObject({ name: 'Described app', id: described, described: true });

    const decided = await admin('POST', `/stores/${demo}/agents/sign-in`, {
      ...Object.fromEntries(new URLSearchParams(query)),
      decision: 'allow',
      roleId: await roleId('Viewer'),
    });
    const code = new URL(decided.body.to).searchParams.get('code')!;
    const traded = await raw(
      '/oauth/token',
      form({
        grant_type: 'authorization_code',
        code,
        client_id: described,
        code_verifier: verifier,
        redirect_uri: BACK,
        resource: mcpOf(demo),
      }),
    );
    expect(traded.status).toBe(200);

    // A description that names another app is not believed.
    const liar = await ask(described.replace('app.json', 'liar.json'));
    expect(liar.status).toBe(400);
  });
});
