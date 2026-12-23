import {
  chosen,
  defineFigure,
  defineFilter,
  defineSummary,
  pointOf,
  summarised,
  timeKeyOf,
  type Days,
  type Step,
  type StoreTx,
  type TimeUnit,
  type Window,
} from '@commerce/core';
import { and, asc, count, gte, inArray, lt, sql, sum, type SQL } from 'drizzle-orm';
import { customerDays, customers } from './tables.js';

export const COUNTRY = 'customers.country';
export const CITY = 'customers.city';

/**
 * A city as it is kept for figures: its words trimmed and in small letters, so "Dubai" and "dubai " are one city.
 * Without a city it is ''.
 */
export const cityKey = sql<string>`lower(btrim(coalesce(${customers.city}, '')))`;
/** The city's name, as most of its customers wrote it. */
export const cityName = sql<string>`mode() within group (order by btrim(${customers.city}))`;
export const NO_CITY = { en: 'No city', ar: 'بلا مدينة' };

/** The customer's country and city, as the filters chose them. */
export const whereCustomer = (window: Window) => {
  const countries = chosen(window, COUNTRY);
  const cities = chosen(window, CITY);
  return and(
    countries ? inArray(customers.country, [...countries]) : undefined,
    cities
      ? inArray(
          cityKey,
          cities.map((city) => city.trim().toLowerCase()),
        )
      : undefined,
  );
};

/** Each city's name, as most of its customers wrote it: the same name whatever the figure. */
export async function cityNames(tx: StoreTx, keys: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(keys)].filter((key) => key !== '');
  if (wanted.length === 0) return new Map();
  const rows = await tx
    .select({ key: cityKey, name: cityName })
    .from(customers)
    .where(inArray(cityKey, wanted))
    .groupBy(sql`1`);
  return new Map(rows.map((row) => [row.key, row.name?.trim() || row.key]));
}

export const added = (window: Window) =>
  and(gte(customers.createdAt, window.from), lt(customers.createdAt, window.to), whereCustomer(window));

const countryNames = {
  en: new Intl.DisplayNames(['en-GB'], { type: 'region' }),
  ar: new Intl.DisplayNames(['ar'], { type: 'region' }),
};

/** A country's name in both languages, from its code. */
export const countryName = (code: string) => ({
  en: countryNames.en.of(code) ?? code,
  ar: countryNames.ar.of(code) ?? code,
});

export const filters = [
  defineFilter({
    id: 'country',
    label: { en: 'Country', ar: 'البلد' },
    permission: ['customers.view', 'orders.view'],
    // The countries the store's customers are in.
    choices: async (tx, limit) =>
      (await tx.selectDistinct({ key: customers.country }).from(customers).orderBy(asc(customers.country)).limit(limit))
        .map((row) => ({ key: row.key, name: countryName(row.key) }))
        .sort((a, b) => a.name.en.localeCompare(b.name.en)),
  }),
  defineFilter({
    id: 'city',
    label: { en: 'City', ar: 'المدينة' },
    permission: ['customers.view', 'orders.view'],
    // The cities the store's customers are in, each named as most of them wrote it.
    choices: async (tx, limit) =>
      (
        await tx
          .select({ key: cityKey, name: cityName })
          .from(customers)
          .where(sql`${cityKey} <> ''`)
          .groupBy(sql`1`)
          .orderBy(sql`1`)
          .limit(limit)
      ).map((row) => {
        const name = row.name?.trim() || row.key;
        return { key: row.key, name: { en: name, ar: name } };
      }),
  }),
];

export const SUMMARY = 'customers.new';

/** What new customers are counted by. */
export type By =
  { kind: 'all' } | { kind: 'point'; step: Step } | { kind: 'time'; unit: TimeUnit } | { kind: 'country' | 'city' };

/** New customers by day (docs/summaries.md), for the figure and the report to read for the days that are over. */
export const summaries = [
  defineSummary({
    id: 'new',
    table: customerDays,
    rows: (days) => sql`
      select ${customers.storeId}, (${customers.createdAt} at time zone ${days.zone})::date, ${customers.country},
        ${cityKey}, count(*)::int
      from ${customers}
      where ${customers.createdAt} >= ${days.start} and ${customers.createdAt} < ${days.end}
      group by 1, 2, 3, 4`,
  }),
];

const dayKey = (unit: TimeUnit) =>
  sql<string>`to_char(date_trunc(${unit}, ${customerDays.day}::timestamp), ${unit === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD'})`;

async function fromSummary(tx: StoreTx, days: Days, window: Window, by: By) {
  const countries = chosen(window, COUNTRY);
  const cities = chosen(window, CITY);
  const key: SQL<string> =
    by.kind === 'point'
      ? dayKey(by.step)
      : by.kind === 'time'
        ? dayKey(by.unit)
        : by.kind === 'country'
          ? sql<string>`${customerDays.country}`
          : by.kind === 'city'
            ? sql<string>`${customerDays.city}`
            : sql<string>`''`;
  const query = tx
    .select({ key, customers: sum(customerDays.customers) })
    .from(customerDays)
    .where(
      and(
        gte(customerDays.day, days.from),
        lt(customerDays.day, days.to),
        countries ? inArray(customerDays.country, [...countries]) : undefined,
        cities
          ? inArray(
              customerDays.city,
              cities.map((city) => city.trim().toLowerCase()),
            )
          : undefined,
      ),
    )
    .$dynamic();
  return by.kind === 'all' ? query : query.groupBy(sql`1`);
}

function fromCustomers(tx: StoreTx, window: Window, by: By) {
  const key: SQL<string> =
    by.kind === 'point'
      ? pointOf(customers.createdAt, { ...window, step: by.step })
      : by.kind === 'time'
        ? timeKeyOf(customers.createdAt, window.zone, by.unit)
        : by.kind === 'country'
          ? sql<string>`${customers.country}`
          : by.kind === 'city'
            ? cityKey
            : sql<string>`''`;
  const query = tx.select({ key, customers: count() }).from(customers).where(added(window)).$dynamic();
  return by.kind === 'all' ? query : query.groupBy(sql`1`);
}

/**
 * New customers by what is asked, or one row for the whole: from the summary for the days it holds, and from the
 * customers for the rest.
 */
export async function customersBy(tx: StoreTx, window: Window, by: By): Promise<{ key: string; customers: number }[]> {
  const { days, rest } = await summarised(tx, SUMMARY, window);
  const rows = new Map<string, number>();
  const add = (parts: { key: string; customers: unknown }[]) => {
    for (const row of parts) rows.set(row.key, (rows.get(row.key) ?? 0) + Number(row.customers ?? 0));
  };
  if (days) add(await fromSummary(tx, days, window, by));
  for (const part of rest) add(await fromCustomers(tx, part, by));
  if (by.kind === 'all' && rows.size === 0) rows.set('', 0);
  return [...rows].map(([key, total]) => ({ key, customers: total }));
}

export const figures = [
  defineFigure({
    id: 'new',
    label: { en: 'New customers', ar: 'عملاء جدد' },
    about: { en: 'Customers added to the store', ar: 'العملاء المضافون إلى المتجر' },
    measure: 'number',
    permission: 'customers.view',
    filters: [COUNTRY, CITY],
    value: async (tx: StoreTx, window: Window) => (await customersBy(tx, window, { kind: 'all' }))[0]!.customers,
    points: async (tx, window) =>
      new Map(
        (await customersBy(tx, window, { kind: 'point', step: window.step })).map((row) => [row.key, row.customers]),
      ),
  }),
];
