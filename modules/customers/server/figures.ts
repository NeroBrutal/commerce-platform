import { byPoint, chosen, defineFigure, defineFilter, pointOf, type StoreTx, type Window } from '@commerce/core';
import { and, asc, count, gte, inArray, lt, sql } from 'drizzle-orm';
import { customers } from './tables.js';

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

export const figures = [
  defineFigure({
    id: 'new',
    label: { en: 'New customers', ar: 'عملاء جدد' },
    about: { en: 'Customers added to the store', ar: 'العملاء المضافون إلى المتجر' },
    measure: 'number',
    permission: 'customers.view',
    filters: [COUNTRY, CITY],
    value: async (tx: StoreTx, window: Window) => {
      const [row] = await tx.select({ customers: count() }).from(customers).where(added(window));
      return row!.customers;
    },
    points: async (tx, window) =>
      byPoint(
        await tx
          .select({ point: pointOf(customers.createdAt, window), value: count() })
          .from(customers)
          .where(added(window))
          .groupBy(sql`1`),
      ),
  }),
];
