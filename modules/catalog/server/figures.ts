import { defineFilter } from '@commerce/core';
import { asc, sql } from 'drizzle-orm';
import { products } from './tables.js';

export const filters = [
  defineFilter({
    id: 'product',
    label: { en: 'Product', ar: 'المنتج' },
    permission: ['products.view', 'orders.view'],
    choices: async (tx, limit) =>
      (
        await tx
          .select({ key: products.id, name: products.title })
          .from(products)
          .orderBy(asc(sql`${products.title}->>'en'`), asc(products.id))
          .limit(limit)
      ).map((row) => ({ key: row.key, name: row.name })),
  }),
];
