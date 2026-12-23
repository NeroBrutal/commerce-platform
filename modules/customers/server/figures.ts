import { byPoint, defineFigure, type StoreTx, type Window, pointOf } from '@commerce/core';
import { and, count, gte, lt, sql } from 'drizzle-orm';
import { customers } from './tables.js';

const added = (window: Window) => and(gte(customers.createdAt, window.from), lt(customers.createdAt, window.to));

export const figures = [
  defineFigure({
    id: 'new',
    label: { en: 'New customers', ar: 'عملاء جدد' },
    about: { en: 'Customers added to the store', ar: 'العملاء المضافون إلى المتجر' },
    measure: 'number',
    permission: 'customers.view',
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
