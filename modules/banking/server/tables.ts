import { at, createdAt, id, money, storeId } from '@commerce/core';
import { bigint, boolean, customType, date, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import type { Mapping } from './csv.js';

const bytes = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const MADE = ['ledger', 'payment', 'advance', 'entry'] as const;
export type Made = (typeof MADE)[number];

export const DIRECTIONS = ['in', 'out', 'both'] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const bankAccounts = pgTable('bank_accounts', {
  id: id(),
  storeId: storeId(),
  accountId: uuid().notNull(),
  name: text().notNull(),
  bank: text().notNull().default(''),
  numberEnd: text().notNull().default(''),
  /** How its last file was read, and that file's column names: kept for the next file with the same ones. */
  mapping: jsonb().$type<Mapping & { heading?: string[] }>(),
  archived: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const bankUploads = pgTable('bank_uploads', {
  id: id(),
  storeId: storeId(),
  bankAccountId: uuid().notNull(),
  fileName: text().notNull().default(''),
  body: bytes().notNull(),
  createdAt: createdAt(),
});

export const bankStatements = pgTable('bank_statements', {
  id: id(),
  storeId: storeId(),
  bankAccountId: uuid().notNull(),
  fileName: text().notNull().default(''),
  firstDate: date({ mode: 'string' }).notNull(),
  lastDate: date({ mode: 'string' }).notNull(),
  lines: integer().notNull(),
  skipped: integer().notNull().default(0),
  importedAt: createdAt(),
});

export const bankLines = pgTable('bank_lines', {
  id: id(),
  storeId: storeId(),
  bankAccountId: uuid().notNull(),
  statementId: uuid().notNull(),
  position: integer().notNull(),
  date: date({ mode: 'string' }).notNull(),
  description: text().notNull().default(''),
  reference: text().notNull().default(''),
  amount: money().notNull(),
  balance: bigint({ mode: 'number' }),
  fingerprint: text().notNull(),
  matchedAt: at(),
});

export const bankMatches = pgTable('bank_matches', {
  id: id(),
  storeId: storeId(),
  lineId: uuid().notNull(),
  ledgerLineId: uuid().notNull(),
  made: text({ enum: MADE }).notNull(),
  madeId: uuid(),
  createdAt: createdAt(),
});

export const bankRules = pgTable('bank_rules', {
  id: id(),
  storeId: storeId(),
  bankAccountId: uuid(),
  contains: text().notNull(),
  direction: text({ enum: DIRECTIONS }).notNull(),
  accountId: uuid().notNull(),
  memo: text().notNull().default(''),
  createdAt: createdAt(),
});
