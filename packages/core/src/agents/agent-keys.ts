import { randomBytes } from 'node:crypto';
import { Controller, Delete, Get, Inject, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, count, desc, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { hashKey } from '../access/access.guard.js';
import type { Staff } from '../access/callers.js';
import { can, canGive } from '../access/permissions.js';
import { audit } from '../audit/audit.js';
import { Database } from '../db/database.js';
import { agentCalls, agentKeys, roles } from '../db/schema.js';
import { invalid, forbidden, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { PublicAddress } from '../http/public-address.js';

export const makeAgentKey = () => `ak_${randomBytes(32).toString('base64url')}`;

/** How long a key may work. There is no key without an end. */
export const KEY_DAYS = [7, 30, 90, 365] as const;

/** The risks a key can be allowed to take without a person's approval. */
export const SKIPPABLE = ['money', 'final'] as const;

const newKey = z.object({
  name: z.string().trim().min(1).max(60),
  roleId: z.uuid(),
  days: z.literal(KEY_DAYS),
  /** Off unless chosen: what the agent may do without asking, on top of what its role allows. */
  withoutApproval: z.array(z.enum(SKIPPABLE)).max(2).default([]),
  callsPerHour: z.number().int().min(10).max(10_000).default(600),
});
const keyView = z.object({
  id: z.string(),
  name: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  madeBy: z.string(),
  /** For a key an app got by signing in, such as Claude or ChatGPT: the app's name. */
  appName: z.string().nullable(),
  state: z.enum(['active', 'expired', 'cancelled']),
  expiresAt: z.date(),
  cancelledAt: z.date().nullable(),
  lastUsedAt: z.date().nullable(),
  /** Calls made with it in the last 24 hours (Agents → Calls). */
  callsToday: z.number(),
  withoutApproval: z.array(z.string()),
  callsPerHour: z.number(),
  createdAt: z.date(),
});

/** Keys that let an agent act in one store with one of its roles. A key is shown once and kept only as a hash. */
@Injectable()
export class AgentKeys {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(PublicAddress) private readonly address: PublicAddress,
  ) {}

  /** Where an agent connects: one address per store, with any of its keys. */
  mcpAddress(storeId: string): string {
    return this.address.of(`/v1/stores/${storeId}/mcp`)!;
  }

  /** The keys, newest first, and the roles a key can have: those that allow no more than the person holds. */
  list(by: Staff) {
    return this.db.inStore(by.storeId, async (tx) => {
      const rows = await tx
        .select({ key: agentKeys, roleName: roles.name })
        .from(agentKeys)
        .innerJoin(roles, eq(roles.id, agentKeys.roleId))
        .orderBy(desc(agentKeys.id))
        .limit(200);
      const all = await tx.select().from(roles).orderBy(asc(roles.createdAt));
      const today = await tx
        .select({ keyId: agentCalls.keyId, calls: count() })
        .from(agentCalls)
        .where(gt(agentCalls.at, new Date(Date.now() - 86_400_000)))
        .groupBy(agentCalls.keyId);
      const callsOf = new Map(today.map((row) => [row.keyId, row.calls]));
      return {
        address: this.mcpAddress(by.storeId),
        keys: rows.map(({ key, roleName }) => ({
          ...key,
          roleName,
          state: stateOf(key),
          callsToday: callsOf.get(key.id) ?? 0,
        })),
        roles: all.map((role) => ({ ...role, mayGive: canGive(by.permissions, role.permissions) })),
      };
    });
  }

  /** The key is in this answer and nowhere else, ever. */
  make(by: Staff, input: z.output<typeof newKey>, key = makeAgentKey()) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, input.roleId));
      if (!role) throw invalid({ roleId: 'This store has no such role' });
      // The same rule as for people: nobody gives more than they hold.
      if (!canGive(by.permissions, role.permissions)) {
        throw forbidden('This role can do more than you can, so you cannot give it to an agent.');
      }
      // Letting an agent skip a person's approval is for someone who may give that approval.
      if (input.withoutApproval.length > 0 && !can(by.permissions, 'agents.approve')) {
        throw forbidden('Only someone who may approve what agents ask can let a key do it without asking.');
      }
      const [taken] = await tx
        .select({ id: agentKeys.id })
        .from(agentKeys)
        .where(and(eq(agentKeys.name, input.name), isNull(agentKeys.cancelledAt), gt(agentKeys.expiresAt, new Date())));
      if (taken) throw invalid({ name: 'A working key already has this name' });
      const [made] = await tx
        .insert(agentKeys)
        .values({
          storeId: by.storeId,
          name: input.name,
          roleId: role.id,
          keyHash: hashKey(key),
          madeBy: by.name,
          expiresAt: new Date(Date.now() + input.days * 86_400_000),
          withoutApproval: [...new Set(input.withoutApproval)],
          callsPerHour: input.callsPerHour,
        })
        .returning();
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'agent_key.made',
        subject: input.name,
        details: {
          role: role.name,
          days: input.days,
          withoutApproval: input.withoutApproval,
          callsPerHour: input.callsPerHour,
        },
      });
      return {
        key,
        address: this.mcpAddress(by.storeId),
        agent: { ...made!, roleName: role.name, state: 'active' as const, callsToday: 0 },
      };
    });
  }

  /** Stops the key at once. It stays listed, so its activity still has a name to point to. */
  cancel(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [key] = await tx.select().from(agentKeys).where(eq(agentKeys.id, id));
      if (!key) throw notFound('agent key');
      if (key.cancelledAt) return;
      await tx.update(agentKeys).set({ cancelledAt: new Date() }).where(eq(agentKeys.id, id));
      await audit(tx, by, { storeId: by.storeId, action: 'agent_key.cancelled', subject: key.name });
    });
  }
}

function stateOf(key: { cancelledAt: Date | null; expiresAt: Date }): z.output<typeof keyView>['state'] {
  if (key.cancelledAt) return 'cancelled';
  return key.expiresAt.getTime() <= Date.now() ? 'expired' : 'active';
}

const EDIT = { permission: 'agents.edit' };

@ApiTags('Agents')
@Controller('stores/:storeId/agents')
export class AgentKeysController {
  constructor(@Inject(AgentKeys) private readonly keys: AgentKeys) {}

  @Get()
  @Endpoint({
    summary: "The store's agent keys, newest first, the address agents connect to, and the roles a key can have",
    access: EDIT,
    risk: 'read',
    returns: z.object({
      address: z.string(),
      keys: z.array(keyView),
      roles: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          builtIn: z.boolean(),
          permissions: z.array(z.string()),
          mayGive: z.boolean(),
        }),
      ),
    }),
  })
  list(@CurrentStaff() staff: Staff) {
    return this.keys.list(staff);
  }

  @Post()
  @Endpoint({
    summary:
      'Make a key for an agent, with one of the store’s roles and an end date. The key is shown only in this answer',
    access: EDIT,
    risk: 'change',
    peopleOnly: true,
    body: newKey,
    returns: z.object({ key: z.string(), address: z.string(), agent: keyView }),
    status: 201,
  })
  make(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof newKey>) {
    return this.keys.make(staff, input);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Cancel an agent key. It stops working at once', access: EDIT, risk: 'final', peopleOnly: true })
  cancel(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.keys.cancel(staff, id);
  }
}
