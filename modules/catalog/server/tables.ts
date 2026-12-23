import { createdAt, id, money, storeId, type Translated } from '@commerce/core';
import { sql } from 'drizzle-orm';
import { integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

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

export const OPTION_KINDS = ['plain', 'colour'] as const;
export const VARIANT_STATUSES = ['active', 'archived', 'removed'] as const;
export type VariantStatus = (typeof VARIANT_STATUSES)[number];

/** What a product comes in, such as Colour or Size: at most three, in order. See docs/variants.md. */
export const productOptions = pgTable('product_options', {
  id: id(),
  storeId: storeId(),
  productId: uuid().notNull(),
  position: integer().notNull(),
  name: jsonb().$type<Translated>().notNull(),
  /** A colour's values have a swatch and a picture of their own. */
  kind: text({ enum: OPTION_KINDS }).notNull().default('plain'),
});

/** One choice of an option, such as Navy. */
export const optionValues = pgTable('product_option_values', {
  id: id(),
  storeId: storeId(),
  optionId: uuid().notNull(),
  position: integer().notNull(),
  name: jsonb().$type<Translated>().notNull(),
  /** A colour's swatch, as #1f3a5f. */
  swatch: text(),
  /** A colour's picture, from the media library: every variant of that colour shows it. */
  pictureId: uuid(),
});

/**
 * What is really sold: one choice of each option, or, for a product without options, the product itself. Orders,
 * prices and, later, stock point here.
 */
export const variants = pgTable('variants', {
  id: id(),
  storeId: storeId(),
  productId: uuid().notNull(),
  /** Its option values, by id, sorted: none for a product without options. */
  values: uuid()
    .array()
    .notNull()
    .default(sql`'{}'`),
  /** Its name from its values, such as "Navy / 50×50", kept up to date when they are renamed. Empty without options. */
  title: jsonb().$type<Translated>().notNull(),
  position: integer().notNull(),
  sku: text(),
  barcode: text(),
  /** Its own price; null for the product's. */
  price: money(),
  /** A picture of its own, over its colour's. */
  pictureId: uuid(),
  /**
   * `archived`: not sold, for now. `removed`: its option value is gone, kept only because orders name it, never
   * shown.
   */
  status: text({ enum: VARIANT_STATUSES }).notNull().default('active'),
  createdAt: createdAt(),
  updatedAt: createdAt(),
});
