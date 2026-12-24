import { at, createdAt, id, money, storeId } from '@commerce/core';
import { date, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { SCHEMES } from '../../invoicing/public.js';
import type { Adjustment, Section } from './boxes.js';

export const RETURN_STATUSES = ['open', 'filed'] as const;

/** A period's return, once the accountant has adjusted or filed it. Untouched periods are worked out on the fly. */
export const taxReturns = pgTable('tax_returns', {
  id: id(),
  storeId: storeId(),
  scheme: text({ enum: SCHEMES }).notNull(),
  startsOn: date({ mode: 'string' }).notNull(),
  endsOn: date({ mode: 'string' }).notNull(),
  adjustments: jsonb().$type<Adjustment[]>().notNull().default([]),
  status: text({ enum: RETURN_STATUSES }).notNull().default('open'),
  /** The boxes as they were filed. */
  boxes: jsonb().$type<Section[]>(),
  /** What was due (above nothing) or to be refunded (below), as filed. */
  net: money(),
  /** The authority's reference for the filing. */
  reference: text().notNull().default(''),
  filedBy: text(),
  filedAt: at(),
  /** The entry that moved the period's tax into what is due. */
  entryId: uuid(),
  createdAt: createdAt(),
});
