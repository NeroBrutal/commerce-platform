import { createdAt, id, money, storeId, type Translated } from '@commerce/core';
import { jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

export const PRODUCT_STATUSES = ['draft', 'active', 'archived'] as const;

export const products = pgTable('products', {
  id: id(),
  storeId: storeId(),
  slug: text().notNull(),
  title: jsonb().$type<Translated>().notNull(),
  description: jsonb().$type<Translated>().notNull(),
  price: money().notNull(),
  status: text({ enum: PRODUCT_STATUSES }).notNull().default('draft'),
  /** An https address, or a path under this API's own /assets. */
  imageUrl: text(),
  /** A picture from the store's media library. Shown instead of `imageUrl` when set. */
  pictureId: uuid(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
});
