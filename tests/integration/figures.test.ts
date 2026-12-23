import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
/** A store of its own, so the demo orders never change these sums. */
let store: string;
let other: string;

const STORE = {
  slug: 'figures',
  name: 'Figures store',
  country: 'AE',
  currency: 'AED',
  languages: ['en'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};

const hour = 60 * 60 * 1000;
const day = 24 * hour;

/** Writes orders straight into the store, at the times given, so the sums are known. */
async function addOrders(storeId: string, rows: { at: Date; total: number; status?: string; country?: string }[]) {
  await platform.db.inStore(storeId, async (tx) => {
    const goods: string[] = [];
    for (const title of ['Tray', 'Mug']) {
      const { rows: made } = await tx.execute<{ id: string }>(
        sql`insert into products (store_id, slug, title, description, price, status)
            values (${storeId}, ${title.toLowerCase()}, ${JSON.stringify({ en: title })}::jsonb, '{}'::jsonb, 100, 'active')
            returning id`,
      );
      goods.push(made[0]!.id);
    }
    for (const [i, row] of rows.entries()) {
      const { rows: made } = await tx.execute<{ id: string }>(
        sql`insert into customers (store_id, name, country, created_at)
            values (${storeId}, ${`Buyer ${i}`}, ${row.country ?? 'AE'}, ${row.at.toISOString()}) returning id`,
      );
      const { rows: order } = await tx.execute<{ id: string }>(
        sql`insert into orders (store_id, number, customer_id, status, payment_method, currency, total, placed_at)
            values (${storeId}, ${1000 + i}, ${made[0]!.id}, ${row.status ?? 'confirmed'}, 'card', 'AED', ${row.total},
                    ${row.at.toISOString()}) returning id`,
      );
      await tx.execute(
        sql`insert into order_lines (store_id, order_id, product_id, title, unit_price, quantity)
            values (${storeId}, ${order[0]!.id}, ${goods[i % 2]!},
                    ${JSON.stringify({ en: i % 2 ? 'Mug' : 'Tray' })}::jsonb, ${row.total}, 1)`,
      );
    }
  });
}

interface Figure {
  id: string;
  value: number | null;
  earlier: number | null;
  points?: { values: (number | null)[]; earlier: (number | null)[] };
}

const figure = (body: { figures: Figure[] }, id: string) =>
  body.figures.find((each) => each.id === id) as {
    value: number | null;
    earlier: number | null;
    points?: { values: (number | null)[]; earlier: (number | null)[] };
  };

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  store = (await admin('POST', '/stores', STORE)).body.id;
  other = (await admin('POST', '/stores', { ...STORE, slug: 'figures-other', name: 'Other' })).body.id;
  const now = Date.now();
  await addOrders(store, [
    { at: new Date(now - 1 * day), total: 10000 },
    { at: new Date(now - 2 * day), total: 5000, country: 'SA' },
    { at: new Date(now - 3 * day), total: 99900, status: 'cancelled' },
    { at: new Date(now - 4 * day), total: 2500, status: 'new' },
    // The week before.
    { at: new Date(now - 9 * day), total: 4000 },
  ]);
  await addOrders(other, [{ at: new Date(now - 1 * day), total: 777700 }]);
});
afterAll(() => platform?.stop());

describe('figures', () => {
  it('adds up the store’s own sales against the period before, leaving cancelled orders out', async () => {
    const { status, body } = await admin('GET', `/stores/${store}/figures?period=7d&points=sales.sales`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ period: '7d', timeZone: 'Asia/Dubai', currency: 'AED', step: 'day' });
    expect(body.dates).toHaveLength(7);
    expect(figure(body, 'sales.sales')).toMatchObject({ value: 17500, earlier: 4000 });
    expect(figure(body, 'sales.orders')).toMatchObject({ value: 3, earlier: 1 });
    expect(figure(body, 'sales.average')).toMatchObject({ value: 5833, earlier: 4000 });
    expect(figure(body, 'sales.waiting')).toMatchObject({ value: 1 });
    expect(figure(body, 'customers.new')).toMatchObject({ value: 4, earlier: 1 });
    const points = figure(body, 'sales.sales').points!;
    expect(points.values.reduce((sum, value) => sum! + (value ?? 0), 0)).toBe(17500);
    expect(points.earlier.reduce((sum, value) => sum! + (value ?? 0), 0)).toBe(4000);
  });

  it('gives the best sellers and the countries with what the rest add up to', async () => {
    const products = await admin('GET', `/stores/${store}/breakdowns?id=sales.products&period=7d&limit=1`);
    expect(products.body.parts).toEqual([expect.objectContaining({ name: { en: 'Tray' }, value: 10000 })]);
    expect(products.body.total).toBe(17500);
    const countries = await admin('GET', `/stores/${store}/breakdowns?id=sales.countries&period=7d`);
    expect(countries.body.parts.map((part: { key: string; value: number }) => [part.key, part.value])).toEqual([
      ['AE', 12500],
      ['SA', 5000],
    ]);
    expect(countries.body.parts[1].name).toMatchObject({ en: 'Saudi Arabia' });
  });

  it('is empty in a store with no orders, with no average to show', async () => {
    const empty = (await admin('POST', '/stores', { ...STORE, slug: 'figures-empty', name: 'Empty' })).body.id;
    const { body } = await admin('GET', `/stores/${empty}/figures?period=30d&points=sales.sales`);
    expect(figure(body, 'sales.sales')).toMatchObject({ value: 0, earlier: 0 });
    expect(figure(body, 'sales.average')).toMatchObject({ value: null, earlier: null });
    expect(figure(body, 'sales.sales').points!.values.every((value) => value === 0)).toBe(true);
    const parts = await admin('GET', `/stores/${empty}/breakdowns?id=sales.products&period=30d`);
    expect(parts.body).toMatchObject({ parts: [], total: 0 });
  });

  it('never counts or shows another store’s orders', async () => {
    const mine = await admin('GET', `/stores/${store}/figures?period=7d&ids=sales.sales`);
    expect(figure(mine.body, 'sales.sales').value).toBe(17500);
    const theirs = await admin('GET', `/stores/${other}/figures?period=7d&ids=sales.sales`);
    expect(figure(theirs.body, 'sales.sales').value).toBe(777700);
    // Someone who belongs only to the other store sees nothing of this one.
    const role = await admin('POST', `/stores/${other}/roles`, { name: 'Order viewer', permissions: ['orders.view'] });
    const member = { name: 'Omar', email: 'omar@example.com', roleId: role.body.id };
    expect((await admin('POST', `/stores/${other}/members`, member)).status).toBe(201);
    const omar = platform.as('omar@example.com');
    expect((await omar('GET', `/stores/${store}/figures`)).status).toBe(404);
    expect((await omar('GET', `/stores/${store}/breakdowns?id=sales.products`)).status).toBe(404);
  });

  it('shows only the figures the person’s role allows, and refuses one it does not', async () => {
    const omar = platform.as('omar@example.com');
    const { body } = await omar('GET', `/stores/${other}/figures`);
    const ids = body.figures.map((each: { id: string }) => each.id);
    expect(ids).toContain('sales.sales');
    expect(ids).not.toContain('customers.new');
    expect((await omar('GET', `/stores/${other}/figures?ids=customers.new`)).status).toBe(422);
    expect((await admin('GET', `/stores/${other}/figures?ids=nope.x`)).status).toBe(422);
  });

  it('leaves out the figures of an app that is switched off', async () => {
    expect((await admin('PUT', `/stores/${other}/apps/sales`, { enabled: false })).status).toBe(204);
    const { body } = await admin('GET', `/stores/${other}/figures`);
    expect(body.figures.map((each: { id: string }) => each.id)).toEqual(['customers.new']);
    expect((await admin('GET', `/stores/${other}/breakdowns?id=sales.products`)).status).toBe(404);
    await admin('PUT', `/stores/${other}/apps/sales`, { enabled: true });
  });

  it('counts each sale on the store’s own date', async () => {
    // 22:30 in UTC is already the next day in Dubai.
    const late = new Date();
    late.setUTCDate(late.getUTCDate() - 20);
    late.setUTCHours(22, 30, 0, 0);
    const zoned = (await admin('POST', '/stores', { ...STORE, slug: 'figures-zone', name: 'Zone' })).body.id;
    await addOrders(zoned, [{ at: late, total: 1234 }]);
    const dubai = (await admin('GET', `/stores/${zoned}/figures?period=30d&ids=sales.sales&points=sales.sales`)).body;
    const at = (body: { dates: string[]; figures: { points?: { values: (number | null)[] } }[] }) =>
      body.dates[body.figures[0]!.points!.values.indexOf(1234)];
    const next = new Date(late.getTime() + day).toISOString().slice(0, 10);
    expect(at(dubai)).toBe(next);
    await admin('PATCH', `/stores/${zoned}`, { timeZone: 'UTC' });
    const utc = (await admin('GET', `/stores/${zoned}/figures?period=30d&ids=sales.sales&points=sales.sales`)).body;
    expect(utc.timeZone).toBe('UTC');
    expect(at(utc)).toBe(late.toISOString().slice(0, 10));
  });
});

describe('filters and periods', () => {
  it('lists what can go on a dashboard, with the choices of each filter', async () => {
    const { body } = await admin('GET', `/stores/${store}/figures/catalog`);
    expect(body.figures.map((each: { id: string }) => each.id)).toContain('sales.sales');
    expect(body.figures.find((each: { id: string }) => each.id === 'sales.waiting')).toMatchObject({ chart: false });
    const country = body.filters.find((each: { id: string }) => each.id === 'customers.country');
    // By name: Saudi Arabia, United Arab Emirates.
    expect(country.choices.map((each: { key: string }) => each.key)).toEqual(['SA', 'AE']);
    const products = body.filters.find((each: { id: string }) => each.id === 'catalog.product');
    expect(products.choices.map((each: { name: { en: string } }) => each.name.en)).toEqual(['Mug', 'Tray']);
  });

  it('narrows the figures that take a filter, and says which do not', async () => {
    const { body } = await admin('GET', `/stores/${store}/figures?period=7d&filter=customers.country:SA`);
    expect(body.filters).toEqual({ 'customers.country': ['SA'] });
    expect(figure(body, 'sales.sales')).toMatchObject({ value: 5000, unfiltered: [] });
    expect(figure(body, 'customers.new')).toMatchObject({ value: 1 });
    expect(figure(body, 'sales.waiting')).toMatchObject({ value: 1, unfiltered: ['customers.country'] });
    const card = await admin(
      'GET',
      `/stores/${store}/figures?period=7d&ids=sales.orders&filter=sales.payment:cash_on_delivery`,
    );
    expect(figure(card.body, 'sales.orders').value).toBe(0);
  });

  it('counts only what the chosen products sold for', async () => {
    const choices = (await admin('GET', `/stores/${store}/figures/catalog`)).body.filters.find(
      (each: { id: string }) => each.id === 'catalog.product',
    ).choices;
    const mug = choices.find((each: { name: { en: string } }) => each.name.en === 'Mug').key;
    const { body } = await admin(
      'GET',
      `/stores/${store}/figures?period=7d&ids=sales.sales,sales.orders&filter=catalog.product:${mug}`,
    );
    expect(figure(body, 'sales.sales').value).toBe(7500);
    expect(figure(body, 'sales.orders').value).toBe(2);
    const countries = await admin(
      'GET',
      `/stores/${store}/breakdowns?id=sales.countries&period=7d&filter=catalog.product:${mug}`,
    );
    expect(countries.body.parts.map((part: { key: string; value: number }) => [part.key, part.value])).toEqual([
      ['SA', 5000],
      ['AE', 2500],
    ]);
    // Something that is no product matches nothing, and is no error.
    const none = await admin('GET', `/stores/${store}/figures?period=7d&ids=sales.sales&filter=catalog.product:nope`);
    expect(figure(none.body, 'sales.sales').value).toBe(0);
  });

  it('refuses a filter nobody declares, or one the person may not use', async () => {
    expect((await admin('GET', `/stores/${store}/figures?filter=nope.x:1`)).status).toBe(422);
    expect((await admin('GET', `/stores/${store}/figures?filter=customers.country`)).status).toBe(422);
  });

  it('takes the days a person chooses and what to set them beside', async () => {
    const today = new Date();
    const day = (ago: number) => new Date(today.getTime() - ago * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const custom = await admin(
      'GET',
      `/stores/${store}/figures?period=custom&from=${day(12)}&to=${day(8)}&ids=sales.sales`,
    );
    expect(custom.status).toBe(200);
    expect(custom.body.dates).toHaveLength(5);
    expect(figure(custom.body, 'sales.sales').value).toBe(4000);
    const alone = await admin(
      'GET',
      `/stores/${store}/figures?period=7d&compare=none&ids=sales.sales&points=sales.sales`,
    );
    expect(alone.body).toMatchObject({ compare: 'none', earlierFrom: null, earlierDates: [] });
    expect(figure(alone.body, 'sales.sales')).toMatchObject({ value: 17500, earlier: null });
    expect((await admin('GET', `/stores/${store}/figures?period=custom&from=${day(1)}`)).status).toBe(422);
  });
});

describe('a store’s time zone', () => {
  it('comes from the country, must be chosen where there are several, and must be real', async () => {
    const made = await admin('GET', `/stores/${store}`);
    expect(made.body.timeZone).toBe('Asia/Dubai');
    const us = await admin('POST', '/stores', { ...STORE, slug: 'figures-us', country: 'US', currency: 'USD' });
    expect(us.status).toBe(422);
    expect(us.body.error.fields).toHaveProperty('timeZone');
    const chosen = await admin('POST', '/stores', {
      ...STORE,
      slug: 'figures-us',
      country: 'US',
      currency: 'USD',
      timeZone: 'America/New_York',
    });
    expect(chosen.body.timeZone).toBe('America/New_York');
    expect((await admin('PATCH', `/stores/${store}`, { timeZone: 'Mars/Olympus' })).status).toBe(422);
  });
});
