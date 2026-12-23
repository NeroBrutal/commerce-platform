import { EVERY_EVENT, subscribe, type EventCause, type StoreTx } from '@commerce/core';
import { and, count, eq, gt, sql } from 'drizzle-orm';
import { RUNS_PER_DAY } from './routines.service.js';
import { routineRuns, routines, type RunEvent } from './tables.js';

/** Events gather in a routine's waiting run for this long, and a routine starts at most once in a minute. */
export const GATHER_MS = 15_000;
const APART_MS = 60_000;
/** The events a run is told about; the rest are only counted. */
export const EVENTS_KEPT = 20;

/**
 * Starts the routines waiting for this kind of event: each gets a run, or the event joins the one already waiting.
 * Never for what the routine's own key did, so a routine cannot start itself again and again.
 */
export async function startRoutines(tx: StoreTx, payload: Record<string, unknown>, cause: EventCause): Promise<void> {
  const waiting = await tx
    .select({ id: routines.id, keyId: routines.keyId })
    .from(routines)
    .where(and(eq(routines.trigger, 'event'), eq(routines.event, cause.type), eq(routines.paused, false)));
  const event: RunEvent = { id: cause.eventId, type: cause.type, payload };
  for (const routine of waiting) {
    if (cause.agentKeyId === routine.keyId) continue;
    await startOne(tx, routine.id, event);
  }
}

async function startOne(tx: StoreTx, routineId: string, event: RunEvent): Promise<void> {
  const mine = and(eq(routineRuns.routineId, routineId), gt(routineRuns.createdAt, sql`now() - interval '24 hours'`));
  // The same event handed over twice is one event.
  if (event.id) {
    const [seen] = await tx
      .select({ id: routineRuns.id })
      .from(routineRuns)
      .where(and(mine, sql`${routineRuns.events} @> ${JSON.stringify([{ id: event.id }])}::jsonb`))
      .limit(1);
    if (seen) return;
  }
  const joined = await join(tx, routineId, event);
  if (joined) return;
  const [today] = await tx.select({ count: count() }).from(routineRuns).where(mine);
  if (today!.count >= RUNS_PER_DAY) return;
  const [last] = await tx
    .select({ startedAt: sql<Date | null>`max(${routineRuns.startedAt})` })
    .from(routineRuns)
    .where(eq(routineRuns.routineId, routineId));
  const runAt = Math.max(Date.now() + GATHER_MS, (last?.startedAt ? new Date(last.startedAt).getTime() : 0) + APART_MS);
  const [added] = await tx
    .insert(routineRuns)
    .values({
      storeId: tx.storeId,
      routineId,
      reason: 'event',
      events: [event],
      eventCount: 1,
      runAt: new Date(runAt),
    })
    .onConflictDoNothing()
    .returning({ id: routineRuns.id });
  // Another event made the waiting run first: this one joins it.
  if (!added) await join(tx, routineId, event);
}

/** Adds the event to the routine's waiting run, if there is one. */
async function join(tx: StoreTx, routineId: string, event: RunEvent): Promise<boolean> {
  const joined = await tx
    .update(routineRuns)
    .set({
      events: sql`case when jsonb_array_length(${routineRuns.events}) < ${EVENTS_KEPT}
        then ${routineRuns.events} || ${JSON.stringify([event])}::jsonb else ${routineRuns.events} end`,
      eventCount: sql`${routineRuns.eventCount} + 1`,
    })
    .where(and(eq(routineRuns.routineId, routineId), eq(routineRuns.state, 'waiting')))
    .returning({ id: routineRuns.id });
  return joined.length > 0;
}

export const routineSubscriptions = [subscribe('ai.start-routines', EVERY_EVENT, startRoutines)];
