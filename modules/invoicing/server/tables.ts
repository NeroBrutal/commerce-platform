import { at, createdAt, id, money, storeId, type Translated } from '@commerce/core';
import { boolean, date, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, uuid } from 'drizzle-orm/pg-core';

/** Invoices and credit notes go to customers; bills and supplier credits come from suppliers. */
export const KINDS = ['invoice', 'credit_note', 'bill', 'supplier_credit'] as const;
export type Kind = (typeof KINDS)[number];

export const SIDES = ['sales', 'purchases'] as const;
export type Side = (typeof SIDES)[number];

export const DOCUMENT_STATUSES = ['draft', 'posted', 'cancelled'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const TAX_USES = ['sales', 'purchases', 'both'] as const;
export type TaxUse = (typeof TAX_USES)[number];

/** One part of a tax rate: India's GST 18% is CGST 9% and SGST 9%. A rate is in hundredths of a percent: 500 is 5%. */
export interface TaxPart {
  name: string;
  rate: number;
  /** Where its tax goes on invoices and credit notes; null when the rate is for purchases only. */
  salesAccountId: string | null;
  /** Where its tax goes on bills and supplier credits; null when the rate is for sales only. */
  purchasesAccountId: string | null;
}

/** A part of a line's tax as it was worked out: "VAT", 500, the Output VAT account, 250. */
export interface LineTaxPart {
  name: string;
  rate: number;
  accountId: string;
  amount: number;
}

export const suppliers = pgTable('suppliers', {
  id: id(),
  storeId: storeId(),
  name: text().notNull(),
  email: text(),
  phone: text(),
  city: text(),
  country: text(),
  taxNumber: text(),
  archived: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const taxes = pgTable('taxes', {
  id: id(),
  storeId: storeId(),
  name: jsonb().$type<Translated>().notNull(),
  applies: text({ enum: TAX_USES }).notNull(),
  parts: jsonb().$type<TaxPart[]>().notNull(),
  archived: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const documents = pgTable('documents', {
  id: id(),
  storeId: storeId(),
  kind: text({ enum: KINDS }).notNull(),
  number: text(),
  status: text({ enum: DOCUMENT_STATUSES }).notNull().default('draft'),
  customerId: uuid(),
  supplierId: uuid(),
  date: date({ mode: 'string' }).notNull(),
  dueDate: date({ mode: 'string' }).notNull(),
  reference: text().notNull().default(''),
  notes: text().notNull().default(''),
  currency: text().notNull(),
  subtotal: money().notNull().default(0),
  tax: money().notNull().default(0),
  total: money().notNull().default(0),
  /** What payments and credits have taken off the total so far. */
  settled: money().notNull().default(0),
  /** The invoice or bill a credit is against. */
  creditsId: uuid(),
  entryId: uuid(),
  cancelEntryId: uuid(),
  createdAt: createdAt(),
  postedAt: at(),
  cancelledAt: at(),
});

export const documentLines = pgTable('document_lines', {
  id: id(),
  storeId: storeId(),
  documentId: uuid().notNull(),
  position: smallint().notNull(),
  description: text().notNull(),
  quantity: numeric({ precision: 14, scale: 3 }).notNull(),
  unitPrice: money().notNull(),
  accountId: uuid().notNull(),
  taxId: uuid(),
  net: money().notNull(),
  tax: money().notNull(),
  /** The tax rate's parts as they were when the line was saved, each with its amount. */
  taxParts: jsonb().$type<LineTaxPart[]>().notNull().default([]),
});

export const documentNumbers = pgTable(
  'document_numbers',
  {
    storeId: storeId(),
    kind: text().notNull(),
    year: integer().notNull(),
    last: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.kind, t.year] })],
);

export const payments = pgTable('payments', {
  id: id(),
  storeId: storeId(),
  documentId: uuid().notNull(),
  date: date({ mode: 'string' }).notNull(),
  amount: money().notNull(),
  accountId: uuid().notNull(),
  entryId: uuid().notNull(),
  cancelEntryId: uuid(),
  createdAt: createdAt(),
  cancelledAt: at(),
});

export const creditUses = pgTable('credit_uses', {
  id: id(),
  storeId: storeId(),
  creditId: uuid().notNull(),
  documentId: uuid().notNull(),
  amount: money().notNull(),
  createdAt: createdAt(),
});

/** Money paid before there is an invoice or bill to put it against, kept as the customer's or supplier's credit. */
export const advances = pgTable('advances', {
  id: id(),
  storeId: storeId(),
  side: text({ enum: SIDES }).notNull(),
  customerId: uuid(),
  supplierId: uuid(),
  date: date({ mode: 'string' }).notNull(),
  amount: money().notNull(),
  used: money().notNull().default(0),
  accountId: uuid().notNull(),
  entryId: uuid().notNull(),
  cancelEntryId: uuid(),
  createdAt: createdAt(),
  cancelledAt: at(),
});

export const advanceUses = pgTable('advance_uses', {
  id: id(),
  storeId: storeId(),
  advanceId: uuid().notNull(),
  documentId: uuid().notNull(),
  amount: money().notNull(),
  createdAt: createdAt(),
});
