import {
  chosen,
  pointOf,
  summarised,
  timeKeyOf,
  type Days,
  type Step,
  type StoreTx,
  type TimeUnit,
  type Translated,
  type Window,
} from '@commerce/core';
import { and, count, desc, eq, gte, inArray, lt, ne, sql, sum, type SQL } from 'drizzle-orm';
import { cityKey, customers, whereCustomer } from '../../customers/public.js';
import {
  orderLines,
  orders,
  PAYMENT_METHODS,
  salesDays,
  salesOptionDays,
  salesProductDays,
  salesProductDetailDays,
  salesVariantDays,
} from './tables.js';

export const VIEW = 'orders.view';
export const COUNTRY = 'customers.country';
export const CITY = 'customers.city';
export const PAYMENT = 'sales.payment';
export const PRODUCT = 'catalog.product';
/** What sales figures can be narrowed by. */
export const FILTERS = [COUNTRY, CITY, PAYMENT, PRODUCT];

/**
 * The summaries the figures read (summaries.ts): whole orders, by product alone, and by product with the customer's
 * country and city, the payment and the status.
 */
export const ORDER_SUMMARY = 'sales.orders';
export const PRODUCT_SUMMARY = 'sales.products';
export const PRODUCT_DETAIL_SUMMARY = 'sales.product-details';
/** By variant, and by option value across products (docs/variants.md). */
export const VARIANT_SUMMARY = 'sales.variants';
export const OPTION_SUMMARY = 'sales.options';

/** One part of a name, English else Arabic, trimmed and in small letters. */
const keyPart = (name: SQL) => sql`lower(btrim(coalesce(nullif(${name} ->> 'en', ''), ${name} ->> 'ar', '')))`;
/**
 * The key of an option value across products, from one of an order line's choices: "colour" and "navy", joined by a
 * character no one types. Two products' Colour: Navy are one row; Navy and navy too.
 */
export const optionKey = (choice: SQL) =>
  sql<string>`${keyPart(sql`${choice} -> 'option'`)} || chr(31) || ${keyPart(sql`${choice} -> 'value'`)}`;

/** The products chosen, as text, so a value that is no product id simply matches nothing. */
export const productsIn = (window: Window) => {
  const chosenProducts = chosen(window, PRODUCT);
  return chosenProducts ? inArray(sql`${orderLines.productId}::text`, [...chosenProducts]) : undefined;
};

/**
 * Orders that count as sales: placed in the window, not cancelled, and as the filters say: the customer's country and
 * city, the way they paid, and, for products, orders with one of them in.
 */
export const sold = (tx: StoreTx, window: Window) => {
  const customer = whereCustomer(window);
  const payments = chosen(window, PAYMENT);
  const withProducts = productsIn(window);
  return and(
    gte(orders.placedAt, window.from),
    lt(orders.placedAt, window.to),
    ne(orders.status, 'cancelled'),
    customer ? inArray(orders.customerId, tx.select({ id: customers.id }).from(customers).where(customer)) : undefined,
    payments ? inArray(orders.paymentMethod, [...payments] as (typeof PAYMENT_METHODS)[number][]) : undefined,
    withProducts
      ? inArray(orders.id, tx.select({ id: orderLines.orderId }).from(orderLines).where(withProducts))
      : undefined,
  );
};

/** With products chosen, sales are what those products sold for, not the whole orders they are on. */
export const lineSales = sql<string>`sum(${orderLines.unitPrice} * ${orderLines.quantity})`;

/** What sales are added up by: nothing, a figure's points, a report's dates, or one of the things a row can be. */
export type By =
  | { kind: 'all' }
  | { kind: 'point'; step: Step }
  | { kind: 'time'; unit: TimeUnit }
  | { kind: 'product' | 'variant' | 'option' | 'country' | 'city' | 'payment' | 'status' | 'customer' };

export const ALL: By = { kind: 'all' };

/** Sales, orders and items of one row. A customer's row has their name. */
export interface Sum {
  key: string;
  sales: number;
  orders: number;
  items: number;
  name?: string | null;
}

/** Rows of what was sold: each adds up order lines. */
const LINE_ROWS: By['kind'][] = ['product', 'variant', 'option'];

/** With products grouped or chosen, sales are what the products sold for, from the order lines, not whole orders. */
const byLines = (window: Window, by: By) => LINE_ROWS.includes(by.kind) || !!productsIn(window);

/** Filters that only the detailed summaries keep: the customer's country and city, and the payment. */
const detailFilters = (window: Window) => [COUNTRY, CITY, PAYMENT].some((filter) => chosen(window, filter));

/** Rows that need what only the detailed summaries keep: the customer's country and city, the payment, the status. */
const detailed = (window: Window, by: By) =>
  ['country', 'city', 'payment', 'status'].includes(by.kind) || detailFilters(window);

/**
 * Sales, orders and items, by what is asked, or one row for the whole. The days the summaries hold are read from them
 * and the rest from the orders, with the same result. Two things only the orders can say: each customer's sales, and,
 * with several products chosen, how many orders had any of them.
 */
export async function salesBy(tx: StoreTx, window: Window, by: By): Promise<Sum[]> {
  const lines = byLines(window, by);
  const products = chosen(window, PRODUCT)?.length ?? 0;
  if (by.kind === 'customer' || (lines && !LINE_ROWS.includes(by.kind) && products > 1)) {
    return fromOrders(tx, window, by, lines);
  }
  if (by.kind === 'variant' || by.kind === 'option') {
    // Their summaries keep no country, city or payment, and options no product: those views read the orders.
    if (detailFilters(window) || (by.kind === 'option' && products > 0)) return fromOrders(tx, window, by, true);
    const { days, rest } = await summarised(tx, by.kind === 'variant' ? VARIANT_SUMMARY : OPTION_SUMMARY, window);
    const parts: Sum[][] = [];
    if (days) parts.push(await fromChoiceSummary(tx, days, window, by.kind));
    for (const part of rest) parts.push(await fromOrders(tx, part, by, true));
    return merged(parts, by);
  }
  const table = !lines ? salesDays : detailed(window, by) ? salesProductDetailDays : salesProductDays;
  const summary = !lines ? ORDER_SUMMARY : table === salesProductDays ? PRODUCT_SUMMARY : PRODUCT_DETAIL_SUMMARY;
  const { days, rest } = await summarised(tx, summary, window);
  const parts: Sum[][] = [];
  if (days) parts.push(await fromSummary(tx, table, days, window, by));
  for (const part of rest) parts.push(await fromOrders(tx, part, by, lines));
  return merged(parts, by);
}

/** The parts added up, row by row. */
function merged(parts: Sum[][], by: By): Sum[] {
  if (parts.length === 1) return parts[0]!;
  const rows = new Map<string, Sum>();
  for (const row of parts.flat()) {
    const kept = rows.get(row.key);
    if (!kept) {
      rows.set(row.key, { ...row });
      continue;
    }
    kept.sales += row.sales;
    kept.orders += row.orders;
    kept.items += row.items;
    kept.name ??= row.name;
  }
  if (by.kind === 'all' && rows.size === 0) return [{ key: '', sales: 0, orders: 0, items: 0 }];
  return [...rows.values()];
}

const asSum = (row: { key: string; sales: unknown; orders: unknown; items: unknown; name?: unknown }): Sum => ({
  key: row.key,
  sales: Number(row.sales ?? 0),
  orders: Number(row.orders ?? 0),
  items: Number(row.items ?? 0),
  ...(row.name !== undefined ? { name: (row.name as string | null) ?? null } : {}),
});

/** A date of a summary, as the same key the orders' moments give. */
const dayKey = (day: SQL | typeof salesProductDetailDays.day, unit: TimeUnit) =>
  sql<string>`to_char(date_trunc(${unit}, ${day}::timestamp), ${unit === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD'})`;

type SummaryTable = typeof salesDays | typeof salesProductDays | typeof salesProductDetailDays;

async function fromSummary(tx: StoreTx, table: SummaryTable, days: Days, window: Window, by: By): Promise<Sum[]> {
  // Typed as the detailed table, which has every column: the others are asked only for what they keep (salesBy).
  const t = table as unknown as typeof salesProductDetailDays;
  const countries = chosen(window, COUNTRY);
  const cities = chosen(window, CITY);
  const payments = chosen(window, PAYMENT);
  const products = chosen(window, PRODUCT);
  const key: SQL<string> =
    by.kind === 'point'
      ? dayKey(t.day, by.step)
      : by.kind === 'time'
        ? dayKey(t.day, by.unit)
        : by.kind === 'product'
          ? sql<string>`${t.productId}::text`
          : by.kind === 'country'
            ? sql<string>`${t.country}`
            : by.kind === 'city'
              ? sql<string>`${t.city}`
              : by.kind === 'payment'
                ? sql<string>`${t.paymentMethod}`
                : by.kind === 'status'
                  ? sql<string>`${t.status}`
                  : sql<string>`''`;
  const where = and(
    gte(t.day, days.from),
    lt(t.day, days.to),
    countries ? inArray(t.country, [...countries]) : undefined,
    cities
      ? inArray(
          t.city,
          cities.map((city) => city.trim().toLowerCase()),
        )
      : undefined,
    payments ? inArray(t.paymentMethod, [...payments] as (typeof PAYMENT_METHODS)[number][]) : undefined,
    products && table !== salesDays ? inArray(sql`${t.productId}::text`, [...products]) : undefined,
  );
  const query = tx
    .select({ key, sales: sum(t.sales), orders: sum(t.orders), items: sum(t.items) })
    .from(t)
    .where(where)
    .$dynamic();
  return (await (by.kind === 'all' ? query : query.groupBy(sql`1`))).map(asSum);
}

/** Sales by variant or option value from their summaries, for the whole days they hold. */
async function fromChoiceSummary(tx: StoreTx, days: Days, window: Window, kind: 'variant' | 'option') {
  if (kind === 'option') {
    const t = salesOptionDays;
    return (
      await tx
        .select({ key: t.key, sales: sum(t.sales), orders: sum(t.orders), items: sum(t.items) })
        .from(t)
        .where(and(gte(t.day, days.from), lt(t.day, days.to)))
        .groupBy(t.key)
    ).map(asSum);
  }
  const t = salesVariantDays;
  const products = chosen(window, PRODUCT);
  return (
    await tx
      .select({
        key: sql<string>`${t.variantId}::text`,
        sales: sum(t.sales),
        orders: sum(t.orders),
        items: sum(t.items),
      })
      .from(t)
      .where(
        and(
          gte(t.day, days.from),
          lt(t.day, days.to),
          products ? inArray(sql`${t.productId}::text`, [...products]) : undefined,
        ),
      )
      .groupBy(sql`1`)
  ).map(asSum);
}

/** The latest of each key's names, from parts read one after another. */
function latest<T>() {
  const names = new Map<string, { name: T; at: Date }>();
  return {
    keep: (key: string, name: T, at: Date) => {
      const known = names.get(key);
      if (!known || at > known.at) names.set(key, { name, at });
    },
    names: () => new Map([...names].map(([key, { name }]) => [key, name])),
  };
}

/** Two names in one, in each language either has: "Linen cushion – Navy / 50 × 50 cm", "Colour: Navy". */
function joined(first: Translated, second: Translated | null, between: string): Translated {
  const languages = new Set([...Object.keys(first), ...Object.keys(second ?? {})].filter(Boolean));
  const any = (text: Translated) => Object.values(text).find(Boolean) ?? '';
  return Object.fromEntries(
    [...languages].map((language) => {
      const a = first[language as keyof Translated] || any(first);
      const b = second ? second[language as keyof Translated] || any(second) : '';
      return [language, b ? `${a}${between}${b}` : a];
    }),
  ) as Translated;
}

/** Each variant's name, its product's with its own, as on its latest order of the window, whatever the filters. */
export async function variantNames(tx: StoreTx, window: Window, keys: string[]): Promise<Map<string, Translated>> {
  if (keys.length === 0) return new Map();
  const found = latest<{ title: Translated; variantTitle: Translated | null }>();
  const { days, rest } = await summarised(tx, VARIANT_SUMMARY, { ...window, filters: {} });
  if (days) {
    const t = salesVariantDays;
    const list = sql.join(
      keys.map((key) => sql`${key}`),
      sql`, `,
    );
    const { rows } = await tx.execute<{
      key: string;
      title: Translated;
      variant_title: Translated | null;
      at: string;
    }>(sql`
      select k.key, latest.title, latest.variant_title, latest.last_at as at
      from unnest(array[${list}]::uuid[]) as k(key)
      cross join lateral (
        select ${t.title} as title, ${t.variantTitle} as variant_title, ${t.lastAt} as last_at from ${t}
        where ${t.storeId} = ${tx.storeId} and ${t.variantId} = k.key and ${t.day} >= ${days.from} and ${t.day} < ${days.to}
        order by ${t.day} desc, ${t.lastAt} desc
        limit 1
      ) latest`);
    for (const row of rows) {
      found.keep(String(row.key), { title: row.title, variantTitle: row.variant_title }, new Date(row.at));
    }
  }
  for (const part of rest) {
    const rows = await tx
      .selectDistinctOn([orderLines.variantId], {
        key: sql<string>`${orderLines.variantId}::text`,
        title: orderLines.title,
        variantTitle: orderLines.variantTitle,
        at: orders.placedAt,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(
        and(
          gte(orders.placedAt, part.from),
          lt(orders.placedAt, part.to),
          ne(orders.status, 'cancelled'),
          inArray(sql`${orderLines.variantId}::text`, keys),
        ),
      )
      .orderBy(orderLines.variantId, desc(orders.placedAt), desc(orderLines.id));
    for (const row of rows) found.keep(row.key, { title: row.title, variantTitle: row.variantTitle }, row.at);
  }
  return new Map([...found.names()].map(([key, name]) => [key, joined(name.title, name.variantTitle, ' – ')]));
}

/** Each option value's name, "Colour: Navy", as on its latest order of the window, whatever the filters. */
export async function optionNames(tx: StoreTx, window: Window, keys: string[]): Promise<Map<string, Translated>> {
  if (keys.length === 0) return new Map();
  const found = latest<{ option: Translated; value: Translated }>();
  const list = sql.join(
    keys.map((key) => sql`${key}`),
    sql`, `,
  );
  const { days, rest } = await summarised(tx, OPTION_SUMMARY, { ...window, filters: {} });
  if (days) {
    const t = salesOptionDays;
    const { rows } = await tx.execute<{ key: string; option: Translated; value: Translated; at: string }>(sql`
      select k.key, latest.option, latest.value, latest.last_at as at
      from unnest(array[${list}]::text[]) as k(key)
      cross join lateral (
        select ${t.option} as option, ${t.value} as value, ${t.lastAt} as last_at from ${t}
        where ${t.storeId} = ${tx.storeId} and ${t.key} = k.key and ${t.day} >= ${days.from} and ${t.day} < ${days.to}
        order by ${t.day} desc, ${t.lastAt} desc
        limit 1
      ) latest`);
    for (const row of rows) found.keep(row.key, { option: row.option, value: row.value }, new Date(row.at));
  }
  for (const part of rest) {
    const { rows } = await tx.execute<{ key: string; option: Translated; value: Translated; at: string }>(sql`
      select distinct on (1) ${optionKey(sql`c.choice`)} as key, c.choice -> 'option' as option,
        c.choice -> 'value' as value, ${orders.placedAt} as at
      from ${orderLines}
      cross join lateral jsonb_array_elements(${orderLines.choices}) as c(choice)
      join ${orders} on ${orders.id} = ${orderLines.orderId}
      where ${orders.placedAt} >= ${part.from} and ${orders.placedAt} < ${part.to} and ${orders.status} <> 'cancelled'
        and ${optionKey(sql`c.choice`)} in (${list})
      order by 1, ${orders.placedAt} desc, ${orderLines.id} desc`);
    for (const row of rows) found.keep(row.key, { option: row.option, value: row.value }, new Date(row.at));
  }
  return new Map([...found.names()].map(([key, name]) => [key, joined(name.option, name.value, ': ')]));
}

/**
 * Each product's name on its latest order of the window, whatever the filters, so a product renamed since shows its
 * new name, and the same name on every view. Asked only for the products shown.
 */
export async function productNames(tx: StoreTx, window: Window, keys: string[]): Promise<Map<string, Translated>> {
  const names = new Map<string, { title: Translated; at: Date }>();
  if (keys.length === 0) return new Map();
  const keep = (key: string, title: Translated, at: Date) => {
    const known = names.get(key);
    if (!known || at > known.at) names.set(key, { title, at });
  };
  const all = { ...window, filters: {} };
  const { days, rest } = await summarised(tx, PRODUCT_SUMMARY, all);
  if (days) {
    const list = sql.join(
      keys.map((key) => sql`${key}`),
      sql`, `,
    );
    const { rows } = await tx.execute<{ key: string; title: Translated; at: string }>(sql`
      select k.key, latest.title, latest.last_at as at
      from unnest(array[${list}]::uuid[]) as k(key)
      cross join lateral (
        select ${salesProductDays.title} as title, ${salesProductDays.lastAt} as last_at from ${salesProductDays}
        where ${salesProductDays.storeId} = ${tx.storeId} and ${salesProductDays.productId} = k.key
          and ${salesProductDays.day} >= ${days.from} and ${salesProductDays.day} < ${days.to}
        order by ${salesProductDays.day} desc, ${salesProductDays.lastAt} desc
        limit 1
      ) latest`);
    for (const row of rows) keep(String(row.key), row.title, new Date(row.at));
  }
  for (const part of rest) {
    const rows = await tx
      .selectDistinctOn([orderLines.productId], {
        key: sql<string>`${orderLines.productId}::text`,
        title: orderLines.title,
        at: orders.placedAt,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(
        and(
          gte(orders.placedAt, part.from),
          lt(orders.placedAt, part.to),
          ne(orders.status, 'cancelled'),
          inArray(sql`${orderLines.productId}::text`, keys),
        ),
      )
      .orderBy(orderLines.productId, desc(orders.placedAt), desc(orderLines.id));
    for (const row of rows) keep(row.key, row.title, row.at);
  }
  return new Map([...names].map(([key, { title }]) => [key, title]));
}

/** What a row is, from the orders: its key, and the name where the key alone does not say it. */
function keyOf(window: Window, by: By): { key: SQL<string>; named: Record<string, SQL> } {
  switch (by.kind) {
    case 'all':
      return { key: sql<string>`''`, named: {} };
    case 'point':
      return { key: pointOf(orders.placedAt, { ...window, step: by.step }), named: {} };
    case 'time':
      return { key: timeKeyOf(orders.placedAt, window.zone, by.unit), named: {} };
    case 'product':
      return {
        key: sql<string>`${orderLines.productId}::text`,
        // Named afterwards, for the products shown: productNames.
        named: {},
      };
    case 'variant':
      // Named afterwards too: variantNames.
      return { key: sql<string>`${orderLines.variantId}::text`, named: {} };
    case 'option':
      // Read by optionsFromOrders: a line has one row for each of its values.
      return { key: sql<string>`''`, named: {} };
    case 'country':
      return { key: sql<string>`${customers.country}`, named: {} };
    case 'city':
      return { key: cityKey, named: {} };
    case 'payment':
      return { key: sql<string>`${orders.paymentMethod}`, named: {} };
    case 'status':
      return { key: sql<string>`${orders.status}`, named: {} };
    case 'customer':
      return { key: sql<string>`${orders.customerId}::text`, named: { name: sql`max(${customers.name})` } };
  }
}

/** The same sums, read from the orders themselves. */
async function fromOrders(tx: StoreTx, window: Window, by: By, lines: boolean): Promise<Sum[]> {
  if (by.kind === 'option') return optionsFromOrders(tx, window);
  const { key, named } = keyOf(window, by);
  if (lines) {
    const query = tx
      .select({
        key,
        sales: lineSales,
        orders: sql<number>`count(distinct ${orders.id})::int`,
        items: sum(orderLines.quantity),
        ...named,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .leftJoin(customers, eq(customers.id, orders.customerId))
      .where(and(sold(tx, window), productsIn(window)))
      .$dynamic();
    // By position: the same expression written twice would be two different questions to the database.
    return (await (by.kind === 'all' ? query : query.groupBy(sql`1`))).map(asSum);
  }
  // Only the lines of the orders counted: a day's figures never read the lines of every order there is.
  const items = tx
    .select({ orderId: orderLines.orderId, quantity: sql<string>`sum(${orderLines.quantity})`.as('quantity') })
    .from(orderLines)
    .where(inArray(orderLines.orderId, tx.select({ id: orders.id }).from(orders).where(sold(tx, window))))
    .groupBy(orderLines.orderId)
    .as('items');
  const query = tx
    .select({ key, sales: sum(orders.total), orders: count(), items: sum(items.quantity), ...named })
    .from(orders)
    .leftJoin(items, eq(items.orderId, orders.id))
    .leftJoin(customers, eq(customers.id, orders.customerId))
    .where(sold(tx, window))
    .$dynamic();
  return (await (by.kind === 'all' ? query : query.groupBy(sql`1`))).map(asSum);
}

/** The biggest rows first, then by key, at most `limit`. */
export const biggest = (rows: Sum[], limit: number) =>
  [...rows].sort((a, b) => b.sales - a.sales || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).slice(0, limit);

/** Sales by option value from the order lines: each line once for each of its values. */
async function optionsFromOrders(tx: StoreTx, window: Window): Promise<Sum[]> {
  const { rows } = await tx.execute<{ key: string; sales: string; orders: number; items: string }>(sql`
    select ${optionKey(sql`c.choice`)} as key,
      sum(${orderLines.unitPrice} * ${orderLines.quantity}) as sales,
      count(distinct ${orders.id})::int as orders,
      sum(${orderLines.quantity}) as items
    from ${orderLines}
    cross join lateral jsonb_array_elements(${orderLines.choices}) as c(choice)
    join ${orders} on ${orders.id} = ${orderLines.orderId}
    where ${and(sold(tx, window), productsIn(window))}
    group by 1`);
  return rows.map(asSum);
}
