import { at, createdAt, id, storeId, stores } from '@commerce/core';
import { boolean, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

export const AI_PROVIDERS = ['anthropic', 'openai'] as const;
export type AiProviderId = (typeof AI_PROVIDERS)[number];

export const aiConnections = pgTable('ai_connections', {
  storeId: uuid()
    .primaryKey()
    .references(() => stores.id),
  provider: text({ enum: AI_PROVIDERS }).notNull(),
  model: text().notNull(),
  lockedKey: text().notNull(),
  /** The last four characters, so people can tell which key is in use. */
  keyEnding: text().notNull(),
  updatedAt: createdAt(),
});

export const ROUTINE_TRIGGERS = ['hour', 'day', 'week', 'event'] as const;
export type RoutineTrigger = (typeof ROUTINE_TRIGGERS)[number];
export const RUN_REASONS = ['schedule', 'event', 'now'] as const;
export const RUN_STATES = ['waiting', 'running', 'done', 'failed'] as const;
export type RunState = (typeof RUN_STATES)[number];

/** One event a run answers: its id and type, and its payload of ids. */
export interface RunEvent {
  id: string;
  type: string;
  payload: Record<string, unknown>;
}
/** One tool a run used. */
export interface RunStep {
  tool: string;
  title: string;
  failed?: boolean;
}

/** A standing instruction the AI carries out on its own, with its own agent key (migrations/002_routines.sql). */
export const routines = pgTable('routines', {
  id: id(),
  storeId: storeId(),
  name: text().notNull(),
  instructions: text().notNull(),
  trigger: text({ enum: ROUTINE_TRIGGERS }).notNull(),
  minute: integer(),
  time: text(),
  weekdays: integer().array(),
  event: text(),
  timeZone: text().notNull(),
  keyId: uuid().notNull(),
  lockedKey: text().notNull(),
  paused: boolean().notNull().default(false),
  madeBy: text().notNull(),
  nextAt: at(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
});

export const routineRuns = pgTable('routine_runs', {
  id: id(),
  storeId: storeId(),
  routineId: uuid().notNull(),
  reason: text({ enum: RUN_REASONS }).notNull(),
  startedBy: text(),
  events: jsonb().$type<RunEvent[]>().notNull().default([]),
  eventCount: integer().notNull().default(0),
  state: text({ enum: RUN_STATES }).notNull().default('waiting'),
  runAt: at().notNull().defaultNow(),
  startedAt: at(),
  endedAt: at(),
  steps: jsonb().$type<RunStep[]>().notNull().default([]),
  answer: text(),
  code: text(),
  message: text(),
  createdAt: createdAt(),
});
