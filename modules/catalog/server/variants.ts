import { invalid, LANGUAGES, MediaLibrary, pictureView, type StoreTx, type Translated } from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { OPTION_KINDS, optionValues, productOptions, products, variants } from './tables.js';

/** At most three options, a hundred values each, and five hundred variants a product (docs/variants.md). */
export const MOST_OPTIONS = 3;
export const MOST_VALUES = 100;
export const MOST_VARIANTS = 500;

const name = (max: number) =>
  z
    .partialRecord(z.enum(LANGUAGES), z.string().trim().max(max))
    .refine((title) => Object.values(title).some(Boolean), 'Enter a name in at least one language');

export const optionsInput = z.object({
  options: z
    .array(
      z.object({
        /** An option the product has: keep it, and its values' variants. Without one, a new option. */
        id: z.uuid().optional(),
        name: name(40),
        kind: z.enum(OPTION_KINDS).default('plain'),
        values: z
          .array(
            z.object({
              id: z.uuid().optional(),
              name: name(60),
              /** A colour's swatch, as #1f3a5f. */
              swatch: z
                .string()
                .regex(/^#[0-9a-fA-F]{6}$/, 'Write a colour as #1f3a5f')
                .transform((colour) => colour.toLowerCase())
                .nullable()
                .optional(),
              /** A colour's picture, from the media library. */
              pictureId: z.uuid().nullable().optional(),
            }),
          )
          .min(1, 'Give the option at least one value')
          .max(MOST_VALUES),
      }),
    )
    .max(MOST_OPTIONS, `A product has at most ${MOST_OPTIONS} options`),
});

/** A SKU or barcode; left empty, none. */
const code = z
  .string()
  .trim()
  .max(64)
  .transform((value) => value || null)
  .nullable();
export const variantsChange = z.object({
  variants: z
    .array(
      z.object({
        id: z.uuid(),
        sku: code.optional(),
        barcode: code.optional(),
        /** Its own price, in the currency's smallest unit; null for the product's. */
        price: z.int().min(0).max(1_000_000_000_000).nullable().optional(),
        pictureId: z.uuid().nullable().optional(),
        /** `archived` is not sold, for now. */
        status: z.enum(['active', 'archived']).optional(),
      }),
    )
    .min(1)
    .max(MOST_VARIANTS),
});

const textView = z.record(z.string(), z.string());
export const optionView = z.object({
  id: z.string(),
  name: textView,
  kind: z.enum(OPTION_KINDS),
  values: z.array(
    z.object({
      id: z.string(),
      name: textView,
      swatch: z.string().nullable(),
      pictureId: z.string().nullable(),
      picture: pictureView.nullable(),
    }),
  ),
});
export const variantView = z.object({
  id: z.string(),
  /** Its value of each option, in the options' order. */
  values: z.array(z.string()),
  /** Such as "Navy / 50×50"; empty for a product without options. */
  title: textView,
  sku: z.string().nullable(),
  barcode: z.string().nullable(),
  /** Its own price; null for the product's. */
  price: z.number().nullable(),
  /** What it sells for: its own price, or the product's. */
  sellsFor: z.number(),
  pictureId: z.string().nullable(),
  /** Its own picture, else its colour's. */
  picture: pictureView.nullable(),
  status: z.enum(['active', 'archived']),
});
export type OptionView = z.output<typeof optionView>;
export type VariantView = z.output<typeof variantView>;

/** One of a variant's values with its option's name, as an order line keeps it: Colour, Navy. */
export interface Choice {
  option: Translated;
  value: Translated;
}

type Product = Pick<typeof products.$inferSelect, 'id' | 'title' | 'price'>;
type Variant = typeof variants.$inferSelect;
type Value = typeof optionValues.$inferSelect;

/** Where the media library shows a colour's or a variant's picture as used. */
const use = (product: Product, place: string, label: string) => ({
  owner: 'catalog',
  subject: `product:${product.id}`,
  place,
  label,
});
const said = (text: Partial<Translated>) => text['en'] || text['ar'] || '';

/** A variant's name from its values, in each language any of them has. */
function titleOf(values: Value[]): Translated {
  const languages = new Set(values.flatMap((value) => Object.keys(value.name).filter((key) => value.name[key])));
  return Object.fromEntries(
    [...languages].map((language) => [
      language,
      values.map((value) => value.name[language] || said(value.name)).join(' / '),
    ]),
  );
}

/** Every choice of one value from each option, in the options' order. One empty choice without options. */
function choices(options: { values: string[] }[]): string[][] {
  return options.reduce<string[][]>(
    (all, option) => all.flatMap((choice) => option.values.map((value) => [...choice, value])),
    [[]],
  );
}
const keyOf = (values: readonly string[]) => [...values].sort().join(',');

/** A product's options and variants: what it comes in, and what is really sold. See docs/variants.md. */
@Injectable()
export class ProductVariants {
  constructor(@Inject(MediaLibrary) private readonly library: MediaLibrary) {}

  /** Each product's options and variants, removed ones left out, as the API answers them. */
  async of(tx: StoreTx, list: Product[]): Promise<Map<string, { options: OptionView[]; variants: VariantView[] }>> {
    const ids = list.map((product) => product.id);
    const result = new Map(
      list.map((product) => [product.id, { options: [] as OptionView[], variants: [] as VariantView[] }]),
    );
    if (ids.length === 0) return result;
    const options = await tx
      .select()
      .from(productOptions)
      .where(inArray(productOptions.productId, ids))
      .orderBy(asc(productOptions.position));
    const values = options.length
      ? await tx
          .select()
          .from(optionValues)
          .where(
            inArray(
              optionValues.optionId,
              options.map((option) => option.id),
            ),
          )
          .orderBy(asc(optionValues.position))
      : [];
    const rows = await tx
      .select()
      .from(variants)
      .where(and(inArray(variants.productId, ids), ne(variants.status, 'removed')))
      .orderBy(asc(variants.position));
    const pictures = await this.library.pictures(tx, [
      ...values.map((value) => value.pictureId),
      ...rows.map((row) => row.pictureId),
    ]);
    const picture = (id: string | null) => (id ? (pictures.get(id) ?? null) : null);
    const valueOption = new Map(values.map((value) => [value.id, value]));
    const positionOf = new Map(options.map((option) => [option.id, option.position]));
    for (const option of options) {
      result.get(option.productId)!.options.push({
        id: option.id,
        name: option.name,
        kind: option.kind,
        values: values
          .filter((value) => value.optionId === option.id)
          .map((value) => ({
            id: value.id,
            name: value.name,
            swatch: value.swatch,
            pictureId: value.pictureId,
            picture: picture(value.pictureId),
          })),
      });
    }
    const priceOf = new Map(list.map((product) => [product.id, product.price]));
    for (const row of rows) {
      const own = row.values
        .map((id) => valueOption.get(id))
        .filter((value): value is Value => !!value)
        .sort((a, b) => positionOf.get(a.optionId)! - positionOf.get(b.optionId)!);
      result.get(row.productId)!.variants.push({
        id: row.id,
        values: own.map((value) => value.id),
        title: row.title,
        sku: row.sku,
        barcode: row.barcode,
        price: row.price,
        sellsFor: row.price ?? priceOf.get(row.productId)!,
        pictureId: row.pictureId,
        picture: picture(row.pictureId) ?? picture(own.find((value) => value.pictureId)?.pictureId ?? null),
        status: row.status === 'archived' ? 'archived' : 'active',
      });
    }
    return result;
  }

  /** The one variant of a new product, which has no options yet. */
  async first(tx: StoreTx, productId: string): Promise<void> {
    await tx.insert(variants).values({ storeId: tx.storeId, productId, title: {}, position: 1 });
  }

  /**
   * Sets what a product comes in. Each variant there was is carried over to the new options, so its SKU, price and
   * orders stay with it: a new option gives it the option's first value, and a value taken away removes it. Every
   * choice left without a variant gets a new one, on sale at the product's price. Returns what changed, in words.
   */
  async setOptions(tx: StoreTx, product: Product, input: z.output<typeof optionsInput>): Promise<string[]> {
    const before = await tx.select().from(productOptions).where(eq(productOptions.productId, product.id));
    const beforeValues = before.length
      ? await tx
          .select()
          .from(optionValues)
          .where(
            inArray(
              optionValues.optionId,
              before.map((option) => option.id),
            ),
          )
      : [];
    this.check(input, before, beforeValues);
    const count = input.options.reduce((total, option) => total * option.values.length, 1);
    if (count > MOST_VARIANTS) {
      throw invalid({ options: `These options make ${count} choices; a product has at most ${MOST_VARIANTS}` });
    }
    const pictureIds = input.options.flatMap((option) => option.values.flatMap((value) => value.pictureId ?? []));
    const owned = await this.library.pictures(tx, pictureIds);
    if (pictureIds.some((id) => !owned.has(id))) throw invalid({ options: 'Choose pictures from this store' });

    // The options and their values, as asked.
    const kept = new Set(input.options.flatMap((option) => (option.id ? [option.id] : [])));
    const keptValues = new Set(input.options.flatMap((option) => option.values.flatMap((value) => value.id ?? [])));
    const gone = beforeValues.filter((value) => !keptValues.has(value.id));
    for (const value of gone.filter((each) => each.pictureId)) {
      await this.library.release(tx, use(product, `value:${value.id}`, ''));
    }
    const removed = before.filter((option) => !kept.has(option.id)).map((option) => option.id);
    if (removed.length) await tx.delete(productOptions).where(inArray(productOptions.id, removed));
    if (gone.length) {
      await tx.delete(optionValues).where(
        inArray(
          optionValues.id,
          gone.map((value) => value.id),
        ),
      );
    }
    const options: { id: string; values: Value[]; fresh: boolean }[] = [];
    for (const [i, option] of input.options.entries()) {
      const fields = { name: option.name, kind: option.kind, position: i + 1 };
      const [row] = option.id
        ? await tx.update(productOptions).set(fields).where(eq(productOptions.id, option.id)).returning()
        : await tx
            .insert(productOptions)
            .values({ ...fields, storeId: tx.storeId, productId: product.id })
            .returning();
      const values: Value[] = [];
      for (const [j, value] of option.values.entries()) {
        const colour = option.kind === 'colour';
        const fields = {
          name: value.name,
          position: j + 1,
          swatch: colour ? (value.swatch ?? null) : null,
          pictureId: colour ? (value.pictureId ?? null) : null,
        };
        const [saved] = value.id
          ? await tx.update(optionValues).set(fields).where(eq(optionValues.id, value.id)).returning()
          : await tx
              .insert(optionValues)
              .values({ ...fields, storeId: tx.storeId, optionId: row!.id })
              .returning();
        const was = beforeValues.find((each) => each.id === saved!.id);
        const label = `${said(product.title)} – ${said(saved!.name)}`;
        if (saved!.pictureId) await this.library.use(tx, saved!.pictureId, use(product, `value:${saved!.id}`, label));
        else if (was?.pictureId) await this.library.release(tx, use(product, `value:${saved!.id}`, ''));
        values.push(saved!);
      }
      options.push({ id: row!.id, values, fresh: !option.id });
    }

    // Each variant there was, carried over to the new options, in order.
    const old = await tx
      .select()
      .from(variants)
      .where(and(eq(variants.productId, product.id), ne(variants.status, 'removed')))
      .orderBy(asc(variants.position));
    const valueIds = new Set(options.flatMap((option) => option.values.map((value) => value.id)));
    const claimed = new Map<string, Variant>();
    const dropped: Variant[] = [];
    for (const variant of old) {
      const own = new Set(variant.values);
      const carried: string[] = [];
      for (const option of options) {
        const mine = option.values.find((value) => own.has(value.id));
        if (mine) carried.push(mine.id);
        else if (option.fresh) carried.push(option.values[0]!.id);
      }
      const key = keyOf(carried);
      const whole = carried.length === options.length && carried.every((id) => valueIds.has(id));
      if (!whole || claimed.has(key)) dropped.push(variant);
      else claimed.set(key, { ...variant, values: carried });
    }
    const named = new Map(options.flatMap((option) => option.values.map((value) => [value.id, value])));
    for (const variant of dropped) await this.drop(tx, product, variant);
    // Every choice, in the options' order: kept variants move to it, the rest are new.
    for (const [i, choice] of choices(
      options.map((option) => ({ values: option.values.map((value) => value.id) })),
    ).entries()) {
      const key = keyOf(choice);
      const title = titleOf(choice.map((id) => named.get(id)!));
      const variant = claimed.get(key);
      if (variant) {
        await tx
          .update(variants)
          .set({ values: [...choice].sort(), title, position: i + 1, updatedAt: new Date() })
          .where(eq(variants.id, variant.id));
      } else {
        await tx
          .insert(variants)
          .values({ storeId: tx.storeId, productId: product.id, values: [...choice].sort(), title, position: i + 1 });
      }
    }
    return input.options.map(
      (option) => `${said(option.name)}: ${option.values.map((value) => said(value.name)).join(', ')}`,
    );
  }

  /** A variant no choice has any more: deleted, or, when orders name it, kept as removed. */
  private async drop(tx: StoreTx, product: Product, variant: Variant): Promise<void> {
    if (variant.pictureId) await this.library.release(tx, use(product, `variant:${variant.id}`, ''));
    try {
      await tx.transaction((inner) => inner.delete(variants).where(eq(variants.id, variant.id)));
    } catch (error) {
      // Orders point at it (their foreign key refuses), so it stays, never to be sold or shown again.
      if ((error as { cause?: { code?: string } }).cause?.code !== '23503') throw error;
      await tx.update(variants).set({ status: 'removed', updatedAt: new Date() }).where(eq(variants.id, variant.id));
    }
  }

  /** Names are unique within the product and each option; ids must be the product's own. */
  private check(input: z.output<typeof optionsInput>, before: { id: string }[], beforeValues: Value[]): void {
    const lower = (text: Partial<Translated>) => said(text).toLowerCase();
    const optionNames = input.options.map((option) => lower(option.name));
    if (new Set(optionNames).size !== optionNames.length) throw invalid({ options: 'Two options have the same name' });
    for (const option of input.options) {
      if (option.id && !before.some((each) => each.id === option.id)) {
        throw invalid({ options: 'One of these options is not this product’s' });
      }
      const names = option.values.map((value) => lower(value.name));
      if (new Set(names).size !== names.length) {
        throw invalid({ options: `${said(option.name)} has two values with the same name` });
      }
      for (const value of option.values) {
        const was = value.id ? beforeValues.find((each) => each.id === value.id) : undefined;
        if (value.id && (!was || was.optionId !== option.id)) {
          throw invalid({ options: `One of the values of ${said(option.name)} is not its own` });
        }
      }
    }
  }

  /** Changes some of a product's variants at once: codes, prices, pictures, and whether each is sold. */
  async change(tx: StoreTx, product: Product, input: z.output<typeof variantsChange>): Promise<number> {
    const ids = input.variants.map((variant) => variant.id);
    if (new Set(ids).size !== ids.length) throw invalid({ variants: 'A variant is given twice' });
    const rows = await tx
      .select()
      .from(variants)
      .where(and(inArray(variants.id, ids), eq(variants.productId, product.id), ne(variants.status, 'removed')));
    if (rows.length !== ids.length) throw invalid({ variants: 'One of these variants is not this product’s' });
    const skus = input.variants.flatMap((variant) => (variant.sku ? [variant.sku] : []));
    if (new Set(skus).size !== skus.length) throw invalid({ variants: 'Two variants have the same SKU' });
    if (skus.length) {
      const taken = await tx
        .select({ sku: variants.sku })
        .from(variants)
        .where(and(inArray(variants.sku, skus), notInArray(variants.id, ids), ne(variants.status, 'removed')));
      if (taken.length) throw invalid({ variants: `Another variant has the SKU ${taken[0]!.sku}` });
    }
    const pictureIds = input.variants.flatMap((variant) => variant.pictureId ?? []);
    const owned = await this.library.pictures(tx, pictureIds);
    if (pictureIds.some((id) => !owned.has(id))) throw invalid({ variants: 'Choose pictures from this store' });
    for (const change of input.variants) {
      const { id, ...fields } = change;
      if (Object.keys(fields).length === 0) continue;
      const [row] = await tx
        .update(variants)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(variants.id, id))
        .returning();
      if (fields.pictureId) {
        await this.library.use(
          tx,
          fields.pictureId,
          use(product, `variant:${id}`, `${said(product.title)} – ${said(row!.title)}`),
        );
      } else if (fields.pictureId === null) {
        await this.library.release(tx, use(product, `variant:${id}`, ''));
      }
    }
    return ids.length;
  }

  /**
   * What each line of an order is: the variant asked for, or the one variant of a product without options, with its
   * name and price as they are now. Refuses anything not on sale.
   */
  async forSale(
    tx: StoreTx,
    lines: { productId?: string; variantId?: string }[],
  ): Promise<
    {
      productId: string;
      variantId: string;
      title: Translated;
      variantTitle: Translated | null;
      sku: string | null;
      unitPrice: number;
      choices: Choice[];
    }[]
  > {
    const variantIds = lines.flatMap((line) => line.variantId ?? []);
    const productIds = lines.flatMap((line) => (line.variantId ? [] : line.productId ? [line.productId] : []));
    const rows = await tx
      .select({ variant: variants, product: products })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(
        and(
          eq(variants.status, 'active'),
          eq(products.status, 'active'),
          sql`(${variantIds.length ? inArray(variants.id, variantIds) : sql`false`} or ${
            productIds.length ? inArray(variants.productId, productIds) : sql`false`
          })`,
        ),
      );
    // Each variant's values with their options' names, in the options' order: kept on the order line as they are now.
    const valueIds = [...new Set(rows.flatMap((row) => row.variant.values))];
    const named = valueIds.length
      ? await tx
          .select({
            id: optionValues.id,
            value: optionValues.name,
            option: productOptions.name,
            position: productOptions.position,
          })
          .from(optionValues)
          .innerJoin(productOptions, eq(productOptions.id, optionValues.optionId))
          .where(inArray(optionValues.id, valueIds))
      : [];
    const byId = new Map(named.map((each) => [each.id, each]));
    const choicesOf = (values: string[]) =>
      values
        .flatMap((id) => byId.get(id) ?? [])
        .sort((a, b) => a.position - b.position)
        .map(({ option, value }) => ({ option, value }));
    return lines.map((line) => {
      const found = line.variantId
        ? rows.filter((row) => row.variant.id === line.variantId)
        : rows.filter((row) => row.product.id === line.productId);
      if (found.length === 0 || (line.productId && found[0]!.product.id !== line.productId)) {
        throw invalid({ lines: 'One of these products is not on sale' });
      }
      if (found.length > 1 || (found[0]!.variant.values.length > 0 && !line.variantId)) {
        throw invalid({ lines: `Choose which ${said(found[0]!.product.title)} it is` });
      }
      const { variant, product } = found[0]!;
      return {
        productId: product.id,
        variantId: variant.id,
        title: product.title,
        variantTitle: variant.values.length > 0 ? variant.title : null,
        sku: variant.sku,
        unitPrice: variant.price ?? product.price,
        choices: choicesOf(variant.values),
      };
    });
  }
}
