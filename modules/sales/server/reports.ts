import {
  chosen,
  defineReport,
  invalid,
  timeKeyOf,
  type ReportGroup,
  type ReportRow,
  type StoreTx,
  type Window,
} from '@commerce/core';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { cityKey, cityNames, countryName, customers, NO_CITY } from '../../customers/public.js';
import { PAYMENT_NAMES } from './figures.js';
import {
  ALL,
  FILTERS,
  optionKey,
  optionNames,
  PRODUCT,
  productNames,
  productsIn,
  salesBy,
  sold,
  variantNames,
  VIEW,
  type By,
  type Sum,
} from './sales.js';
import { orderLines, orders, type OrderStatus } from './tables.js';

const STATUS_NAMES: Record<OrderStatus, { en: string; ar: string }> = {
  new: { en: 'New', ar: 'جديد' },
  confirmed: { en: 'Confirmed', ar: 'مؤكد' },
  shipped: { en: 'Shipped', ar: 'تم الشحن' },
  delivered: { en: 'Delivered', ar: 'تم التسليم' },
  cancelled: { en: 'Cancelled', ar: 'ملغى' },
};

const GROUPS: ReportGroup[] = [
  { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' },
  { id: 'week', label: { en: 'Week', ar: 'الأسبوع' }, time: 'week' },
  { id: 'month', label: { en: 'Month', ar: 'الشهر' }, time: 'month' },
  { id: 'product', label: { en: 'Product', ar: 'المنتج' }, breakdown: 'sales.products' },
  { id: 'variant', label: { en: 'Variant', ar: 'النوع' }, breakdown: 'sales.variants' },
  { id: 'option', label: { en: 'Option', ar: 'الخيار' } },
  { id: 'country', label: { en: 'Country', ar: 'البلد' }, breakdown: 'sales.countries' },
  { id: 'city', label: { en: 'City', ar: 'المدينة' } },
  { id: 'payment', label: { en: 'Payment', ar: 'طريقة الدفع' } },
  { id: 'status', label: { en: 'Status', ar: 'الحالة' } },
  { id: 'customer', label: { en: 'Customer', ar: 'العميل' } },
];

/** With products grouped or chosen, sales are what the products sold for, from the order lines, not whole orders. */
const byLines = (window: Window, group?: ReportGroup) =>
  ['product', 'variant', 'option'].includes(group?.id ?? '') || !!productsIn(window);

/** What a group adds sales up by. */
const byOf = (group: ReportGroup): By =>
  group.time ? { kind: 'time', unit: group.time } : { kind: group.id as Exclude<By['kind'], 'all' | 'point' | 'time'> };

const valuesOf = (row: Sum | undefined) => {
  const sales = row?.sales ?? 0;
  const placed = row?.orders ?? 0;
  return {
    sales,
    orders: placed,
    average: placed === 0 ? null : Math.round(sales / placed),
    items: row?.items ?? 0,
  };
};

/** A row's name, where its key alone does not say it. */
function nameOf(group: ReportGroup, row: Sum, names: Map<string, string | ReportRow['name']>): ReportRow['name'] {
  switch (group.id) {
    case 'product':
    case 'variant':
    case 'option':
      return names.get(row.key) as ReportRow['name'];
    case 'customer':
      return row.name ? { en: row.name, ar: row.name } : undefined;
    case 'country':
      return countryName(row.key);
    case 'city': {
      const city = names.get(row.key) as string | undefined;
      return city ? { en: city, ar: city } : NO_CITY;
    }
    case 'payment':
      return PAYMENT_NAMES[row.key as keyof typeof PAYMENT_NAMES];
    case 'status':
      return STATUS_NAMES[row.key as OrderStatus];
    default:
      return undefined;
  }
}

/** The orders behind one row. */
function inRow(tx: StoreTx, window: Window, row: { group: ReportGroup; key: string }): SQL | undefined {
  const { group, key } = row;
  if (group.time) return sql`${timeKeyOf(orders.placedAt, window.zone, group.time)} = ${key}`;
  switch (group.id) {
    case 'product':
      return inArray(
        orders.id,
        tx
          .select({ id: orderLines.orderId })
          .from(orderLines)
          .where(sql`${orderLines.productId}::text = ${key}`),
      );
    case 'variant':
      return inArray(
        orders.id,
        tx
          .select({ id: orderLines.orderId })
          .from(orderLines)
          .where(sql`${orderLines.variantId}::text = ${key}`),
      );
    case 'option':
      return sql`${orders.id} in (select l.order_id from order_lines l
        cross join lateral jsonb_array_elements(l.choices) as c(choice) where ${optionKey(sql`c.choice`)} = ${key})`;
    case 'country':
      return inArray(
        orders.customerId,
        tx.select({ id: customers.id }).from(customers).where(eq(customers.country, key)),
      );
    case 'city':
      return inArray(orders.customerId, tx.select({ id: customers.id }).from(customers).where(eq(cityKey, key)));
    case 'payment':
      return sql`${orders.paymentMethod} = ${key}`;
    case 'status':
      return sql`${orders.status} = ${key}`;
    default:
      return sql`${orders.customerId}::text = ${key}`;
  }
}

/** What an order adds to the report: its total, or with products grouped or chosen, only those products' lines. */
function counted(window: Window, row?: { group: ReportGroup; key: string }): SQL<string> {
  if (!byLines(window, row?.group)) return sql<string>`${orders.total}::text`;
  const picked = chosen(window, PRODUCT);
  const ids =
    row?.group.id === 'product' ? (picked && !picked.includes(row.key) ? [] : [row.key]) : [...(picked ?? [])];
  const list =
    ids.length > 0
      ? sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )
      : sql`null`;
  // The lines this row adds up: of its products, its variant, or with its option value.
  const lines = and(
    row?.group.id === 'product' || picked ? sql`l.product_id::text in (${list})` : undefined,
    row?.group.id === 'variant' ? sql`l.variant_id::text = ${row.key}` : undefined,
    row?.group.id === 'option'
      ? sql`exists (select 1 from jsonb_array_elements(l.choices) as c(choice) where ${optionKey(sql`c.choice`)} = ${row.key})`
      : undefined,
  );
  return sql<string>`(select coalesce(sum(l.unit_price * l.quantity), 0)::text from order_lines l
    where l.order_id = ${orders.id} and ${lines ?? sql`true`})`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const reports = [
  defineReport({
    id: 'sales',
    label: { en: 'Sales', ar: 'المبيعات' },
    about: {
      en: 'Sales, orders and items sold, grouped by date, product, variant, option, country, city, payment, status or customer. Cancelled orders are left out. By option, a line counts once for each of its values, such as Colour: Navy and Size: Large, so those rows overlap',
      ar: 'المبيعات والطلبات والقطع المبيعة، مجمعة حسب التاريخ أو المنتج أو النوع أو الخيار أو البلد أو المدينة أو طريقة الدفع أو الحالة أو العميل، من غير الطلبات الملغاة. عند التجميع حسب الخيار يُحتسب البند مرة لكل قيمة من قيمه، مثل اللون: كحلي والمقاس: كبير، فتتداخل تلك الصفوف',
    },
    permission: VIEW,
    filters: FILTERS,
    groups: GROUPS,
    measures: [
      { id: 'sales', label: { en: 'Sales', ar: 'المبيعات' }, measure: 'money', figure: 'sales.sales' },
      { id: 'orders', label: { en: 'Orders', ar: 'الطلبات' }, measure: 'number', figure: 'sales.orders' },
      {
        id: 'average',
        label: { en: 'Average order', ar: 'متوسط الطلب' },
        measure: 'money',
        missing: 'none',
        figure: 'sales.average',
      },
      { id: 'items', label: { en: 'Items sold', ar: 'القطع المبيعة' }, measure: 'number' },
    ],
    rows: async (tx, window, group) => {
      const rows = await salesBy(tx, window, byOf(group));
      const keys = rows.map((row) => row.key);
      // Cities as most of their customers wrote them, products as named on their latest order.
      const names: Map<string, string | ReportRow['name']> =
        group.id === 'city'
          ? await cityNames(tx, keys)
          : group.id === 'product'
            ? await productNames(tx, window, keys)
            : group.id === 'variant'
              ? await variantNames(tx, window, keys)
              : group.id === 'option'
                ? await optionNames(tx, window, keys)
                : new Map();
      return rows.map((row) => {
        const name = nameOf(group, row, names);
        return { key: row.key, ...(name ? { name } : {}), values: valuesOf(row) };
      });
    },
    total: async (tx, window) => valuesOf((await salesBy(tx, window, ALL))[0]),
    records: {
      label: { en: 'Orders', ar: 'الطلبات' },
      columns: [
        { id: 'order', label: { en: 'Order', ar: 'الطلب' }, kind: 'text' },
        { id: 'placed', label: { en: 'Placed', ar: 'التاريخ' }, kind: 'date' },
        { id: 'customer', label: { en: 'Customer', ar: 'العميل' }, kind: 'text' },
        { id: 'country', label: { en: 'Country', ar: 'البلد' }, kind: 'text' },
        { id: 'city', label: { en: 'City', ar: 'المدينة' }, kind: 'text' },
        { id: 'payment', label: { en: 'Payment', ar: 'طريقة الدفع' }, kind: 'text' },
        { id: 'status', label: { en: 'Status', ar: 'الحالة' }, kind: 'text' },
        { id: 'total', label: { en: 'Order total', ar: 'إجمالي الطلب' }, kind: 'money' },
        { id: 'counted', label: { en: 'Counted here', ar: 'المحتسب هنا' }, kind: 'money' },
      ],
      list: async (tx, window, row, page) => {
        let after: SQL | undefined;
        if (page.after) {
          const [at, id] = page.after.split('|');
          if (!at || !id || !UUID.test(id) || Number.isNaN(Date.parse(at))) throw invalid({ after: 'This is no page' });
          after = sql`(${orders.placedAt}, ${orders.id}) < (${at}::timestamptz, ${id}::uuid)`;
        }
        const rows = await tx
          .select({
            id: orders.id,
            number: orders.number,
            placedAt: orders.placedAt,
            customer: customers.name,
            country: customers.country,
            city: customers.city,
            payment: orders.paymentMethod,
            status: orders.status,
            total: orders.total,
            counted: counted(window, row),
          })
          .from(orders)
          .innerJoin(customers, eq(customers.id, orders.customerId))
          .where(and(sold(tx, window), row ? inRow(tx, window, row) : undefined, after))
          .orderBy(desc(orders.placedAt), desc(orders.id))
          .limit(page.limit + 1);
        const items = rows.slice(0, page.limit);
        const last = items.at(-1);
        return {
          items: items.map((order) => ({
            id: order.id,
            link: `/orders/${order.id}`,
            values: {
              order: `#${order.number}`,
              placed: order.placedAt.toISOString(),
              customer: order.customer,
              country: countryName(order.country),
              city: order.city?.trim() || null,
              payment: PAYMENT_NAMES[order.payment],
              status: STATUS_NAMES[order.status],
              total: order.total,
              counted: Number(order.counted),
            },
          })),
          next: rows.length > page.limit && last ? `${last.placedAt.toISOString()}|${last.id}` : null,
        };
      },
    },
  }),
];
