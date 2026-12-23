import { at, createdAt, id, money, storeId, stores, type Translated } from '@commerce/core';
import { bigint, date, index, integer, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';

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
  /** What was really sold: the product's variant (docs/variants.md). */
  variantId: uuid().notNull(),
  /** Copied from the product when the order is placed, so a later change never rewrites an order. */
  title: jsonb().$type<Translated>().notNull(),
  /** The variant's name then, such as "Navy / 50×50"; null for a product without options. */
  variantTitle: jsonb().$type<Translated>(),
  sku: text(),
  unitPrice: money().notNull(),
  quantity: integer().notNull(),
});

/**
 * Orders by day on the store's clock, cancelled ones left out, kept by the worker (docs/summaries.md): one row per
 * day, customer's country and city, payment and status.
 */
export const salesDays = pgTable(
  'sales_days',
  {
    storeId: storeId(),
    day: date({ mode: 'string' }).notNull(),
    country: text().notNull(),
    /** The city as figures keep it: trimmed, in small letters, '' for none (`cityKey`). */
    city: text().notNull(),
    paymentMethod: text({ enum: PAYMENT_METHODS }).notNull(),
    status: text({ enum: ORDER_STATUSES }).notNull(),
    sales: money().notNull(),
    orders: integer().notNull(),
    items: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.day, t.country, t.city, t.paymentMethod, t.status] })],
);

/** By product alone: what each product sold for each day, on how many orders, how many of it, and its latest name. */
export const salesProductDays = pgTable(
  'sales_product_days',
  {
    storeId: storeId(),
    day: date({ mode: 'string' }).notNull(),
    productId: uuid().notNull(),
    sales: money().notNull(),
    orders: integer().notNull(),
    items: bigint({ mode: 'number' }).notNull(),
    /** The product's name on the day's latest order with it, and when that was placed. */
    title: jsonb().$type<Translated>().notNull(),
    lastAt: at().notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.day, t.productId] }), index().on(t.storeId, t.productId, t.day)],
);

/** By product and everything else sales are narrowed by: for the views that filter or group by those. */
export const salesProductDetailDays = pgTable(
  'sales_product_detail_days',
  {
    storeId: storeId(),
    day: date({ mode: 'string' }).notNull(),
    productId: uuid().notNull(),
    country: text().notNull(),
    city: text().notNull(),
    paymentMethod: text({ enum: PAYMENT_METHODS }).notNull(),
    status: text({ enum: ORDER_STATUSES }).notNull(),
    sales: money().notNull(),
    orders: integer().notNull(),
    items: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.day, t.productId, t.country, t.city, t.paymentMethod, t.status] })],
);
