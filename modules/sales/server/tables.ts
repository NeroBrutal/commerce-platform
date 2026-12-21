import { createdAt, id, money, storeId, stores, type Translated } from '@commerce/core';
import { integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

export const ORDER_STATUSES = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const PAYMENT_METHODS = ['cash_on_delivery', 'card'] as const;

export const orderNumbers = pgTable('order_numbers', {
  storeId: uuid()
    .primaryKey()
    .references(() => stores.id),
  last: integer().notNull(),
});

export const orders = pgTable('orders', {
  id: id(),
  storeId: storeId(),
  number: integer().notNull(),
  customerId: uuid().notNull(),
  status: text({ enum: ORDER_STATUSES }).notNull().default('new'),
  paymentMethod: text({ enum: PAYMENT_METHODS }).notNull(),
  currency: text().notNull(),
  total: money().notNull(),
  placedAt: createdAt(),
});

export const orderLines = pgTable('order_lines', {
  id: id(),
  storeId: storeId(),
  orderId: uuid().notNull(),
  productId: uuid().notNull(),
  /** Copied from the product when the order is placed, so a later change never rewrites an order. */
  title: jsonb().$type<Translated>().notNull(),
  unitPrice: money().notNull(),
  quantity: integer().notNull(),
});
