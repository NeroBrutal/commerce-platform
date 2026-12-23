import { z } from 'zod';
import { acting } from '../access/acting.js';
import type { StoreTx } from '../db/database.js';
import { events } from '../db/schema.js';

export interface EventType<S extends z.ZodObject = z.ZodObject> {
  type: string;
  payload: S;
}

/** An event a module announces. Its payload carries ids, never personal data: a handler reads what it needs. */
export function defineEvent<S extends z.ZodObject>(type: string, payload: S): EventType<S> {
  return { type, payload };
}

/**
 * Announces an event. It is stored in the same transaction as the change it is about, and the worker delivers it
 * afterwards, so an event is never lost and never sent for a change that was undone.
 */
export async function announce<S extends z.ZodObject>(tx: StoreTx, event: EventType<S>, payload: z.input<S>) {
  await tx.insert(events).values({
    storeId: tx.storeId,
    type: event.type,
    payload: event.payload.parse(payload),
    agentKeyId: acting.getStore()?.agentKeyId ?? null,
  });
}

/** A subscription to this hears every event, whatever its type, with its payload as it was announced. */
export const EVERY_EVENT = defineEvent('*', z.looseObject({}));

/** Which event a subscription is handling: its id, its type, and the agent key whose request announced it, if any. */
export interface EventCause {
  eventId: string;
  type: string;
  agentKeyId: string | null;
}

/** Work the worker does after an event. It may run more than once for the same event, so it must be safe to repeat. */
export interface Subscription {
  /** Unique, and never renamed: it is part of the job's identity. */
  name: string;
  /** One event type, or `EVERY_EVENT`. */
  event: EventType;
  handle(tx: StoreTx, payload: Record<string, unknown>, cause: EventCause): Promise<void>;
}

export function subscribe<S extends z.ZodObject>(
  name: string,
  event: EventType<S>,
  handle: (tx: StoreTx, payload: z.output<S>, cause: EventCause) => Promise<void>,
): Subscription {
  return { name, event, handle: (tx, payload, cause) => handle(tx, event.payload.parse(payload), cause) };
}
