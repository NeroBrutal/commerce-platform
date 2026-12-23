import { byPoint, defineBreakdown, defineFigure, pointOf, type StoreTx, type Window } from '@commerce/core';
import { and, count, eq, gte, lt, ne, sql, sum } from 'drizzle-orm';
import { customers } from '../../customers/public.js';
import { orderLines, orders } from './tables.js';

const VIEW = 'orders.view';

/** Orders that count as sales: placed in the window, and not cancelled. */
const sold = (window: Window) =>
  and(gte(orders.placedAt, window.from), lt(orders.placedAt, window.to), ne(orders.status, 'cancelled'));

const totals = async (tx: StoreTx, window: Window) => {
  const [row] = await tx
    .select({ orders: count(), sales: sum(orders.total) })
    .from(orders)
    .where(sold(window));
  return { orders: row!.orders, sales: Number(row!.sales ?? 0) };
};

const totalsByPoint = (tx: StoreTx, window: Window) =>
  tx
    .select({ point: pointOf(orders.placedAt, window), orders: count(), sales: sum(orders.total) })
    .from(orders)
    .where(sold(window))
    // By position: the same expression written twice would be two different questions to the database.
    .groupBy(sql`1`);

export const figures = [
  defineFigure({
    id: 'sales',
    label: { en: 'Sales', ar: 'المبيعات' },
    about: {
      en: 'The total of every order placed, cancelled ones left out',
      ar: 'مجموع كل الطلبات المنشأة، من غير الملغاة',
    },
    measure: 'money',
    permission: VIEW,
    value: async (tx, window) => (await totals(tx, window)).sales,
    points: async (tx, window) =>
      byPoint((await totalsByPoint(tx, window)).map((row) => ({ point: row.point, value: row.sales }))),
  }),
  defineFigure({
    id: 'orders',
    label: { en: 'Orders', ar: 'الطلبات' },
    about: { en: 'Orders placed, cancelled ones left out', ar: 'الطلبات المنشأة، من غير الملغاة' },
    measure: 'number',
    permission: VIEW,
    value: async (tx, window) => (await totals(tx, window)).orders,
    points: async (tx, window) =>
      byPoint((await totalsByPoint(tx, window)).map((row) => ({ point: row.point, value: row.orders }))),
  }),
  defineFigure({
    id: 'average',
    label: { en: 'Average order', ar: 'متوسط الطلب' },
    about: { en: 'Sales divided by orders', ar: 'المبيعات مقسومة على عدد الطلبات' },
    measure: 'money',
    goodWhen: 'up',
    permission: VIEW,
    missing: 'none',
    value: async (tx, window) => {
      const { orders: placed, sales } = await totals(tx, window);
      return placed === 0 ? null : Math.round(sales / placed);
    },
    points: async (tx, window) =>
      new Map(
        (await totalsByPoint(tx, window)).map((row) => [row.point, Math.round(Number(row.sales ?? 0) / row.orders)]),
      ),
  }),
  defineFigure({
    id: 'waiting',
    label: { en: 'Waiting to be confirmed', ar: 'بانتظار التأكيد' },
    about: { en: 'Orders still new right now, whenever they were placed', ar: 'الطلبات التي ما زالت جديدة الآن' },
    measure: 'number',
    goodWhen: 'down',
    kind: 'now',
    permission: VIEW,
    value: async (tx) => {
      const [row] = await tx.select({ orders: count() }).from(orders).where(eq(orders.status, 'new'));
      return row!.orders;
    },
  }),
];

const countryNames = {
  en: new Intl.DisplayNames(['en-GB'], { type: 'region' }),
  ar: new Intl.DisplayNames(['ar'], { type: 'region' }),
};

export const breakdowns = [
  defineBreakdown({
    id: 'products',
    label: { en: 'Best-selling products', ar: 'المنتجات الأكثر مبيعًا' },
    about: {
      en: 'Sales of each product: price times quantity on every order line, cancelled orders left out',
      ar: 'مبيعات كل منتج: السعر مضروبًا في الكمية في كل بند، من غير الطلبات الملغاة',
    },
    measure: 'money',
    permission: VIEW,
    parts: async (tx, window, limit) => {
      const value = sql<string>`sum(${orderLines.unitPrice} * ${orderLines.quantity})`;
      const rows = await tx
        .select({
          key: orderLines.productId,
          // The name it had on its latest order: a product renamed since shows its new name.
          name: sql<Record<string, string>>`(array_agg(${orderLines.title} ORDER BY ${orders.placedAt} DESC))[1]`,
          value,
        })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .where(sold(window))
        .groupBy(orderLines.productId)
        .orderBy(sql`3 DESC`, orderLines.productId)
        .limit(limit);
      return rows.map((row) => ({ key: row.key, name: row.name, value: Number(row.value) }));
    },
    total: async (tx, window) => {
      const [row] = await tx
        .select({ value: sql<string>`sum(${orderLines.unitPrice} * ${orderLines.quantity})` })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .where(sold(window));
      return Number(row?.value ?? 0);
    },
  }),
  defineBreakdown({
    id: 'countries',
    label: { en: 'Sales by country', ar: 'المبيعات حسب البلد' },
    about: { en: "Sales by the customer's country", ar: 'المبيعات حسب بلد العميل' },
    measure: 'money',
    permission: VIEW,
    parts: async (tx, window, limit) => {
      const rows = await tx
        .select({ key: customers.country, value: sum(orders.total) })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(sold(window))
        .groupBy(customers.country)
        .orderBy(sql`2 DESC`, customers.country)
        .limit(limit);
      return rows.map((row) => ({
        key: row.key,
        name: { en: countryNames.en.of(row.key) ?? row.key, ar: countryNames.ar.of(row.key) ?? row.key },
        value: Number(row.value ?? 0),
      }));
    },
    total: async (tx, window) => (await totals(tx, window)).sales,
  }),
];
