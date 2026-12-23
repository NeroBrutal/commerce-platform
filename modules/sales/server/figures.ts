import { defineBreakdown, defineFigure, defineFilter, type StoreTx, type Window } from '@commerce/core';
import { count, eq } from 'drizzle-orm';
import { countryName } from '../../customers/public.js';
import { ALL, biggest, FILTERS, productNames, salesBy, variantNames, VIEW } from './sales.js';
import { orders, PAYMENT_METHODS } from './tables.js';

export { COUNTRY, CITY, FILTERS, lineSales, PAYMENT, PRODUCT, productsIn, sold, VIEW } from './sales.js';

const totals = async (tx: StoreTx, window: Window) => (await salesBy(tx, window, ALL))[0]!;

const totalsByPoint = (tx: StoreTx, window: Window) => salesBy(tx, window, { kind: 'point', step: window.step });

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
    points: async (tx, window) => new Map((await totalsByPoint(tx, window)).map((row) => [row.key, row.sales])),
  }),
  defineFigure({
    id: 'orders',
    label: { en: 'Orders', ar: 'الطلبات' },
    about: { en: 'Orders placed, cancelled ones left out', ar: 'الطلبات المنشأة، من غير الملغاة' },
    measure: 'number',
    permission: VIEW,
    filters: FILTERS,
    value: async (tx, window) => (await totals(tx, window)).orders,
    points: async (tx, window) => new Map((await totalsByPoint(tx, window)).map((row) => [row.key, row.orders])),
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
      new Map((await totalsByPoint(tx, window)).map((row) => [row.key, Math.round(row.sales / row.orders)])),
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
      const rows = biggest(await salesBy(tx, window, { kind: 'product' }), limit);
      // The name it had on its latest order: a product renamed since shows its new name.
      const names = await productNames(
        tx,
        window,
        rows.map((row) => row.key),
      );
      return rows.map((row) => ({ key: row.key, name: names.get(row.key) ?? {}, value: row.sales }));
    },
    // Every product's sales together: the order lines, not whole orders.
    total: async (tx, window) =>
      (await salesBy(tx, window, { kind: 'product' })).reduce((total, row) => total + row.sales, 0),
  }),
  defineBreakdown({
    id: 'variants',
    label: { en: 'Best-selling variants', ar: 'الأنواع الأكثر مبيعًا' },
    about: {
      en: 'Sales of each variant, such as a colour and size of a product: price times quantity on every order line, cancelled orders left out',
      ar: 'مبيعات كل نوع، مثل لون ومقاس منتج: السعر مضروبًا في الكمية في كل بند، من غير الطلبات الملغاة',
    },
    measure: 'money',
    permission: VIEW,
    filters: FILTERS,
    parts: async (tx, window, limit) => {
      const rows = biggest(await salesBy(tx, window, { kind: 'variant' }), limit);
      const names = await variantNames(
        tx,
        window,
        rows.map((row) => row.key),
      );
      return rows.map((row) => ({ key: row.key, name: names.get(row.key) ?? {}, value: row.sales }));
    },
    total: async (tx, window) =>
      (await salesBy(tx, window, { kind: 'variant' })).reduce((total, row) => total + row.sales, 0),
  }),
  defineBreakdown({
    id: 'countries',
    label: { en: 'Sales by country', ar: 'المبيعات حسب البلد' },
    about: { en: "Sales by the customer's country", ar: 'المبيعات حسب بلد العميل' },
    measure: 'money',
    permission: VIEW,
    filters: FILTERS,
    parts: async (tx, window, limit) =>
      biggest(await salesBy(tx, window, { kind: 'country' }), limit).map((row) => ({
        key: row.key,
        name: countryName(row.key),
        value: row.sales,
      })),
    total: async (tx, window) => (await totals(tx, window)).sales,
  }),
];
