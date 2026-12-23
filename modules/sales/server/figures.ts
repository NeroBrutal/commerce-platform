import {
  byPoint,
  chosen,
  defineBreakdown,
  defineFigure,
  defineFilter,
  pointOf,
  type StoreTx,
  type Window,
} from '@commerce/core';
import { and, count, eq, gte, inArray, lt, ne, sql, sum } from 'drizzle-orm';
import { countryName, customers } from '../../customers/public.js';
import { orderLines, orders, PAYMENT_METHODS } from './tables.js';

export const VIEW = 'orders.view';
export const COUNTRY = 'customers.country';
export const PAYMENT = 'sales.payment';
export const PRODUCT = 'catalog.product';
/** What sales figures can be narrowed by. */
export const FILTERS = [COUNTRY, PAYMENT, PRODUCT];

/** The products chosen, as text, so a value that is no product id simply matches nothing. */
export const productsIn = (window: Window) => {
  const chosenProducts = chosen(window, PRODUCT);
  return chosenProducts ? inArray(sql`${orderLines.productId}::text`, [...chosenProducts]) : undefined;
};

/**
 * Orders that count as sales: placed in the window, not cancelled, and as the filters say: the customer's country,
 * the way they paid, and, for products, orders with one of them in.
 */
export const sold = (tx: StoreTx, window: Window) => {
  const countries = chosen(window, COUNTRY);
  const payments = chosen(window, PAYMENT);
  const withProducts = productsIn(window);
  return and(
    gte(orders.placedAt, window.from),
    lt(orders.placedAt, window.to),
    ne(orders.status, 'cancelled'),
    countries
      ? inArray(
          orders.customerId,
          tx
            .select({ id: customers.id })
            .from(customers)
            .where(inArray(customers.country, [...countries])),
        )
      : undefined,
    payments ? inArray(orders.paymentMethod, [...payments] as (typeof PAYMENT_METHODS)[number][]) : undefined,
    withProducts
      ? inArray(orders.id, tx.select({ id: orderLines.orderId }).from(orderLines).where(withProducts))
      : undefined,
  );
};

/** With products chosen, sales are what those products sold for, not the whole orders they are on. */
export const lineSales = sql<string>`sum(${orderLines.unitPrice} * ${orderLines.quantity})`;

const totals = async (tx: StoreTx, window: Window) => {
  const withProducts = productsIn(window);
  if (withProducts) {
    const [row] = await tx
      .select({ orders: sql<number>`count(distinct ${orders.id})::int`, sales: lineSales })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(and(sold(tx, window), withProducts));
    return { orders: row!.orders, sales: Number(row!.sales ?? 0) };
  }
  const [row] = await tx
    .select({ orders: count(), sales: sum(orders.total) })
    .from(orders)
    .where(sold(tx, window));
  return { orders: row!.orders, sales: Number(row!.sales ?? 0) };
};

const totalsByPoint = (tx: StoreTx, window: Window) => {
  const withProducts = productsIn(window);
  if (withProducts) {
    return tx
      .select({
        point: pointOf(orders.placedAt, window),
        orders: sql<number>`count(distinct ${orders.id})::int`,
        sales: lineSales,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(and(sold(tx, window), withProducts))
      .groupBy(sql`1`);
  }
  return (
    tx
      .select({ point: pointOf(orders.placedAt, window), orders: count(), sales: sum(orders.total) })
      .from(orders)
      .where(sold(tx, window))
      // By position: the same expression written twice would be two different questions to the database.
      .groupBy(sql`1`)
  );
};

export const PAYMENT_NAMES: Record<(typeof PAYMENT_METHODS)[number], { en: string; ar: string }> = {
  cash_on_delivery: { en: 'Cash on delivery', ar: 'الدفع عند الاستلام' },
  card: { en: 'Card', ar: 'بطاقة' },
};

export const filters = [
  defineFilter({
    id: 'payment',
    label: { en: 'Payment', ar: 'طريقة الدفع' },
    permission: VIEW,
    choices: async () => PAYMENT_METHODS.map((key) => ({ key, name: PAYMENT_NAMES[key] })),
  }),
];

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
    filters: FILTERS,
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
    filters: FILTERS,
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
    filters: FILTERS,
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
    filters: FILTERS,
    parts: async (tx, window, limit) => {
      const rows = await tx
        .select({
          key: orderLines.productId,
          // The name it had on its latest order: a product renamed since shows its new name.
          name: sql<Record<string, string>>`(array_agg(${orderLines.title} ORDER BY ${orders.placedAt} DESC))[1]`,
          value: lineSales,
        })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .where(and(sold(tx, window), productsIn(window)))
        .groupBy(orderLines.productId)
        .orderBy(sql`3 DESC`, orderLines.productId)
        .limit(limit);
      return rows.map((row) => ({ key: row.key, name: row.name, value: Number(row.value) }));
    },
    total: async (tx, window) => {
      const [row] = await tx
        .select({ value: lineSales })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .where(and(sold(tx, window), productsIn(window)));
      return Number(row?.value ?? 0);
    },
  }),
  defineBreakdown({
    id: 'countries',
    label: { en: 'Sales by country', ar: 'المبيعات حسب البلد' },
    about: { en: "Sales by the customer's country", ar: 'المبيعات حسب بلد العميل' },
    measure: 'money',
    permission: VIEW,
    filters: FILTERS,
    parts: async (tx, window, limit) => {
      const withProducts = productsIn(window);
      const rows = withProducts
        ? await tx
            .select({ key: customers.country, value: lineSales })
            .from(orderLines)
            .innerJoin(orders, eq(orders.id, orderLines.orderId))
            .innerJoin(customers, eq(customers.id, orders.customerId))
            .where(and(sold(tx, window), withProducts))
            .groupBy(customers.country)
            .orderBy(sql`2 DESC`, customers.country)
            .limit(limit)
        : await tx
            .select({ key: customers.country, value: sum(orders.total) })
            .from(orders)
            .innerJoin(customers, eq(customers.id, orders.customerId))
            .where(sold(tx, window))
            .groupBy(customers.country)
            .orderBy(sql`2 DESC`, customers.country)
            .limit(limit);
      return rows.map((row) => ({ key: row.key, name: countryName(row.key), value: Number(row.value ?? 0) }));
    },
    total: async (tx, window) => (await totals(tx, window)).sales,
  }),
];
