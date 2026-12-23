import {
  AgentKeys,
  agentKeys,
  AppError,
  audit,
  canGive,
  conflict,
  Database,
  forbidden,
  invalid,
  ModuleCatalog,
  notFound,
  page,
  roles,
  SecretBox,
  storeModules,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AiService } from './ai.service.js';
import { isTimeZone, nextTime, type Schedule } from './schedule.js';
import { routineRuns, routines, type RoutineTrigger } from './tables.js';

/** The most routines a store can have, and runs a routine may have in a day: the store's AI account pays for each. */
export const MAX_ROUTINES = 10;
export const RUNS_PER_DAY = 48;
/** Runs are kept this long. What a routine changed stays in Activity. */
export const KEEP_RUNS_DAYS = 90;
/** A routine's key lasts a year: saving the routine after that gives it a new one. */
const KEY_DAYS = 365;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const time = z.string().regex(HHMM, 'Give a time, such as 08:30');
export const routineTrigger = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hour'), minute: z.int().min(0).max(59) }),
  z.object({ kind: z.literal('day'), time }),
  z.object({
    kind: z.literal('week'),
    time,
    weekdays: z.array(z.int().min(0).max(6)).min(1, 'Choose at least one day').max(7),
  }),
  z.object({ kind: z.literal('event'), event: z.string().min(1).max(60) }),
]);
export type RoutineTriggerInput = z.output<typeof routineTrigger>;

export const routineInput = z.object({
  name: z.string().trim().min(1).max(48),
  instructions: z.string().trim().min(10, 'Say what it should do, in a sentence or more').max(2000),
  roleId: z.uuid(),
  timeZone: z.string().max(64).refine(isTimeZone, 'Choose a time zone'),
  trigger: routineTrigger,
  paused: z.boolean().default(false),
});
export type RoutineInput = z.output<typeof routineInput>;

export const runsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  after: z.uuid().optional(),
});

const date = z.date();
export const runSummary = z.object({
  id: z.string(),
  reason: z.enum(['schedule', 'event', 'now']),
  startedBy: z.string().nullable(),
  eventCount: z.number(),
  state: z.enum(['waiting', 'running', 'done', 'failed']),
  runAt: date,
  startedAt: date.nullable(),
  endedAt: date.nullable(),
  code: z.string().nullable(),
  message: z.string().nullable(),
  /** The answer's first line, for a list. */
  summary: z.string().nullable(),
});
export const runView = runSummary.extend({
  routineId: z.string(),
  routineName: z.string(),
  events: z.array(z.object({ id: z.string(), type: z.string(), payload: z.record(z.string(), z.unknown()) })),
  steps: z.array(z.object({ tool: z.string(), title: z.string(), failed: z.boolean().optional() })),
  answer: z.string().nullable(),
});
export const routineView = z.object({
  id: z.string(),
  name: z.string(),
  instructions: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  timeZone: z.string(),
  trigger: routineTrigger,
  paused: z.boolean(),
  madeBy: z.string(),
  key: z.object({ id: z.string(), state: z.enum(['active', 'expired', 'cancelled']), expiresAt: date }),
  nextAt: date.nullable(),
  lastRun: runSummary.nullable(),
  runsToday: z.number(),
  createdAt: date,
});
export const routinesView = z.object({
  routines: z.array(routineView),
  roles: z.array(z.object({ id: z.string(), name: z.string(), builtIn: z.boolean(), mayGive: z.boolean() })),
  /** What can start a routine: the events of the apps that are on. */
  events: z.array(z.object({ type: z.string(), label: z.object({ en: z.string(), ar: z.string() }) })),
  limits: z.object({ routines: z.number(), runsPerDay: z.number() }),
});

/** Where a routine's key is locked: tied to the key, so it opens only for it. */
export const keyPlace = (keyId: string) => `routine-key:${keyId}`;
/** Its key's name, shown in Activity next to everything it does. */
const keyName = (name: string) => `${name} (routine)`;

type Row = typeof routines.$inferSelect;
type RunRow = typeof routineRuns.$inferSelect;

/** Routines: standing instructions the AI carries out on its own, each with its own agent key and role. */
@Injectable()
export class RoutinesService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AgentKeys) private readonly keys: AgentKeys,
    @Inject(SecretBox) private readonly secrets: SecretBox,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
    @Inject(AiService) private readonly ai: AiService,
  ) {}

  list(by: Staff) {
    return this.db.inStore(by.storeId, async (tx) => {
      const rows = await tx
        .select({ routine: routines, key: agentKeys, roleName: roles.name })
        .from(routines)
        .innerJoin(agentKeys, eq(agentKeys.id, routines.keyId))
        .innerJoin(roles, eq(roles.id, agentKeys.roleId))
        .orderBy(asc(routines.name));
      const ids = rows.map((row) => row.routine.id);
      const last = ids.length
        ? await tx
            .selectDistinctOn([routineRuns.routineId])
            .from(routineRuns)
            .where(inArray(routineRuns.routineId, ids))
            .orderBy(routineRuns.routineId, desc(routineRuns.id))
        : [];
      const today = ids.length ? await this.runsToday(tx, ids) : new Map<string, number>();
      const all = await tx.select().from(roles).orderBy(asc(roles.createdAt));
      return {
        routines: rows.map(({ routine, key, roleName }) => ({
          ...viewOf(routine),
          roleId: key.roleId,
          roleName,
          key: { id: key.id, state: keyState(key), expiresAt: key.expiresAt },
          lastRun: summaryOf(last.find((run) => run.routineId === routine.id)),
          runsToday: today.get(routine.id) ?? 0,
        })),
        roles: all.map((role) => ({
          id: role.id,
          name: role.name,
          builtIn: role.builtIn,
          mayGive: canGive(by.permissions, role.permissions),
        })),
        events: await this.events(tx),
        limits: { routines: MAX_ROUTINES, runsPerDay: RUNS_PER_DAY },
      };
    });
  }

  async make(by: Staff, input: RoutineInput) {
    await this.db.inStore(by.storeId, async (tx) => {
      const [made] = await tx.select({ count: count() }).from(routines);
      if (made!.count >= MAX_ROUTINES) {
        throw conflict('TOO_MANY_ROUTINES', `A store can have ${MAX_ROUTINES} routines. Remove one first.`);
      }
      await this.check(tx, input);
    });
    // Its own key, with the role chosen: the same rule as any key, nobody gives more than they hold.
    const key = await this.keys.make(by, {
      name: keyName(input.name),
      roleId: input.roleId,
      days: KEY_DAYS,
      withoutApproval: [],
      callsPerHour: 600,
    });
    try {
      return await this.db.inStore(by.storeId, async (tx) => {
        const [routine] = await tx
          .insert(routines)
          .values({
            storeId: by.storeId,
            ...columnsOf(input),
            keyId: key.agent.id,
            lockedKey: this.secrets.lock(key.key, keyPlace(key.agent.id)),
            madeBy: by.name,
            nextAt: nextOf(input),
          })
          .returning();
        await audit(tx, by, {
          storeId: by.storeId,
          action: 'routine.made',
          subject: input.name,
          details: { trigger: input.trigger.kind, role: key.agent.roleName },
        });
        return { id: routine!.id };
      });
    } catch (error) {
      // Saving failed after the key was made: it must not stay working with nothing behind it.
      await this.keys.cancel(by, key.agent.id);
      throw error;
    }
  }

  async change(by: Staff, id: string, input: RoutineInput) {
    const { routine, key } = await this.db.inStore(by.storeId, async (tx) => {
      const found = await this.find(tx, id);
      await this.check(tx, input, id);
      return found;
    });
    let keyId = routine.keyId;
    let lockedKey = routine.lockedKey;
    // A new role, or a key that was stopped or has ended, gets a new key; the old one stops.
    const renewed = input.roleId !== key.roleId || keyState(key) !== 'active';
    if (renewed) {
      await this.mayGive(by, input.roleId);
      await this.keys.cancel(by, key.id);
      const made = await this.keys.make(by, {
        name: keyName(input.name),
        roleId: input.roleId,
        days: KEY_DAYS,
        withoutApproval: [],
        callsPerHour: 600,
      });
      keyId = made.agent.id;
      lockedKey = this.secrets.lock(made.key, keyPlace(made.agent.id));
    }
    await this.db.inStore(by.storeId, async (tx) => {
      await tx
        .update(routines)
        .set({ ...columnsOf(input), keyId, lockedKey, nextAt: nextOf(input), updatedAt: new Date() })
        .where(eq(routines.id, id));
      // Paused, or now started by something else: what was waiting does not run.
      if (input.paused || input.trigger.kind !== routine.trigger) {
        await tx.delete(routineRuns).where(and(eq(routineRuns.routineId, id), eq(routineRuns.state, 'waiting')));
      }
      await audit(tx, by, {
        storeId: by.storeId,
        action: input.paused && !routine.paused ? 'routine.paused' : 'routine.changed',
        subject: input.name,
        details: { trigger: input.trigger.kind, ...(renewed ? { newKey: true } : {}) },
      });
    });
  }

  async remove(by: Staff, id: string): Promise<void> {
    const { routine } = await this.db.inStore(by.storeId, (tx) => this.find(tx, id));
    await this.keys.cancel(by, routine.keyId);
    await this.db.inStore(by.storeId, async (tx) => {
      await tx.delete(routines).where(eq(routines.id, id));
      await audit(tx, by, { storeId: by.storeId, action: 'routine.removed', subject: routine.name });
    });
  }

  /** Runs it as soon as the worker can, even when paused: to try it. */
  async runNow(by: Staff, id: string) {
    await this.db.inStore(by.storeId, (tx) => this.find(tx, id));
    await this.ai.mustBeConnected(by.storeId);
    return this.db.inStore(by.storeId, async (tx) => {
      const { routine } = await this.find(tx, id);
      if (((await this.runsToday(tx, [id])).get(id) ?? 0) >= RUNS_PER_DAY) {
        throw new AppError(
          429,
          'TOO_MANY_RUNS',
          `This routine ran ${RUNS_PER_DAY} times in the last 24 hours. Try again later.`,
        );
      }
      const now = new Date();
      const [added] = await tx
        .insert(routineRuns)
        .values({ storeId: by.storeId, routineId: id, reason: 'now', startedBy: by.name, runAt: now })
        .onConflictDoNothing()
        .returning();
      // One was already waiting, for its time or for events: it runs now instead, with them.
      const run =
        added ??
        (
          await tx
            .update(routineRuns)
            .set({ runAt: now, startedBy: by.name })
            .where(and(eq(routineRuns.routineId, id), eq(routineRuns.state, 'waiting')))
            .returning()
        )[0];
      if (!run) throw conflict('ROUTINE_BUSY', 'This routine is starting. Try again in a moment.');
      await audit(tx, by, { storeId: by.storeId, action: 'routine.started', subject: routine.name });
      return summaryOf(run)!;
    });
  }

  runs(by: Staff, id: string, query: z.output<typeof runsQuery>) {
    return this.db.inStore(by.storeId, async (tx) => {
      await this.find(tx, id);
      const rows = await tx
        .select()
        .from(routineRuns)
        .where(and(eq(routineRuns.routineId, id), ...(query.after ? [lt(routineRuns.id, query.after)] : [])))
        .orderBy(desc(routineRuns.id))
        .limit(query.limit + 1);
      const listed = page(rows, query.limit);
      return { items: listed.items.map((run) => summaryOf(run)!), nextCursor: listed.nextCursor };
    });
  }

  run(by: Staff, runId: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [found] = await tx
        .select({ run: routineRuns, routineName: routines.name })
        .from(routineRuns)
        .innerJoin(routines, eq(routines.id, routineRuns.routineId))
        .where(eq(routineRuns.id, runId));
      if (!found) throw notFound('run');
      const { run, routineName } = found;
      return {
        ...summaryOf(run)!,
        routineId: run.routineId,
        routineName,
        events: run.events,
        steps: run.steps,
        answer: run.answer,
      };
    });
  }

  private async find(tx: StoreTx, id: string) {
    const [found] = await tx
      .select({ routine: routines, key: agentKeys })
      .from(routines)
      .innerJoin(agentKeys, eq(agentKeys.id, routines.keyId))
      .where(eq(routines.id, id));
    if (!found) throw notFound('routine');
    return found;
  }

  /** What a store can save: a name of its own, and an event one of its apps that are on announces. */
  private async check(tx: StoreTx, input: RoutineInput, id?: string): Promise<void> {
    const [taken] = await tx
      .select({ id: routines.id })
      .from(routines)
      .where(and(eq(routines.name, input.name), ...(id ? [ne(routines.id, id)] : [])));
    if (taken) throw invalid({ name: 'Another routine has this name' });
    if (input.trigger.kind === 'event') {
      const event = input.trigger.event;
      if (!(await this.events(tx)).some((each) => each.type === event)) {
        throw invalid({ 'trigger.event': 'Choose something that can happen in this store' });
      }
    }
  }

  private async mayGive(by: Staff, roleId: string): Promise<void> {
    const [role] = await this.db.inStore(by.storeId, (tx) => tx.select().from(roles).where(eq(roles.id, roleId)));
    if (!role) throw invalid({ roleId: 'This store has no such role' });
    if (!canGive(by.permissions, role.permissions)) {
      throw forbidden('This role can do more than you can, so you cannot give it to an agent.');
    }
  }

  private async events(tx: StoreTx) {
    const on = await tx
      .select({ module: storeModules.module })
      .from(storeModules)
      .where(eq(storeModules.enabled, true));
    const appsOn = new Set(on.map((row) => row.module));
    return this.modules.all
      .filter((module) => appsOn.has(module.id))
      .flatMap((module) => module.announces ?? [])
      .map(({ event, label }) => ({ type: event.type, label }));
  }

  private async runsToday(tx: StoreTx, ids: string[]) {
    const rows = await tx
      .select({ routineId: routineRuns.routineId, count: count() })
      .from(routineRuns)
      .where(and(inArray(routineRuns.routineId, ids), gt(routineRuns.createdAt, sql`now() - interval '24 hours'`)))
      .groupBy(routineRuns.routineId);
    return new Map(rows.map((row) => [row.routineId, row.count]));
  }
}

/** The columns a routine's trigger and settings are kept in. */
function columnsOf(input: RoutineInput) {
  const { trigger } = input;
  return {
    name: input.name,
    instructions: input.instructions,
    timeZone: input.timeZone,
    paused: input.paused,
    trigger: trigger.kind as RoutineTrigger,
    minute: trigger.kind === 'hour' ? trigger.minute : null,
    time: trigger.kind === 'day' || trigger.kind === 'week' ? trigger.time : null,
    weekdays: trigger.kind === 'week' ? [...new Set(trigger.weekdays)].sort() : null,
    event: trigger.kind === 'event' ? trigger.event : null,
  };
}

/** A routine's schedule, or none when an event starts it. */
export function scheduleOf(row: Pick<Row, 'trigger' | 'minute' | 'time' | 'weekdays'>): Schedule | undefined {
  if (row.trigger === 'hour') return { trigger: 'hour', minute: row.minute! };
  if (row.trigger === 'day') return { trigger: 'day', time: row.time! };
  if (row.trigger === 'week') return { trigger: 'week', time: row.time!, weekdays: row.weekdays! };
  return undefined;
}

function nextOf(input: RoutineInput): Date | null {
  const schedule = scheduleOf(columnsOf(input));
  return schedule && !input.paused ? nextTime(schedule, input.timeZone, new Date()) : null;
}

function triggerOf(row: Row): RoutineTriggerInput {
  if (row.trigger === 'hour') return { kind: 'hour', minute: row.minute! };
  if (row.trigger === 'day') return { kind: 'day', time: row.time! };
  if (row.trigger === 'week') return { kind: 'week', time: row.time!, weekdays: row.weekdays! };
  return { kind: 'event', event: row.event! };
}

function viewOf(row: Row) {
  return {
    id: row.id,
    name: row.name,
    instructions: row.instructions,
    timeZone: row.timeZone,
    trigger: triggerOf(row),
    paused: row.paused,
    madeBy: row.madeBy,
    nextAt: row.nextAt,
    createdAt: row.createdAt,
  };
}

function summaryOf(run: RunRow | undefined) {
  if (!run) return null;
  const firstLine = run.answer?.split('\n').find((line) => line.trim()) ?? null;
  return {
    id: run.id,
    reason: run.reason,
    startedBy: run.startedBy,
    eventCount: run.eventCount,
    state: run.state,
    runAt: run.runAt,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    code: run.code,
    message: run.message,
    summary: firstLine ? firstLine.replace(/[*_`]/g, '').slice(0, 200) : null,
  };
}

function keyState(key: { cancelledAt: Date | null; expiresAt: Date }) {
  if (key.cancelledAt) return 'cancelled' as const;
  return key.expiresAt.getTime() <= Date.now() ? ('expired' as const) : ('active' as const);
}
