import { defineSummary, touch, type StoreTx } from '@commerce/core';
import { eq, sql } from 'drizzle-orm';
import { cityKey, customers } from '../../customers/public.js';
import { orderMoved, orderPlaced } from './orders.service.js';
import { optionKey } from './sales.js';
import {
  orderLines,
  orders,
  salesDays,
  salesOptionDays,
  salesProductDays,
  salesProductDetailDays,
  salesVariantDays,
} from './tables.js';

/** The moment the order was placed: placing it, or moving it along, changes that day's sums. */
const placedAt = async (tx: StoreTx, payload: { orderId: string }) =>
  (await tx.select({ at: orders.placedAt }).from(orders).where(eq(orders.id, payload.orderId))).map((row) => row.at);

const touches = [touch(orderPlaced, placedAt), touch(orderMoved, placedAt)];

/** Sales by day (docs/summaries.md): what the figures, breakdowns and the sales report read for the days that are over. */
export const summaries = [
  defineSummary({
    id: 'orders',
    table: salesDays,
    rows: (days) => sql`
      select o.store_id, o.day, o.country, o.city, o.payment_method, o.status,
        sum(o.total)::bigint, count(*)::int, sum(o.items)::bigint
      from (
        select ${orders.storeId} as store_id,
          (${orders.placedAt} at time zone ${days.zone})::date as day,
          ${customers.country} as country,
          ${cityKey} as city,
          ${orders.paymentMethod} as payment_method,
          ${orders.status} as status,
          ${orders.total} as total,
          (select coalesce(sum(l.quantity), 0) from ${orderLines} l where l.order_id = ${orders.id}) as items
        from ${orders}
        join ${customers} on ${customers.id} = ${orders.customerId}
        where ${orders.placedAt} >= ${days.start} and ${orders.placedAt} < ${days.end}
          and ${orders.status} <> 'cancelled'
      ) o
      group by 1, 2, 3, 4, 5, 6`,
    touches,
  }),
  defineSummary({
    id: 'products',
    table: salesProductDays,
    rows: (days) => sql`
      select ${orders.storeId},
        (${orders.placedAt} at time zone ${days.zone})::date,
        ${orderLines.productId},
        sum(${orderLines.unitPrice} * ${orderLines.quantity})::bigint,
        count(distinct ${orders.id})::int,
        sum(${orderLines.quantity})::bigint,
        (array_agg(${orderLines.title} order by ${orders.placedAt} desc, ${orderLines.id} desc))[1],
        max(${orders.placedAt})
      from ${orderLines}
      join ${orders} on ${orders.id} = ${orderLines.orderId}
      where ${orders.placedAt} >= ${days.start} and ${orders.placedAt} < ${days.end}
        and ${orders.status} <> 'cancelled'
      group by 1, 2, 3`,
    touches,
  }),
  defineSummary({
    id: 'product-details',
    table: salesProductDetailDays,
    rows: (days) => sql`
      select ${orders.storeId},
        (${orders.placedAt} at time zone ${days.zone})::date,
        ${orderLines.productId},
        ${customers.country},
        ${cityKey},
        ${orders.paymentMethod},
        ${orders.status},
        sum(${orderLines.unitPrice} * ${orderLines.quantity})::bigint,
        count(distinct ${orders.id})::int,
        sum(${orderLines.quantity})::bigint
      from ${orderLines}
      join ${orders} on ${orders.id} = ${orderLines.orderId}
      join ${customers} on ${customers.id} = ${orders.customerId}
      where ${orders.placedAt} >= ${days.start} and ${orders.placedAt} < ${days.end}
        and ${orders.status} <> 'cancelled'
      group by 1, 2, 3, 4, 5, 6, 7`,
    touches,
  }),
  defineSummary({
    id: 'variants',
    table: salesVariantDays,
    rows: (days) => sql`
      select ${orders.storeId},
        (${orders.placedAt} at time zone ${days.zone})::date,
        ${orderLines.variantId},
        ${orderLines.productId},
        sum(${orderLines.unitPrice} * ${orderLines.quantity})::bigint,
        count(distinct ${orders.id})::int,
        sum(${orderLines.quantity})::bigint,
        (array_agg(${orderLines.title} order by ${orders.placedAt} desc, ${orderLines.id} desc))[1],
        (array_agg(${orderLines.variantTitle} order by ${orders.placedAt} desc, ${orderLines.id} desc))[1],
        max(${orders.placedAt})
      from ${orderLines}
      join ${orders} on ${orders.id} = ${orderLines.orderId}
      where ${orders.placedAt} >= ${days.start} and ${orders.placedAt} < ${days.end}
        and ${orders.status} <> 'cancelled'
      group by 1, 2, 3, 4`,
    touches,
  }),
  defineSummary({
    id: 'options',
    table: salesOptionDays,
    rows: (days) => sql`
      select ${orders.storeId},
        (${orders.placedAt} at time zone ${days.zone})::date,
        ${optionKey(sql`c.choice`)},
        sum(${orderLines.unitPrice} * ${orderLines.quantity})::bigint,
        count(distinct ${orders.id})::int,
        sum(${orderLines.quantity})::bigint,
        (array_agg(c.choice -> 'option' order by ${orders.placedAt} desc, ${orderLines.id} desc))[1],
        (array_agg(c.choice -> 'value' order by ${orders.placedAt} desc, ${orderLines.id} desc))[1],
        max(${orders.placedAt})
      from ${orderLines}
      cross join lateral jsonb_array_elements(${orderLines.choices}) as c(choice)
      join ${orders} on ${orders.id} = ${orderLines.orderId}
      where ${orders.placedAt} >= ${days.start} and ${orders.placedAt} < ${days.end}
        and ${orders.status} <> 'cancelled'
      group by 1, 2, 3`,
    touches,
  }),
];
