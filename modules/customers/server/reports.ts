import { defineReport, invalid, timeKeyOf, type ReportGroup, type StoreTx } from '@commerce/core';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { added, CITY, cityKey, cityNames, COUNTRY, countryName, customersBy, NO_CITY, type By } from './figures.js';
import { customers } from './tables.js';

const GROUPS: ReportGroup[] = [
  { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' },
  { id: 'week', label: { en: 'Week', ar: 'الأسبوع' }, time: 'week' },
  { id: 'month', label: { en: 'Month', ar: 'الشهر' }, time: 'month' },
  { id: 'country', label: { en: 'Country', ar: 'البلد' } },
  { id: 'city', label: { en: 'City', ar: 'المدينة' } },
];

const byOf = (group: ReportGroup): By =>
  group.time ? { kind: 'time', unit: group.time } : { kind: group.id === 'city' ? 'city' : 'country' };

const nameOf = (group: ReportGroup, key: string, cities: Map<string, string>) => {
  if (group.id === 'country') return countryName(key);
  if (group.id !== 'city') return undefined;
  const city = cities.get(key);
  return city ? { en: city, ar: city } : NO_CITY;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const reports = [
  defineReport({
    id: 'new',
    label: { en: 'New customers', ar: 'العملاء الجدد' },
    about: {
      en: 'Customers added to the store, grouped by date, country or city',
      ar: 'العملاء المضافون إلى المتجر، مجمعون حسب التاريخ أو البلد أو المدينة',
    },
    permission: 'customers.view',
    filters: [COUNTRY, CITY],
    groups: GROUPS,
    measures: [
      { id: 'customers', label: { en: 'New customers', ar: 'عملاء جدد' }, measure: 'number', figure: 'customers.new' },
    ],
    rows: async (tx: StoreTx, window, group) => {
      const rows = await customersBy(tx, window, byOf(group));
      const cities =
        group.id === 'city'
          ? await cityNames(
              tx,
              rows.map((row) => row.key),
            )
          : new Map<string, string>();
      return rows.map((row) => {
        const name = nameOf(group, row.key, cities);
        return { key: row.key, ...(name ? { name } : {}), values: { customers: row.customers } };
      });
    },
    total: async (tx, window) => ({ customers: (await customersBy(tx, window, { kind: 'all' }))[0]!.customers }),
    records: {
      label: { en: 'Customers', ar: 'العملاء' },
      columns: [
        { id: 'name', label: { en: 'Name', ar: 'الاسم' }, kind: 'text' },
        { id: 'email', label: { en: 'Email', ar: 'البريد الإلكتروني' }, kind: 'text' },
        { id: 'country', label: { en: 'Country', ar: 'البلد' }, kind: 'text' },
        { id: 'added', label: { en: 'Added', ar: 'تاريخ الإضافة' }, kind: 'date' },
        { id: 'orders', label: { en: 'Orders', ar: 'الطلبات' }, kind: 'number' },
        { id: 'spent', label: { en: 'Spent', ar: 'الإنفاق' }, kind: 'money' },
      ],
      list: async (tx, window, row, page) => {
        let after: SQL | undefined;
        if (page.after) {
          const [at, id] = page.after.split('|');
          if (!at || !id || !UUID.test(id) || Number.isNaN(Date.parse(at))) throw invalid({ after: 'This is no page' });
          after = sql`(${customers.createdAt}, ${customers.id}) < (${at}::timestamptz, ${id}::uuid)`;
        }
        const inRow = row
          ? row.group.time
            ? sql`${timeKeyOf(customers.createdAt, window.zone, row.group.time)} = ${row.key}`
            : row.group.id === 'city'
              ? eq(cityKey, row.key)
              : eq(customers.country, row.key)
          : undefined;
        const rows = await tx
          .select()
          .from(customers)
          .where(and(added(window), inRow, after))
          .orderBy(desc(customers.createdAt), desc(customers.id))
          .limit(page.limit + 1);
        const items = rows.slice(0, page.limit);
        const last = items.at(-1);
        return {
          items: items.map((customer) => ({
            id: customer.id,
            values: {
              name: customer.name,
              email: customer.email,
              country: countryName(customer.country),
              added: customer.createdAt.toISOString(),
              orders: customer.orderCount,
              spent: customer.totalSpent,
            },
          })),
          next: rows.length > page.limit && last ? `${last.createdAt.toISOString()}|${last.id}` : null,
        };
      },
    },
  }),
];
