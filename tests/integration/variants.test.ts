import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { StoreTx } from '@commerce/core';
import type { Type } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type * as Customers from '../../modules/dist/customers/public.js';
import type * as Orders from '../../modules/dist/sales/server/orders.service.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let demo: string;
let other: string;

const built = async <T>(file: string) =>
  (await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, '../../modules/dist', file)).href)) as T;

interface Value {
  id: string;
  name: Record<string, string>;
  swatch: string | null;
}
interface Option {
  id: string;
  name: Record<string, string>;
  kind: 'plain' | 'colour';
  values: Value[];
}
interface Variant {
  id: string;
  values: string[];
  title: Record<string, string>;
  sku: string | null;
  price: number | null;
  sellsFor: number;
  status: string;
}
interface Detail {
  id: string;
  options: Option[];
  variants: Variant[];
}

const newProduct = async (store: string, en: string, price = 2000) =>
  (
    await admin('POST', `/stores/${store}/products`, {
      title: { en },
      description: {},
      price,
      status: 'active',
      imageUrl: null,
    })
  ).body as Detail;

const setOptions = async (store: string, product: string, options: unknown[]) =>
  admin('PUT', `/stores/${store}/products/${product}/options`, { options });

const colour = (values: string[], option?: Option) => ({
  ...(option ? { id: option.id } : {}),
  name: { en: 'Colour', ar: 'اللون' },
  kind: 'colour',
  values: values.map((name) => {
    const kept = option?.values.find((value) => value.name['en'] === name);
    return { ...(kept ? { id: kept.id } : {}), name: { en: name }, swatch: '#AA3300' };
  }),
});
const size = (values: string[], option?: Option) => ({
  ...(option ? { id: option.id } : {}),
  name: { en: 'Size' },
  values: values.map((name) => {
    const kept = option?.values.find((value) => value.name['en'] === name);
    return { ...(kept ? { id: kept.id } : {}), name: { en: name } };
  }),
});
const titles = (product: Detail) => product.variants.map((variant) => variant.title['en']);

const place = async (store: string, lines: { productId?: string; variantId?: string; quantity: number }[]) => {
  const { customers } = await built<typeof Customers>('customers/public.js');
  const { OrdersService } = await built<typeof Orders>('sales/server/orders.service.js');
  const orders = platform.app.get(OrdersService as Type<Orders.OrdersService>, { strict: false });
  const order = await platform.db.inStore(store, async (tx: StoreTx) => {
    const [customer] = await tx.insert(customers).values({ storeId: store, name: 'Sara', country: 'KW' }).returning();
    return orders.place(tx, { customerId: customer!.id, paymentMethod: 'card', lines });
  });
  return (await admin('GET', `/stores/${store}/orders/${order.id}`)).body;
};

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  demo = (await admin('GET', '/me')).body.stores[0].id;
  other = (
    await admin('POST', '/stores', {
      slug: 'variants-other',
      name: 'Other',
      country: 'KW',
      currency: 'KWD',
      languages: ['en'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    })
  ).body.id;
});
afterAll(() => platform?.stop());

describe('a product without options', () => {
  it('is sold as its one variant, at its own price', async () => {
    const cup = await newProduct(demo, 'Plain cup', 1500);
    expect(cup.options).toEqual([]);
    expect(cup.variants).toEqual([
      expect.objectContaining({ values: [], title: {}, sku: null, price: null, sellsFor: 1500, status: 'active' }),
    ]);
    const order = await place(demo, [{ productId: cup.id, quantity: 2 }]);
    expect(order.lines).toEqual([
      expect.objectContaining({ variantId: cup.variants[0]!.id, variantTitle: null, unitPrice: 1500, quantity: 2 }),
    ]);
  });

  it('is in the demo too: the cushion comes in three colours and two sizes', async () => {
    const list = (await admin('GET', `/stores/${demo}/products?search=cushion`)).body.items;
    const cushion = (await admin('GET', `/stores/${demo}/products/${list[0].id}`)).body as Detail;
    expect(cushion.options.map((option) => option.name['en'])).toEqual(['Colour', 'Size']);
    expect(cushion.variants).toHaveLength(6);
    expect(titles(cushion)[0]).toBe('Sand / 40 × 40 cm');
    expect(cushion.variants.filter((variant) => variant.sellsFor === 14900)).toHaveLength(3);
  });
});

describe('options', () => {
  it('make one variant for each choice, in order, named by their values', async () => {
    const shirt = await newProduct(demo, 'Shirt');
    const made = await setOptions(demo, shirt.id, [colour(['Red', 'Blue']), size(['S', 'M', 'L'])]);
    expect(made.status).toBe(200);
    const product = made.body as Detail;
    expect(product.options[0]).toMatchObject({ kind: 'colour', name: { en: 'Colour', ar: 'اللون' } });
    expect(product.options[0]!.values[0]!.swatch).toBe('#aa3300');
    // A plain option keeps no swatch.
    expect(product.options[1]!.values[0]!.swatch).toBeNull();
    expect(titles(product)).toEqual(['Red / S', 'Red / M', 'Red / L', 'Blue / S', 'Blue / M', 'Blue / L']);
    // The variant the product had before becomes the first choice, so what was sold as it keeps its variant.
    expect(product.variants[0]!.id).toBe(shirt.variants[0]!.id);
  });

  it('keep the variants they still give, with their SKUs and prices, when changed', async () => {
    const shirt = await newProduct(demo, 'Polo');
    let product = (await setOptions(demo, shirt.id, [colour(['Red', 'Blue']), size(['S', 'M'])])).body as Detail;
    const redM = product.variants.find((variant) => variant.title['en'] === 'Red / M')!;
    await admin('PATCH', `/stores/${demo}/products/${shirt.id}/variants`, {
      variants: [{ id: redM.id, sku: 'POLO-RED-M', price: 2500 }],
    });
    // Blue goes, Green comes, and Size moves first.
    product = (
      await setOptions(demo, shirt.id, [
        size(['S', 'M'], product.options[1]),
        colour(['Red', 'Green'], product.options[0]),
      ])
    ).body as Detail;
    expect(titles(product)).toEqual(['S / Red', 'S / Green', 'M / Red', 'M / Green']);
    const kept = product.variants.find((variant) => variant.id === redM.id)!;
    expect(kept).toMatchObject({ title: { en: 'M / Red' }, sku: 'POLO-RED-M', price: 2500, sellsFor: 2500 });

    // A new option gives every variant its first value; taking it away again merges them back.
    product = (
      await setOptions(demo, shirt.id, [
        size(['S', 'M'], product.options[0]),
        colour(['Red', 'Green'], product.options[1]),
        { name: { en: 'Fit' }, values: [{ name: { en: 'Slim' } }, { name: { en: 'Loose' } }] },
      ])
    ).body as Detail;
    expect(product.variants).toHaveLength(8);
    expect(product.variants.find((variant) => variant.id === redM.id)!.title['en']).toBe('M / Red / Slim');
    product = (
      await setOptions(demo, shirt.id, [
        size(['S', 'M'], product.options[0]),
        colour(['Red', 'Green'], product.options[1]),
      ])
    ).body as Detail;
    expect(product.variants).toHaveLength(4);
    expect(product.variants.find((variant) => variant.id === redM.id)!.title['en']).toBe('M / Red');

    // No options at all: the product is sold as one variant again.
    product = (await setOptions(demo, shirt.id, [])).body as Detail;
    expect(product.variants).toEqual([expect.objectContaining({ values: [], title: {} })]);
  });

  it('are refused past the limits, twice the same, or someone else’s', async () => {
    const shirt = await newProduct(demo, 'Tee');
    const many = (n: number, name: string) => ({
      name: { en: name },
      values: Array.from({ length: n }, (_, i) => ({ name: { en: `${name} ${i}` } })),
    });
    const tooMany = await setOptions(demo, shirt.id, [many(30, 'A'), many(20, 'B')]);
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error.fields.options).toContain('at most 500');
    expect((await setOptions(demo, shirt.id, [many(1, 'A'), many(1, 'B'), many(1, 'C'), many(1, 'D')])).status).toBe(
      422,
    );
    const twice = await setOptions(demo, shirt.id, [size(['S']), size(['M'])]);
    expect(twice.body.error.fields.options).toBe('Two options have the same name');
    expect((await setOptions(demo, shirt.id, [size(['S', 'S'])])).body.error.fields.options).toContain('two values');

    const polo = (await setOptions(demo, (await newProduct(demo, 'Henley')).id, [size(['S'])])).body as Detail;
    const borrowed = await setOptions(demo, shirt.id, [size(['S'], polo.options[0])]);
    expect(borrowed.body.error.fields.options).toBe('One of these options is not this product’s');
    expect((await newProduct(demo, 'Tee')).variants).toHaveLength(1);
  });
});

describe('variants', () => {
  it('take SKUs that are unique in the store, and their own prices', async () => {
    const mug = (await setOptions(demo, (await newProduct(demo, 'Mug', 3000)).id, [size(['Small', 'Large'])]))
      .body as Detail;
    const [small, large] = mug.variants;
    const changed = await admin('PATCH', `/stores/${demo}/products/${mug.id}/variants`, {
      variants: [
        { id: small!.id, sku: 'MUG-S', barcode: '1234567890128' },
        { id: large!.id, sku: 'MUG-L', price: 3500 },
      ],
    });
    expect(changed.status).toBe(200);
    expect((changed.body as Detail).variants.map((variant) => [variant.sku, variant.sellsFor])).toEqual([
      ['MUG-S', 3000],
      ['MUG-L', 3500],
    ]);
    const bowl = (await setOptions(demo, (await newProduct(demo, 'Bowl')).id, [size(['Small'])])).body as Detail;
    const taken = await admin('PATCH', `/stores/${demo}/products/${bowl.id}/variants`, {
      variants: [{ id: bowl.variants[0]!.id, sku: 'MUG-S' }],
    });
    expect(taken.body.error.fields.variants).toBe('Another variant has the SKU MUG-S');
    const same = await admin('PATCH', `/stores/${demo}/products/${mug.id}/variants`, {
      variants: [
        { id: small!.id, sku: 'X' },
        { id: large!.id, sku: 'X' },
      ],
    });
    expect(same.body.error.fields.variants).toBe('Two variants have the same SKU');
    const notOwn = await admin('PATCH', `/stores/${demo}/products/${mug.id}/variants`, {
      variants: [{ id: bowl.variants[0]!.id, sku: 'Y' }],
    });
    expect(notOwn.body.error.fields.variants).toBe('One of these variants is not this product’s');

    // An empty SKU is none, so two variants can both be left without one.
    const emptied = await admin('PATCH', `/stores/${demo}/products/${mug.id}/variants`, {
      variants: [
        { id: small!.id, sku: '' },
        { id: large!.id, sku: ' ' },
      ],
    });
    expect((emptied.body as Detail).variants.map((variant) => variant.sku)).toEqual([null, null]);
    // A price of null goes back to the product's.
    const back = await admin('PATCH', `/stores/${demo}/products/${mug.id}/variants`, {
      variants: [{ id: large!.id, price: null }],
    });
    expect((back.body as Detail).variants[1]!.sellsFor).toBe(3000);
    const activity = (await admin('GET', `/stores/${demo}/activity`)).body.items.map(
      (entry: { action: string }) => entry.action,
    );
    expect(activity).toEqual(expect.arrayContaining(['product.options-changed', 'product.variants-changed']));
  });

  it('are ordered by variant, priced and named as they were then', async () => {
    const mug = (await setOptions(demo, (await newProduct(demo, 'Tall mug', 3000)).id, [size(['Small', 'Large'])]))
      .body as Detail;
    const large = mug.variants[1]!;
    await admin('PATCH', `/stores/${demo}/products/${mug.id}/variants`, {
      variants: [{ id: large.id, sku: 'TALL-L', price: 3500 }],
    });
    const order = await place(demo, [{ variantId: large.id, quantity: 1 }]);
    expect(order.lines[0]).toMatchObject({
      productId: mug.id,
      variantId: large.id,
      title: { en: 'Tall mug' },
      variantTitle: { en: 'Large' },
      sku: 'TALL-L',
      unitPrice: 3500,
    });
    // A product that comes in several is not ordered without saying which.
    await expect(place(demo, [{ productId: mug.id, quantity: 1 }])).rejects.toMatchObject({
      fields: { lines: 'Choose which Tall mug it is' },
    });
    // Archived is not on sale.
    await admin('PATCH', `/stores/${demo}/products/${mug.id}/variants`, {
      variants: [{ id: mug.variants[0]!.id, status: 'archived' }],
    });
    await expect(place(demo, [{ variantId: mug.variants[0]!.id, quantity: 1 }])).rejects.toMatchObject({
      fields: { lines: 'One of these products is not on sale' },
    });

    // Once ordered, a variant is never deleted: taking its value away keeps it as removed, and the order unchanged.
    const after = (await setOptions(demo, mug.id, [size(['Small'], mug.options[0])])).body as Detail;
    expect(after.variants.map((variant) => variant.id)).toEqual([mug.variants[0]!.id]);
    const read = (await admin('GET', `/stores/${demo}/orders/${order.id}`)).body;
    expect(read.lines[0]).toMatchObject({ variantId: large.id, variantTitle: { en: 'Large' }, unitPrice: 3500 });
    // Its SKU is free again.
    const reuse = await admin('PATCH', `/stores/${demo}/products/${mug.id}/variants`, {
      variants: [{ id: mug.variants[0]!.id, sku: 'TALL-L' }],
    });
    expect(reuse.status).toBe(200);
  });

  it('are shown to websites only while on sale, with the values they use', async () => {
    const list = (await admin('GET', `/stores/${demo}/products?search=cushion`)).body.items;
    const cushion = (await admin('GET', `/stores/${demo}/products/${list[0].id}`)).body as Detail;
    const navy = cushion.options[0]!.values.find((value) => value.name['en'] === 'Navy')!;
    await admin('PATCH', `/stores/${demo}/products/${cushion.id}/variants`, {
      variants: cushion.variants
        .filter((variant) => variant.values.includes(navy.id))
        .map((variant) => ({ id: variant.id, status: 'archived' })),
    });
    const shown = (await platform.website()('/shop/products/linen-cushion')).body;
    expect(shown.variants).toHaveLength(4);
    expect(shown.options[0].values.map((value: Value) => value.name['en'])).toEqual(['Sand', 'Olive']);
    expect(shown.variants[1]).toEqual({
      id: expect.any(String),
      values: expect.any(Array),
      title: { en: 'Sand / 50 × 50 cm', ar: 'رملي / 50 × 50 سم' },
      price: 14900,
      picture: null,
    });
    expect(shown.variants[0]).not.toHaveProperty('sku');
  });
});

describe('sales by variant and option', () => {
  interface Row {
    key: string;
    name?: Record<string, string>;
    values: { sales: number; orders: number; items: number };
  }
  const report = async (group: string, filter = '') =>
    (await admin('GET', `/stores/${demo}/reports/sales.sales?period=90d&group=${group}${filter}`)).body.rows as Row[];
  const counted = async (group: string, key: string) =>
    (
      await admin(
        'GET',
        `/stores/${demo}/reports/sales.sales/records?period=90d&group=${group}&key=${encodeURIComponent(key)}&limit=100`,
      )
    ).body.items.reduce((all: number, item: { values: { counted: number } }) => all + item.values.counted, 0);

  it('add up each variant, and each option value across products, with the names they were ordered by', async () => {
    const list = (await admin('GET', `/stores/${demo}/products?search=cushion`)).body.items;
    const cushion = (await admin('GET', `/stores/${demo}/products/${list[0].id}`)).body as Detail;
    const sand = cushion.variants.filter((variant) => variant.title['en']?.startsWith('Sand'));
    await place(demo, [
      { variantId: sand[0]!.id, quantity: 2 },
      { variantId: sand[1]!.id, quantity: 1 },
    ]);
    // Another product's Colour: Sand, written in small letters, is the same row.
    const throw_ = await newProduct(demo, 'Linen throw', 30000);
    const made = (
      await setOptions(demo, throw_.id, [
        { name: { en: 'colour' }, kind: 'colour', values: [{ name: { en: 'sand ' }, swatch: '#d9c7a7' }] },
      ])
    ).body as Detail;
    await place(demo, [{ variantId: made.variants[0]!.id, quantity: 1 }]);

    const variants = await report('variant');
    const sandRows = variants.filter((row) => row.name?.['en']?.startsWith('Linen cushion – Sand'));
    expect(sandRows.length).toBeGreaterThanOrEqual(2);
    expect(variants.find((row) => row.key === made.variants[0]!.id)?.name).toEqual({ en: 'Linen throw – sand' });

    const options = await report('option');
    const sandOption = options.find((row) => row.name?.['en']?.toLowerCase() === 'colour: sand')!;
    const throwSales = variants.find((row) => row.key === made.variants[0]!.id)!.values.sales;
    expect(sandOption.values.sales).toBe(sandRows.reduce((all, row) => all + row.values.sales, 0) + throwSales);
    // Sizes are rows of their own: by option, a line counts once for each of its values.
    expect(options.some((row) => row.name?.['en'] === 'Size: 50 × 50 cm')).toBe(true);
    // A product without options is in no option row.
    expect(options.every((row) => !row.name?.['en']?.startsWith('Plain'))).toBe(true);

    // The orders behind a row count only its lines.
    expect(await counted('option', sandOption.key)).toBe(sandOption.values.sales);
    expect(await counted('variant', sandRows[0]!.key)).toBe(sandRows[0]!.values.sales);
    // Narrowed to one product, an option row is only that product's.
    const onlyThrow = await report('option', `&filter=catalog.product:${throw_.id}`);
    expect(onlyThrow).toEqual([expect.objectContaining({ values: expect.objectContaining({ sales: throwSales }) })]);
  });

  it('show the best-selling variants on dashboards', async () => {
    const { body } = await admin('GET', `/stores/${demo}/breakdowns?id=sales.variants&period=90d&limit=3`);
    expect(body.parts).toHaveLength(3);
    expect(body.parts[0].name.en).toContain(' – ');
    expect(body.total).toBeGreaterThanOrEqual(
      body.parts.reduce((all: number, part: { value: number }) => all + part.value, 0),
    );
  });
});

describe('store separation', () => {
  it('keeps one store’s products, options and variants from another', async () => {
    const theirs = (await setOptions(other, (await newProduct(other, 'Lamp')).id, [size(['S', 'M'])])).body as Detail;
    const ours = (await setOptions(demo, (await newProduct(demo, 'Lamp')).id, [size(['S'])])).body as Detail;
    expect((await setOptions(demo, theirs.id, [size(['L'])])).status).toBe(404);
    expect(
      (
        await admin('PATCH', `/stores/${demo}/products/${ours.id}/variants`, {
          variants: [{ id: theirs.variants[0]!.id, sku: 'X' }],
        })
      ).body.error.fields.variants,
    ).toBe('One of these variants is not this product’s');
    await expect(place(demo, [{ variantId: theirs.variants[0]!.id, quantity: 1 }])).rejects.toMatchObject({
      fields: { lines: 'One of these products is not on sale' },
    });
    // The same SKU is fine in two stores.
    await admin('PATCH', `/stores/${other}/products/${theirs.id}/variants`, {
      variants: [{ id: theirs.variants[0]!.id, sku: 'LAMP-S' }],
    });
    const same = await admin('PATCH', `/stores/${demo}/products/${ours.id}/variants`, {
      variants: [{ id: ours.variants[0]!.id, sku: 'LAMP-S' }],
    });
    expect(same.status).toBe(200);
    const stranger = platform.as('stranger@example.com');
    expect((await stranger('PUT', `/stores/${demo}/products/${ours.id}/options`, { options: [] })).status).toBe(404);
  });
});
