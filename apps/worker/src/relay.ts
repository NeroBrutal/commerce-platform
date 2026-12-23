import {
  agentCalls,
  CORE_TASKS,
  events,
  EVERY_EVENT,
  KEEP_CALLS_DAYS,
  type Database,
  type ModuleCatalog,
} from '@commerce/core';
import type { Queue } from 'bullmq';
import { asc, inArray, isNull, lt } from 'drizzle-orm';

export interface EventJob {
  subscription: string;
  storeId: string;
  payload: Record<string, unknown>;
  /** Older jobs, queued before these were kept, have none. */
  eventId?: string;
  type?: string;
  agentKeyId?: string | null;
}

const BATCH = 200;
const KEEP_FOR = 30 * 24 * 60 * 60 * 1000;

/**
 * Hands stored events to the queue, one job per subscription: the apps', and the platform's own (`CORE_TASKS`). If the process stops between the queue and marking the
 * event as sent, the event is handed over again; the job's id makes the queue ignore the repeat.
 */
export async function relayEvents(db: Database, queue: Pick<Queue<EventJob>, 'addBulk'>, modules: ModuleCatalog) {
  return db.shared(async (tx) => {
    const waiting = await tx
      .select()
      .from(events)
      .where(isNull(events.sentAt))
      .orderBy(asc(events.id))
      .limit(BATCH)
      // Two workers can run at once: each takes events the other has not.
      .for('update', { skipLocked: true });
    if (waiting.length === 0) return 0;

    const subscriptions = [
      ...CORE_TASKS,
      ...modules.summaryTouches,
      ...modules.all.flatMap((module) => module.subscriptions ?? []),
    ];
    await queue.addBulk(
      waiting.flatMap((event) =>
        subscriptions
          .filter(
            (subscription) => subscription.event.type === event.type || subscription.event.type === EVERY_EVENT.type,
          )
          .map((subscription) => ({
            name: event.type,
            data: {
              subscription: subscription.name,
              storeId: event.storeId,
              payload: event.payload,
              eventId: event.id,
              type: event.type,
              agentKeyId: event.agentKeyId,
            },
            opts: { jobId: `${event.id}.${subscription.name}` },
          })),
      ),
    );
    await tx
      .update(events)
      .set({ sentAt: new Date() })
      .where(
        inArray(
          events.id,
          waiting.map((event) => event.id),
        ),
      );
    return waiting.length;
  });
}

export async function forgetOldEvents(db: Database): Promise<void> {
  await db.shared((tx) => tx.delete(events).where(lt(events.sentAt, new Date(Date.now() - KEEP_FOR))));
}

/** Agents' calls are kept 90 days, in every store. What they changed stays in each store's audit log. */
export async function forgetOldAgentCalls(db: Database): Promise<void> {
  const before = new Date(Date.now() - KEEP_CALLS_DAYS * 24 * 60 * 60 * 1000);
  await db.shared((tx) => tx.delete(agentCalls).where(lt(agentCalls.at, before)));
}
