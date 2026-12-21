import { createdAt, id, money, storeId } from '@commerce/core';
import { integer, pgTable, text } from 'drizzle-orm/pg-core';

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
