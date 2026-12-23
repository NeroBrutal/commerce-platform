import { createdAt, id, money, storeId } from '@commerce/core';
import { date, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const customers = pgTable('customers', {
  id: id(),
  storeId: storeId(),
  name: text().notNull(),
  email: text(),
  phone: text(),
  city: text(),
  country: text().notNull(),
  /** Kept up to date by the worker from the customer's orders (the sales module). */
  orderCount: integer().notNull().default(0),
  totalSpent: money().notNull().default(0),
  createdAt: createdAt(),
});

/** New customers by day on the store's clock, country and city, kept by the worker (docs/summaries.md). */
export const customerDays = pgTable(
  'customer_days',
  {
    storeId: storeId(),
    day: date({ mode: 'string' }).notNull(),
    country: text().notNull(),
    /** The city as figures keep it: trimmed, in small letters, '' for none (`cityKey`). */
    city: text().notNull(),
    customers: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.day, t.country, t.city] })],
);
