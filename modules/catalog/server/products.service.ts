import {
  announce,
  audit,
  changes,
  contains,
  Database,
  defineEvent,
  invalid,
  LANGUAGES,
  listQuery,
  MediaLibrary,
  notFound,
  page,
  pictureView,
  PublicAddress,
  type PictureView,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PRODUCT_STATUSES, products, variants } from './tables.js';
import { optionsInput, optionView, ProductVariants, variantsChange, variantView } from './variants.js';

const text = (max: number) => z.partialRecord(z.enum(LANGUAGES), z.string().trim().max(max));

export const productInput = z.object({
  title: text(120).refine((title) => Object.values(title).some(Boolean), 'Enter a name in at least one language'),
  description: text(2000),
  price: z.int().min(0).max(1_000_000_000_000),
  status: z.enum(PRODUCT_STATUSES),
  imageUrl: z
    .union([z.url({ protocol: /^https$/ }), z.string().regex(/^\/assets\/[\w./-]+$/)], {
      error: 'Use an https address',
    })
    .nullable(),
  /** A picture from the store's media library, shown instead of `imageUrl`. Null takes it off. */
  pictureId: z.uuid().nullable().optional(),
});
export const productChange = productInput.partial();
export const productQuery = listQuery.extend({ status: z.enum(PRODUCT_STATUSES).optional() });
export const productView = productInput.extend({
  id: z.string(),
  slug: z.string(),
  title: z.record(z.string(), z.string()),
  description: z.record(z.string(), z.string()),
  imageUrl: z.string().nullable(),
  pictureId: z.string().nullable(),
  /** The library picture, in each width. */
  picture: pictureView.nullable(),
  /** The picture's full address, ready to show: the library picture's largest width, else `imageUrl`'s. */
  pictureUrl: z.string().nullable(),
  updatedAt: z.date(),
});

/** One product with what it comes in and what is really sold: see docs/variants.md. */
export const productDetail = productView.extend({ options: z.array(optionView), variants: z.array(variantView) });

type Row = typeof products.$inferSelect;

/** Where the library shows a product's picture as used. */
const mainPicture = (product: Pick<Row, 'id' | 'title'>) => ({
  owner: 'catalog',
  subject: `product:${product.id}`,
  place: 'main',
  label: nameOf(product.title),
});

export const productChanged = defineEvent('product.changed', z.object({ productId: z.string() }));

/** "Sea salt candle" becomes "sea-salt-candle". Letters of every script are kept. */
export function slugFrom(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'product';
}

@Injectable()
export class ProductsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(MediaLibrary) private readonly library: MediaLibrary,
    @Inject(ProductVariants) private readonly variants: ProductVariants,
  ) {}

  /** Products as the API answers them, with their pictures. */
  private async views(tx: StoreTx, rows: Row[]) {
    const pictures = await this.library.pictures(
      tx,
      rows.map((row) => row.pictureId),
    );
    return rows.map((row) => this.view(row, row.pictureId ? pictures.get(row.pictureId) : undefined));
  }

  private view(product: Row, picture: PictureView | undefined) {
    return {
      ...product,
      picture: picture ?? null,
      pictureUrl: picture ? picture.sizes.at(-1)!.url : this.address.of(product.imageUrl),
    };
  }

  /** One product, with its options and variants. */
  private async viewOne(tx: StoreTx, row: Row) {
    const [view] = await this.views(tx, [row]);
    const { options, variants } = (await this.variants.of(tx, [row])).get(row.id)!;
    return { ...view!, options, variants };
  }

  list(storeId: string, query: z.output<typeof productQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const rows = await tx
        .select()
        .from(products)
        .where(
          and(
            query.status ? eq(products.status, query.status) : undefined,
            query.search ? sql`${products.title}::text ilike ${contains(query.search)}` : undefined,
            query.after ? lt(products.id, query.after) : undefined,
          ),
        )
        .orderBy(desc(products.id))
        .limit(query.limit + 1);
      const { items, nextCursor } = page(rows, query.limit);
      return { items: await this.views(tx, items), nextCursor };
    });
  }

  read(storeId: string, id: string) {
    return this.db.inStore(storeId, async (tx) => this.viewOne(tx, await this.find(tx, id)));
  }

  add(by: Staff, input: z.output<typeof productInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const product = await this.insert(tx, input);
      await audit(tx, by, { storeId: by.storeId, action: 'product.added', subject: nameOf(product.title) });
      return this.viewOne(tx, product);
    });
  }

  /** Within a transaction another module already has open. */
  async insert(tx: StoreTx, input: z.output<typeof productInput>) {
    if (input.pictureId) await this.ownPicture(tx, input.pictureId);
    const base = slugFrom(input.title.en || nameOf(input.title));
    for (let n = 1; n <= 50; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      const [product] = await tx
        .insert(products)
        .values({ ...input, slug, storeId: tx.storeId })
        .onConflictDoNothing()
        .returning();
      if (product) {
        // Sold as it is, until it has options.
        await this.variants.first(tx, product.id);
        if (input.pictureId) await this.usePicture(tx, product, input.pictureId);
        await announce(tx, productChanged, { productId: product.id });
        return product;
      }
    }
    throw invalid({ title: 'Too many products already have this name' });
  }

  change(by: Staff, id: string, input: z.output<typeof productChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const before = await this.find(tx, id);
      const { pictureId: _, ...fields } = changes(before, input);
      const details: Record<string, unknown> = fields;
      const pictureChanged = input.pictureId !== undefined && input.pictureId !== before.pictureId;
      if (Object.keys(details).length === 0 && !pictureChanged) return this.viewOne(tx, before);
      if (pictureChanged && input.pictureId) await this.ownPicture(tx, input.pictureId);
      const [after] = await tx
        .update(products)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(products.id, id))
        .returning();
      if (pictureChanged) {
        const was = before.pictureId
          ? (await this.library.pictures(tx, [before.pictureId])).get(before.pictureId)
          : null;
        if (input.pictureId) {
          details.picture = { from: was?.name ?? null, to: (await this.usePicture(tx, after!, input.pictureId)).name };
        } else {
          await this.library.release(tx, mainPicture(after!));
          details.picture = { from: was?.name ?? null, to: null };
        }
      }
      if (details.title) await this.library.relabel(tx, mainPicture(after!), nameOf(after!.title));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'product.changed',
        subject: nameOf(after!.title),
        details,
      });
      await announce(tx, productChanged, { productId: id });
      return this.viewOne(tx, after!);
    });
  }

  /** Sets what a product comes in, such as Colour and Size. Its variants follow: see ProductVariants.setOptions. */
  setOptions(by: Staff, id: string, input: z.output<typeof optionsInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const product = await this.find(tx, id, true);
      const options = await this.variants.setOptions(tx, product, input);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'product.options-changed',
        subject: nameOf(product.title),
        details: { options },
      });
      await announce(tx, productChanged, { productId: id });
      return this.viewOne(tx, product);
    });
  }

  /** Changes some of a product's variants at once. */
  changeVariants(by: Staff, id: string, input: z.output<typeof variantsChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const product = await this.find(tx, id, true);
      const changed = await this.variants.change(tx, product, input);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'product.variants-changed',
        subject: nameOf(product.title),
        details: { variants: changed },
      });
      await announce(tx, productChanged, { productId: id });
      return this.viewOne(tx, product);
    });
  }

  /** What each line of an order is, priced as now. For other modules, within their transaction. */
  forSale(tx: StoreTx, lines: { productId?: string; variantId?: string }[]) {
    return this.variants.forSale(tx, lines);
  }

  /** Refuses a picture the store does not have, before the database would. */
  private async ownPicture(tx: StoreTx, pictureId: string) {
    if (!(await this.library.pictures(tx, [pictureId])).has(pictureId)) {
      throw invalid({ pictureId: 'Choose a picture from this store' });
    }
  }

  /** Records the product's use of a library picture, refusing one the store does not have. */
  private async usePicture(tx: StoreTx, product: Row, pictureId: string) {
    const picture = await this.library.use(tx, pictureId, mainPicture(product));
    if (!picture) throw invalid({ pictureId: 'Choose a picture from this store' });
    return picture;
  }

  // The website's side: active products only ---------------------------------------------------------------------------

  shopList(storeId: string, query: { limit: number; after?: string }) {
    return this.list(storeId, { ...query, status: 'active' });
  }

  shopRead(storeId: string, slug: string) {
    return this.db.inStore(storeId, async (tx) => {
      const [product] = await tx
        .select()
        .from(products)
        .where(and(eq(products.slug, slug), eq(products.status, 'active')));
      if (!product) throw notFound('product');
      return this.viewOne(tx, product);
    });
  }

  /** For other modules, within their transaction. */
  byIds(tx: StoreTx, ids: string[]) {
    return tx.select().from(products).where(inArray(products.id, ids));
  }

  /**
   * The variants on sale, the products' oldest first: each product without options once, and each variant of one with
   * options. For other modules, within their transaction.
   */
  variantsOnSale(tx: StoreTx) {
    return tx
      .select({ id: variants.id, productId: variants.productId })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(products.status, 'active'), eq(variants.status, 'active')))
      .orderBy(asc(products.id), asc(variants.position));
  }

  /** Every product on sale, oldest first. For other modules, within their transaction. */
  onSale(tx: StoreTx) {
    return tx.select().from(products).where(eq(products.status, 'active')).orderBy(asc(products.id));
  }

  /** A product; `locked` holds it while its options or variants change, so two changes never cross. */
  private async find(tx: StoreTx, id: string, locked = false) {
    const query = tx.select().from(products).where(eq(products.id, id));
    const [product] = await (locked ? query.for('update') : query);
    if (!product) throw notFound('product');
    return product;
  }
}

export const nameOf = (title: Partial<Record<string, string>>) => title['en'] || title['ar'] || '';
