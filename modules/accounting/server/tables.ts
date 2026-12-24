import { at, createdAt, id, money, storeId, stores, type Translated } from '@commerce/core';
import { boolean, date, integer, jsonb, pgTable, primaryKey, smallint, text, uuid } from 'drizzle-orm/pg-core';

/** What an account is. The type decides where it shows in the reports and which side it normally sits on. */
export const ACCOUNT_TYPES = [
  'bank_cash',
  'receivable',
  'current_asset',
  'fixed_asset',
  'payable',
  'current_liability',
  'tax',
  'equity',
  'income',
  'cost_of_sales',
  'expense',
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Income, cost of sales and expenses: what a year-end close moves into retained earnings. */
export const PROFIT_AND_LOSS: readonly AccountType[] = ['income', 'cost_of_sales', 'expense'];

export const JOURNAL_KINDS = ['sales', 'purchases', 'bank', 'cash', 'general'] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

export const ENTRY_STATUSES = ['draft', 'posted'] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];
/** `document`: posted by another app for one of its documents, such as an invoice. Cancelled there, not reversed here. */
export const ENTRY_KINDS = ['manual', 'reversal', 'closing', 'document'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const books = pgTable('accounting_books', {
  storeId: uuid()
    .primaryKey()
    .references(() => stores.id, { onDelete: 'cascade' }),
  /** The country chart the accounts were made from (charts.ts). */
  chart: text().notNull(),
  /** The month the financial year starts in, 1 for January. */
  yearStarts: smallint().notNull().default(1),
  /** Nothing dated on or before it can be posted, reversed or changed. */
  lockedThrough: date({ mode: 'string' }),
  /** Nothing dated on or before it can touch a tax account: a tax return was filed through it (the tax app). */
  taxLockedThrough: date({ mode: 'string' }),
  createdAt: createdAt(),
});

export const accounts = pgTable('accounts', {
  id: id(),
  storeId: storeId(),
  code: text().notNull(),
  name: jsonb().$type<Translated>().notNull(),
  type: text({ enum: ACCOUNT_TYPES }).notNull(),
  /** What the platform uses it for, such as `retained_earnings`, so it is found after it is renamed. */
  role: text(),
  archived: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const journals = pgTable('journals', {
  id: id(),
  storeId: storeId(),
  /** Starts every entry number in it: GEN/2026/0001. */
  code: text().notNull(),
  name: jsonb().$type<Translated>().notNull(),
  kind: text({ enum: JOURNAL_KINDS }).notNull(),
  role: text(),
  archived: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const entries = pgTable('journal_entries', {
  id: id(),
  storeId: storeId(),
  journalId: uuid().notNull(),
  number: text(),
  status: text({ enum: ENTRY_STATUSES }).notNull().default('draft'),
  kind: text({ enum: ENTRY_KINDS }).notNull().default('manual'),
  date: date({ mode: 'string' }).notNull(),
  memo: text().notNull().default(''),
  currency: text().notNull(),
  reverses: uuid(),
  reversedBy: uuid(),
  /** What another app posted it for, in each language: "Invoice INV/2026/0001". */
  source: jsonb().$type<Translated>(),
  /** That document's dashboard address, such as `/invoices/<id>`. */
  sourcePath: text(),
  createdAt: createdAt(),
  postedAt: at(),
});

export const lines = pgTable('journal_lines', {
  id: id(),
  storeId: storeId(),
  entryId: uuid().notNull(),
  accountId: uuid().notNull(),
  position: smallint().notNull(),
  debit: money().notNull().default(0),
  credit: money().notNull().default(0),
  description: text().notNull().default(''),
});

export const entryNumbers = pgTable(
  'entry_numbers',
  {
    storeId: storeId(),
    journalId: uuid().notNull(),
    year: integer().notNull(),
    last: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.journalId, t.year] })],
);

export const yearClosings = pgTable(
  'year_closings',
  {
    storeId: storeId(),
    yearEnds: date({ mode: 'string' }).notNull(),
    entryId: uuid(),
    closedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.yearEnds] })],
);
