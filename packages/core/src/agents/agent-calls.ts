import { Controller, Get, Inject, Injectable, Logger } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, desc, eq, gte, lt, lte, type SQL } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { Database } from '../db/database.js';
import { agentCalls, agentKeys, agentRequests } from '../db/schema.js';
import { CurrentStaff, Endpoint, Input, type CommerceRequest } from '../http/endpoint.js';
import { page, pageOf } from '../http/lists.js';
import { ActionCatalog } from './actions.js';

/** How long calls are kept. What they changed stays in the audit log for good. */
export const KEEP_CALLS_DAYS = 90;
export const CALL_RESULTS = ['done', 'refused', 'failed', 'waiting'] as const;
export type CallResult = (typeof CALL_RESULTS)[number];

/** Codes of calls stopped before the action ran: not allowed, rather than gone wrong. */
const REFUSALS = new Set(['FORBIDDEN', 'PEOPLE_ONLY', 'NEEDS_APPROVAL', 'APP_IS_OFF', 'TOO_MANY_CALLS']);

/** How a call ended, from its answer. */
export function resultOf(status: number, code: string | undefined): Exclude<CallResult, 'waiting'> {
  if (status < 400) return 'done';
  return code && REFUSALS.has(code) ? 'refused' : 'failed';
}

export interface Call {
  storeId: string;
  keyId: string;
  action: string;
  risk: string;
  params: Record<string, string>;
  result: CallResult;
  status: number | null;
  code: string | null;
  requestId: string | null;
  agentRequestId?: string | null;
  ms: number;
}

export const callsQuery = z.object({
  key: z.uuid().optional(),
  result: z.enum(CALL_RESULTS).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.uuid().optional(),
});
const callView = z.object({
  id: z.string(),
  keyId: z.string(),
  keyName: z.string(),
  action: z.string(),
  /** What the action does, in words. */
  summary: z.string(),
  risk: z.string(),
  params: z.record(z.string(), z.string()),
  result: z.enum(CALL_RESULTS),
  status: z.number().nullable(),
  code: z.string().nullable(),
  requestId: z.string().nullable(),
  agentRequestId: z.string().nullable(),
  /** Where that request for approval is now: waiting, running, done, failed, declined or ended. */
  agentRequestStatus: z.string().nullable(),
  ms: z.number(),
  at: z.date(),
});

/** The summary of the one tool an agent has that is not an endpoint (agents/mcp.ts). */
const OWN_TOOLS: Record<string, string> = { get_approval: 'Check a request waiting for a person' };

/** The record of every call agents make with the store's keys, and how each ended. */
@Injectable()
export class AgentCalls {
  private readonly logger = new Logger('AgentCalls');

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ActionCatalog) private readonly actions: ActionCatalog,
  ) {}

  /** Records a call once its answer has gone. Recording never holds up or changes the answer. */
  watch(
    request: CommerceRequest,
    response: Response,
    call: Pick<Call, 'storeId' | 'keyId' | 'action' | 'risk' | 'params'> & { agentRequestId?: string },
  ): void {
    const start = performance.now();
    response.once('finish', () => {
      const status = response.statusCode;
      void this.record({
        ...call,
        result: resultOf(status, request.failure),
        status,
        code: status < 400 ? null : (request.failure ?? null),
        requestId: request.requestId,
        ms: Math.round(performance.now() - start),
      });
    });
  }

  async record(call: Call): Promise<void> {
    try {
      await this.db.inStore(call.storeId, (tx) => tx.insert(agentCalls).values(call));
    } catch (error) {
      this.logger.error(`An agent's call could not be recorded: ${(error as Error).message}`);
    }
  }

  list(by: Staff, query: z.output<typeof callsQuery>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const where: SQL[] = [];
      if (query.key) where.push(eq(agentCalls.keyId, query.key));
      if (query.result) where.push(eq(agentCalls.result, query.result));
      if (query.from) where.push(gte(agentCalls.at, query.from));
      if (query.to) where.push(lte(agentCalls.at, query.to));
      if (query.after) where.push(lt(agentCalls.id, query.after));
      const rows = await tx
        .select({ call: agentCalls, keyName: agentKeys.name, agentRequestStatus: agentRequests.status })
        .from(agentCalls)
        .innerJoin(agentKeys, eq(agentKeys.id, agentCalls.keyId))
        .leftJoin(agentRequests, eq(agentRequests.id, agentCalls.agentRequestId))
        .where(and(...where))
        .orderBy(desc(agentCalls.id))
        .limit(query.limit + 1);
      return page(
        rows.map(({ call, keyName, agentRequestStatus }) => ({
          ...call,
          keyName,
          summary: this.actions.named(call.action)?.summary ?? OWN_TOOLS[call.action] ?? call.action,
          agentRequestStatus,
        })),
        query.limit,
      );
    });
  }
}

@ApiTags('Agents')
@Controller('stores/:storeId/agents/calls')
export class AgentCallsController {
  constructor(@Inject(AgentCalls) private readonly calls: AgentCalls) {}

  @Get()
  @Endpoint({
    summary: `Every call agents made with this store's keys in the last ${KEEP_CALLS_DAYS} days, newest first: which key, which action, when, and how it ended`,
    access: { permission: 'agents.edit' },
    risk: 'read',
    query: callsQuery,
    returns: pageOf(callView),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof callsQuery>) {
    return this.calls.list(staff, query);
  }
}
