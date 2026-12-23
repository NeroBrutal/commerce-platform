import { byPoint, chosen, defineFigure, defineFilter, pointOf, type StoreTx, type Window } from '@commerce/core';
import { and, asc, count, gte, inArray, lt, sql } from 'drizzle-orm';
import { customers } from './tables.js';

export const COUNTRY = 'customers.country';

export const added = (window: Window) => {
  const countries = chosen(window, COUNTRY);
  return and(
    gte(customers.createdAt, window.from),
    lt(customers.createdAt, window.to),
    countries ? inArray(customers.country, [...countries]) : undefined,
  );
};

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
];

export const figures = [
  defineFigure({
    id: 'new',
    label: { en: 'New customers', ar: 'عملاء جدد' },
    about: { en: 'Customers added to the store', ar: 'العملاء المضافون إلى المتجر' },
    measure: 'number',
    permission: 'customers.view',
    filters: [COUNTRY],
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
