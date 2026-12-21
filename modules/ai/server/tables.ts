import { createdAt, stores } from '@commerce/core';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';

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
