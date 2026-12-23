import { createHash } from 'node:crypto';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { Database } from '../db/database.js';
import { ActionCatalog, needsApproval } from '../agents/actions.js';
import { AgentCalls } from '../agents/agent-calls.js';
import { countCall } from '../agents/calls.js';
import { storeOfToken } from '../agents/sign-in.js';
import { agentKeys, agentRequests, agentTokens, memberships, roles, storeModules, websites } from '../db/schema.js';
import { forbidden, notFound, signInNeeded, AppError } from '../errors.js';
import { ENDPOINT, type CommerceRequest, type EndpointOptions } from '../http/endpoint.js';
import { PublicAddress } from '../http/public-address.js';
import { TokenVerifier } from '../identity/token-verifier.js';
import { ModuleCatalog } from '../modules/catalog.js';
import { acting } from './acting.js';
import type { Person, Shop, Staff } from './callers.js';
import { can } from './permissions.js';

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
/** An agent key's shape (agents/agent-keys.ts). */
export const AGENT_KEY = /^ak_[A-Za-z0-9_-]{43}$/;
/** The one-time token an approved request is run with (agents/agent-requests.ts). */
export const APPROVAL_TOKEN = /^ap_[A-Za-z0-9_-]{43}$/;

const bearer = (request: CommerceRequest) => /^Bearer (\S+)$/i.exec(request.header('authorization') ?? '')?.[1];

/** The one gate in front of every endpoint. An endpoint that does not say who may call it answers nobody. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(Database) private readonly db: Database,
    @Inject(TokenVerifier) private readonly tokens: TokenVerifier,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
    @Inject(ActionCatalog) private readonly actions: ActionCatalog,
    @Inject(AgentCalls) private readonly calls: AgentCalls,
    @Inject(PublicAddress) private readonly address: PublicAddress,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const endpoint = this.reflector.get<EndpointOptions | undefined>(ENDPOINT, context.getHandler());
    if (!endpoint) throw new Error(`${context.getHandler().name} has no @Endpoint`);
    const request = context.switchToHttp().getRequest<CommerceRequest>();
    const { access } = endpoint;

    if (access === 'public') return true;
    if (access === 'website') {
      request.shop = await this.shop(request);
      await this.moduleIsOn(context, request.shop.storeId);
      return true;
    }
    const token = bearer(request);
    // Every call an agent makes to an action is recorded with how it ended, refusals here included, from the moment
    // its key is known. The MCP address itself is not an action: the calls its tools make are.
    const action = this.actions.of(context.getHandler());
    const watch = (storeId: string, keyId: string, agentRequestId?: string) => {
      if (!action) return;
      const params = Object.fromEntries(
        action.params.map((name) => [name, String(request.params[name]).slice(0, 100)]),
      );
      const response = context.switchToHttp().getResponse<Response>();
      this.calls.watch(request, response, {
        storeId,
        keyId,
        action: action.name,
        risk: action.risk,
        params,
        ...(agentRequestId ? { agentRequestId } : {}),
      });
    };
    if (token?.startsWith('ap_')) {
      if (typeof access !== 'object' && access !== 'store-member') throw forbidden();
      const agent = await this.approved(token, request, watch);
      this.agentMay(endpoint, agent, true);
      await this.moduleIsOn(context, agent.storeId);
      request.staff = { ...agent, requestId: request.requestId };
      actingFor(agent);
      return true;
    }
    if (token?.startsWith('ak_') || token?.startsWith('at_') || access === 'agent') {
      if (access === 'signed-in' || access === 'platform-admin')
        throw forbidden('Agent keys work only in their store.');
      // The MCP address itself is not counted: the actions its tools take are.
      const agent = await this.agent(token, request.params['storeId'], access !== 'agent', watch).catch((error) => {
        // Turned away at the MCP address: an app that signs in (OAuth) learns here where to (RFC 9728).
        if (access === 'agent' && error instanceof AppError && error.status === 401) {
          const storeId = String(request.params['storeId']);
          if (z.uuid().safeParse(storeId).success) {
            const metadata = `${this.address.origin}/.well-known/oauth-protected-resource/v1/stores/${storeId}/mcp`;
            context
              .switchToHttp()
              .getResponse<Response>()
              .setHeader('www-authenticate', `Bearer resource_metadata="${metadata}"`);
          }
        }
        throw error;
      });
      if (access !== 'agent') this.agentMay(endpoint, agent);
      await this.moduleIsOn(context, agent.storeId);
      request.staff = { ...agent, requestId: request.requestId };
      actingFor(agent);
      return true;
    }
    const person = await this.person(request);
    request.person = person;
    if (access === 'signed-in') return true;
    if (access === 'platform-admin') {
      if (!person.isPlatformAdmin) throw forbidden();
      return true;
    }
    const staff = await this.staff(person, request.params['storeId']);
    if (access !== 'store-member' && !can(staff.permissions, access.permission)) throw forbidden();
    await this.moduleIsOn(context, staff.storeId);
    request.staff = {
      ...staff,
      requestId: request.requestId,
      ...(request.header('x-through') === 'assistant' ? { throughAssistant: true } : {}),
    };
    return true;
  }

  private async shop(request: CommerceRequest): Promise<Shop> {
    const key = request.header('x-website-key');
    const keyHash = key ? hashKey(key) : '';
    const [website] = key
      ? await this.db.asWebsite(keyHash, (tx) =>
          tx
            .select({ storeId: websites.storeId, websiteId: websites.id })
            .from(websites)
            .where(and(eq(websites.keyHash, keyHash), isNull(websites.revokedAt))),
        )
      : [];
    if (!website) throw new AppError(401, 'WEBSITE_KEY_NOT_ACCEPTED', 'Send a valid key in X-Website-Key.');
    return website;
  }

  /**
   * An agent with one of the store's keys, or with an access token an app got by signing in for one. A key or token of
   * another store answers exactly like a wrong one.
   */
  private async agent(
    key: string | undefined,
    storeId: unknown,
    counted: boolean,
    known: (storeId: string, keyId: string) => void,
  ): Promise<Staff> {
    const refused = new AppError(
      401,
      'AGENT_KEY_NOT_ACCEPTED',
      'Send a working agent key of this store as a bearer token.',
    );
    if (!key || !z.uuid().safeParse(storeId).success) throw refused;
    const id = storeId as string;
    const signedIn = key.startsWith('at_');
    if (signedIn ? storeOfToken(key, 'access') !== id : !AGENT_KEY.test(key)) throw refused;
    const keyHash = hashKey(key);
    const found = await this.db.inStore(id, async (tx) => {
      const now = new Date();
      const [row] = await tx
        .select({
          id: agentKeys.id,
          name: agentKeys.name,
          permissions: roles.permissions,
          withoutApproval: agentKeys.withoutApproval,
          callsPerHour: agentKeys.callsPerHour,
        })
        .from(agentKeys)
        .innerJoin(roles, eq(roles.id, agentKeys.roleId))
        .where(
          and(
            signedIn
              ? inArray(
                  agentKeys.id,
                  tx
                    .select({ id: agentTokens.keyId })
                    .from(agentTokens)
                    .where(
                      and(
                        eq(agentTokens.tokenHash, keyHash),
                        eq(agentTokens.kind, 'access'),
                        gt(agentTokens.expiresAt, now),
                      ),
                    ),
                )
              : eq(agentKeys.keyHash, keyHash),
            isNull(agentKeys.cancelledAt),
            gt(agentKeys.expiresAt, now),
          ),
        );
      if (!row) return undefined;
      known(id, row.id);
      if (counted) await countCall(tx, row);
      // Once a minute is enough to show when a key was last used, without a write on every call.
      await tx
        .update(agentKeys)
        .set({ lastUsedAt: now })
        .where(
          and(
            eq(agentKeys.id, row.id),
            or(isNull(agentKeys.lastUsedAt), lt(agentKeys.lastUsedAt, new Date(now.getTime() - 60_000))),
          ),
        );
      return row;
    });
    if (!found) throw refused;
    return {
      userId: found.id,
      agentKeyId: found.id,
      name: found.name,
      email: '',
      isPlatformAdmin: false,
      storeId: id,
      permissions: found.permissions,
      withoutApproval: found.withoutApproval,
      callsPerHour: found.callsPerHour,
    };
  }

  /**
   * The run of a request a person approved, sent by the API to itself (agents/agent-requests.ts). The token works
   * once, for the address and method that were approved, as the agent that asked, while its key still works.
   */
  private async approved(
    token: string,
    request: CommerceRequest,
    known: (storeId: string, keyId: string, agentRequestId: string) => void,
  ): Promise<Staff> {
    const refused = new AppError(401, 'APPROVAL_NOT_ACCEPTED', 'This approval has been used or does not exist.');
    const storeId = request.params['storeId'];
    if (!APPROVAL_TOKEN.test(token) || !z.uuid().safeParse(storeId).success) throw refused;
    const id = storeId as string;
    const found = await this.db.inStore(id, async (tx) => {
      const [asked] = await tx
        .update(agentRequests)
        .set({ tokenHash: null })
        .where(and(eq(agentRequests.tokenHash, hashKey(token)), eq(agentRequests.status, 'running')))
        .returning();
      if (!asked || asked.method !== request.method || `/v1/${asked.path}` !== request.path) return undefined;
      const [key] = await tx
        .select({
          id: agentKeys.id,
          name: agentKeys.name,
          permissions: roles.permissions,
          withoutApproval: agentKeys.withoutApproval,
        })
        .from(agentKeys)
        .innerJoin(roles, eq(roles.id, agentKeys.roleId))
        .where(and(eq(agentKeys.id, asked.keyId), isNull(agentKeys.cancelledAt), gt(agentKeys.expiresAt, new Date())));
      return key && { key, approvedBy: asked.decidedBy!, requestId: asked.id };
    });
    if (!found) throw refused;
    known(id, found.key.id, found.requestId);
    return {
      userId: found.key.id,
      agentKeyId: found.key.id,
      name: found.key.name,
      email: '',
      isPlatformAdmin: false,
      storeId: id,
      permissions: found.key.permissions,
      withoutApproval: found.key.withoutApproval,
      approvedBy: found.approvedBy,
    };
  }

  /**
   * Reading is free and changing follows the key's role. Money and what cannot be undone wait for a person's approval,
   * unless the key may skip it; once approved, the action still needs the role's permission.
   */
  private agentMay(endpoint: EndpointOptions, agent: Staff, approved = false): void {
    const { access } = endpoint;
    if (typeof access === 'object' && !can(agent.permissions, access.permission)) throw forbidden();
    if (endpoint.peopleOnly) throw new AppError(403, 'PEOPLE_ONLY', 'Only a person can do this, in the dashboard.');
    if (!approved && needsApproval(endpoint.risk, agent.withoutApproval)) {
      throw new AppError(
        403,
        'NEEDS_APPROVAL',
        "Needs a person's approval: call this tool through the store's MCP address, which asks a person for it.",
      );
    }
  }

  private async person(request: CommerceRequest): Promise<Person> {
    const token = bearer(request);
    const identity = token ? await this.tokens.verify(token) : null;
    if (!identity) throw signInNeeded();
    const { rows } = await this.db.shared((tx) =>
      tx.execute<{ user_id: string; user_name: string; user_email: string; platform_admin: boolean }>(
        sql`select * from sign_in(${identity.sub}, ${identity.email}, ${identity.email_verified}, ${identity.name ?? identity.email})`,
      ),
    );
    const user = rows[0];
    if (!user) throw forbidden('This email address is not verified, or belongs to another account.');
    return {
      userId: user.user_id,
      name: user.user_name,
      email: user.user_email,
      isPlatformAdmin: user.platform_admin,
    };
  }

  private async staff(person: Person, storeId: unknown): Promise<Staff> {
    // A store that is not yours answers exactly like one that does not exist.
    if (!z.uuid().safeParse(storeId).success) throw notFound('store');
    const id = storeId as string;
    const [role] = await this.db.asUser(person.userId, (tx) =>
      tx
        .select({ permissions: roles.permissions })
        .from(memberships)
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(and(eq(memberships.storeId, id), eq(memberships.userId, person.userId))),
    );
    if (!role) throw notFound('store');
    return { ...person, storeId: id, permissions: role.permissions };
  }

  /** A module's endpoints answer only in stores that have it switched on. */
  private async moduleIsOn(context: ExecutionContext, storeId: string): Promise<void> {
    const module = this.modules.owning(context.getClass());
    if (!module) return;
    const [row] = await this.db.inStore(storeId, (tx) =>
      tx.select({ enabled: storeModules.enabled }).from(storeModules).where(eq(storeModules.module, module.id)),
    );
    if (!row?.enabled) throw new AppError(403, 'APP_IS_OFF', `${module.name.en} is switched off in this store.`);
  }
}

/** Marks the request as an agent's, for the events it announces. */
function actingFor(agent: Staff): void {
  const now = acting.getStore();
  if (now && agent.agentKeyId) now.agentKeyId = agent.agentKeyId;
}
