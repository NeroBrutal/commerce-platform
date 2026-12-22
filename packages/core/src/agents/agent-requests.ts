import { randomBytes } from 'node:crypto';
import { Controller, Get, Inject, Injectable, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, count, desc, eq, gt, isNull, not, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { hashKey } from '../access/access.guard.js';
import type { Staff } from '../access/callers.js';
import { can } from '../access/permissions.js';
import { audit } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { agentKeys, agentRequests } from '../db/schema.js';
import { conflict, forbidden, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input, type CommerceRequest } from '../http/endpoint.js';
import { ActionCatalog, ownUrl, type Action } from './actions.js';

/** How long a request waits for a person before it ends. */
export const WAITING_DAYS = 7;
/** The most of an action's answer that is kept for the agent to read. */
const ANSWER_LIMIT = 20_000;

export const REQUEST_STATES = ['waiting', 'running', 'done', 'failed', 'declined', 'ended'] as const;
export type RequestState = (typeof REQUEST_STATES)[number];

type Row = typeof agentRequests.$inferSelect;
type Key = Pick<typeof agentKeys.$inferSelect, 'name' | 'cancelledAt' | 'expiresAt'>;

/** A waiting request ends when nobody answers it in time, or when its key stops. */
function stateOf(row: Row, key: Key): RequestState {
  const now = Date.now();
  const keyWorks = !key.cancelledAt && key.expiresAt.getTime() > now;
  if (row.status === 'waiting' && (row.expiresAt.getTime() <= now || !keyWorks)) return 'ended';
  return row.status as RequestState;
}

/** Still waiting for a person, in SQL, for the request joined with its key. */
const waitingNow = (): SQL =>
  and(
    eq(agentRequests.status, 'waiting'),
    gt(agentRequests.expiresAt, new Date()),
    isNull(agentKeys.cancelledAt),
    gt(agentKeys.expiresAt, new Date()),
  )!;

const requestView = z.object({
  id: z.string(),
  keyName: z.string(),
  action: z.string(),
  summary: z.string(),
  risk: z.enum(['money', 'final']),
  method: z.string(),
  params: z.record(z.string(), z.string()),
  query: z.record(z.string(), z.unknown()).nullable(),
  body: z.unknown(),
  state: z.enum(REQUEST_STATES),
  decidedBy: z.string().nullable(),
  decidedAt: z.date().nullable(),
  answerStatus: z.number().nullable(),
  answer: z.string().nullable(),
  expiresAt: z.date(),
  createdAt: z.date(),
  /** The person asking may approve or decline it: they hold the action's permission. */
  mayDecide: z.boolean(),
});
const listQuery = z.object({ show: z.enum(['waiting', 'past']).default('waiting') });

/**
 * What agents ask to do that waits for a person: actions that move money or cannot be undone. A request keeps exactly
 * what was asked; approving it runs that once, as the agent, through the same checks as any call.
 */
@Injectable()
export class AgentRequests {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ActionCatalog) private readonly actions: ActionCatalog,
  ) {}

  /** Saves what the agent asked for a person to decide. The input was checked against the action already. */
  ask(
    agent: Staff,
    action: Action,
    asked: { path: string; params: Record<string, string>; query: unknown; body: unknown },
  ) {
    return this.db.inStore(agent.storeId, async (tx) => {
      const [row] = await tx
        .insert(agentRequests)
        .values({
          storeId: agent.storeId,
          keyId: agent.agentKeyId!,
          action: action.name,
          summary: action.summary,
          risk: action.risk,
          method: action.method,
          path: asked.path,
          params: asked.params,
          query: (asked.query as Record<string, unknown> | undefined) ?? null,
          body: action.body ? (asked.body ?? {}) : null,
          expiresAt: new Date(Date.now() + WAITING_DAYS * 86_400_000),
        })
        .returning();
      await audit(tx, agent, {
        storeId: agent.storeId,
        action: 'agent_request.made',
        subject: action.summary,
        details: { requestId: row!.id, action: action.name },
      });
      return row!;
    });
  }

  /** One of the agent's own requests, as the agent sees it. Another key's request answers like a missing one. */
  forAgent(agent: Staff, id: string) {
    return this.db.inStore(agent.storeId, async (tx) => {
      const found = await this.find(tx, id);
      if (!found || found.row.keyId !== agent.agentKeyId) throw notFound('request');
      const { row, key } = found;
      return {
        id: row.id,
        action: row.action,
        state: stateOf(row, key),
        decidedBy: row.decidedBy,
        decidedAt: row.decidedAt,
        answerStatus: row.answerStatus,
        answer: readable(row.answer),
      };
    });
  }

  /** Waiting requests, or the decided and ended ones, newest first. */
  list(by: Staff, show: 'waiting' | 'past') {
    return this.db.inStore(by.storeId, async (tx) => {
      const rows = await tx
        .select({ row: agentRequests, key: agentKeys })
        .from(agentRequests)
        .innerJoin(agentKeys, eq(agentKeys.id, agentRequests.keyId))
        .where(show === 'waiting' ? waitingNow() : not(waitingNow()))
        .orderBy(desc(agentRequests.id))
        .limit(100);
      const [waiting] = await tx
        .select({ count: count() })
        .from(agentRequests)
        .innerJoin(agentKeys, eq(agentKeys.id, agentRequests.keyId))
        .where(waitingNow());
      return { waiting: waiting!.count, requests: rows.map(({ row, key }) => this.view(by, row, key)) };
    });
  }

  /**
   * Runs what the agent asked, once. The request is marked running before the run starts, so a second approval,
   * at the same moment or later, finds it decided. `port` is this server's own, where the run is sent.
   */
  async approve(by: Staff, id: string, port: number | undefined) {
    const token = `ap_${randomBytes(32).toString('base64url')}`;
    const row = await this.db.inStore(by.storeId, async (tx) => {
      const { row, key } = await this.decidable(tx, by, id);
      const [running] = await tx
        .update(agentRequests)
        .set({
          status: 'running',
          tokenHash: hashKey(token),
          decidedBy: by.name,
          decidedById: by.userId,
          decidedAt: new Date(),
        })
        .where(eq(agentRequests.id, row.id))
        .returning();
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'agent_request.approved',
        subject: row.summary,
        details: { requestId: row.id, agent: key.name },
      });
      return running!;
    });

    let status: number;
    let answer: string;
    try {
      const sent = await fetch(ownUrl(port, row.path, row.query), {
        method: row.method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(row.body === null ? {} : { 'content-type': 'application/json' }),
        },
        ...(row.body === null ? {} : { body: JSON.stringify(row.body) }),
        redirect: 'manual',
        signal: AbortSignal.timeout(130_000),
      });
      status = sent.status;
      answer = await sent.text();
    } catch {
      status = 504;
      answer = JSON.stringify({
        error: { code: 'NO_ANSWER', message: 'The action did not finish in time. Check whether it was done.' },
      });
    }
    return this.db.inStore(by.storeId, async (tx) => {
      const [done] = await tx
        .update(agentRequests)
        .set({
          status: status >= 200 && status < 300 ? 'done' : 'failed',
          tokenHash: null,
          answerStatus: status,
          answer: answer.slice(0, ANSWER_LIMIT),
        })
        .where(eq(agentRequests.id, row.id))
        .returning();
      const found = await this.find(tx, done!.id);
      return this.view(by, found!.row, found!.key);
    });
  }

  decline(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { row, key } = await this.decidable(tx, by, id);
      const [declined] = await tx
        .update(agentRequests)
        .set({ status: 'declined', decidedBy: by.name, decidedById: by.userId, decidedAt: new Date() })
        .where(eq(agentRequests.id, row.id))
        .returning();
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'agent_request.declined',
        subject: row.summary,
        details: { requestId: row.id, agent: key.name },
      });
      return this.view(by, declined!, key);
    });
  }

  private async find(tx: StoreTx, id: string) {
    const [found] = await tx
      .select({ row: agentRequests, key: agentKeys })
      .from(agentRequests)
      .innerJoin(agentKeys, eq(agentKeys.id, agentRequests.keyId))
      .where(eq(agentRequests.id, id));
    return found;
  }

  /** A request this person may still decide, held until the decision is saved. */
  private async decidable(tx: StoreTx, by: Staff, id: string) {
    const [found] = await tx
      .select({ row: agentRequests, key: agentKeys })
      .from(agentRequests)
      .innerJoin(agentKeys, eq(agentKeys.id, agentRequests.keyId))
      .where(eq(agentRequests.id, id))
      .for('update', { of: agentRequests });
    if (!found) throw notFound('request');
    const state = stateOf(found.row, found.key);
    if (state === 'ended')
      throw conflict('REQUEST_ENDED', 'This request has ended: nobody answered in time, or its key was stopped.');
    if (state !== 'waiting')
      throw conflict('ALREADY_DECIDED', `This request was already ${state === 'declined' ? 'declined' : 'approved'}.`);
    // Nobody decides for an agent what they could not do themselves.
    if (!this.mayDecide(by, found.row)) {
      throw forbidden('You cannot do this yourself, so you cannot approve it for an agent.');
    }
    return found;
  }

  private mayDecide(by: Staff, row: Row): boolean {
    const action = this.actions.named(row.action);
    // An action no longer in the platform (its app was removed) cannot be run.
    if (!action || action.peopleOnly) return false;
    return action.permission === null || can(by.permissions, action.permission);
  }

  private view(by: Staff, row: Row, key: Key): z.output<typeof requestView> {
    const state = stateOf(row, key);
    return {
      ...row,
      risk: row.risk as 'money' | 'final',
      keyName: key.name,
      state,
      mayDecide: state === 'waiting' && this.mayDecide(by, row),
    };
  }
}

/** An answer as an agent reads it best: its JSON as JSON, anything else as text. */
function readable(answer: string | null): unknown {
  if (answer === null || answer === '') return answer;
  try {
    return JSON.parse(answer);
  } catch {
    return answer;
  }
}

const APPROVE = { permission: 'agents.approve' };

@ApiTags('Agents')
@Controller('stores/:storeId/agents/requests')
export class AgentRequestsController {
  constructor(@Inject(AgentRequests) private readonly requests: AgentRequests) {}

  @Get()
  @Endpoint({
    summary: 'What agents asked to do that waits for a person, or what was decided before, newest first',
    access: APPROVE,
    risk: 'read',
    peopleOnly: true,
    query: listQuery,
    returns: z.object({ waiting: z.number(), requests: z.array(requestView) }),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof listQuery>) {
    return this.requests.list(staff, query.show);
  }

  @Post(':id/approve')
  @Endpoint({
    summary: 'Approve what an agent asked: it runs once, at once, as the agent, and its answer is kept for the agent',
    access: APPROVE,
    risk: 'final',
    peopleOnly: true,
    returns: requestView,
    status: 200,
  })
  approve(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string, @Req() request: CommerceRequest) {
    return this.requests.approve(staff, id, request.socket.localPort);
  }

  @Post(':id/decline')
  @Endpoint({
    summary: 'Decline what an agent asked. Nothing is done, and the agent is told',
    access: APPROVE,
    risk: 'change',
    peopleOnly: true,
    returns: requestView,
    status: 200,
  })
  decline(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.requests.decline(staff, id);
  }
}
