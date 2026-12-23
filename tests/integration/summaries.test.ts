import { randomUUID } from 'node:crypto';
import { dateIn, label, offsetAt, startOf, Summaries } from '@commerce/core';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleEvent } from '../../apps/worker/dist/handle.js';
import { relayEvents, type EventJob } from '../../apps/worker/dist/relay.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
/** A London store, so the clocks change twice in its data. */
let store: string;
let other: string;
let products: string[];

const DAY = 24 * 60 * 60 * 1000;
const SUMMARIES = [
  'customers.new',
  'sales.options',
  'sales.orders',
  'sales.product-details',
  'sales.products',
  'sales.variants',
];
const warnings: string[] = [];
const errors: string[] = [];
const log = {
  log: () => undefined,
  warn: (line: string) => warnings.push(line),
  error: (line: string) => errors.push(line),
};
const summaries = () => new Summaries(platform.db, platform.everyStore, platform.modules, log);
/** The worker's clock: each test that lets a night pass moves it on a day. */
let clock = new Date();
const nightPasses = () => (clock = new Date(clock.getTime() + DAY));

/** The same numbers every run: nothing here depends on chance. */
function numbers(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** The moments the clocks changed in a zone over the last days. */
function clockChanges(zone: string, days: number): Date[] {
  const changes: Date[] = [];
  for (let ago = days; ago > 0; ago--) {
    const day = dateIn(new Date(Date.now() - ago * DAY), zone);
    const start = startOf(day, zone);
    const next = new Date(start.getTime() + 25 * 60 * 60 * 1000);
    if (offsetAt(start, zone) !== offsetAt(next, zone)) changes.push(start);
  }
  return changes;
}

const CITIES: [string, string | null][] = [
  ['GB', 'London'],
  ['GB', ' london'],
  ['GB', 'Manchester'],
  ['AE', 'Dubai'],
  ['AE', 'dubai '],
  ['AE', 'Abu Dhabi'],
  ['SA', 'Riyadh'],
  ['KW', null],
];
const STATUSES = ['delivered', 'delivered', 'delivered', 'delivered', 'shipped', 'confirmed', 'new', 'cancelled'];

/** About fourteen months of a shop: customers, six products, a few orders a day, some on the nights the clocks change. */
async function fill(storeId: string, zone: string, seed: number): Promise<string[]> {
  const next = numbers(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const now = Date.now();
  const first = now - 420 * DAY;
  const goods = Array.from({ length: 6 }, () => randomUUID());
  // Thing 0 in two colours and two sizes; Thing 1 in "colour" "red" and Green, written so that its red is Thing 0's Red;
  // the rest sold as they are.
  const choice = (option: string, value: string) => ({ option: { en: option }, value: { en: value } });
  const kindsOf: { id: string; choices: { option: { en: string }; value: { en: string } }[] }[][] = goods.map((_, i) =>
    i === 0
      ? ['Red', 'Blue'].flatMap((colour) =>
          ['S', 'M'].map((size) => ({ id: randomUUID(), choices: [choice('Colour', colour), choice('Size', size)] })),
        )
      : i === 1
        ? ['red', 'Green'].map((colour) => ({ id: randomUUID(), choices: [choice('colour ', colour)] }))
        : [{ id: randomUUID(), choices: [] }],
  );
  const people = Array.from({ length: 90 }, (_, i) => {
    const [country, city] = CITIES[i % CITIES.length]!;
    return { id: randomUUID(), country, city, at: new Date(first + next() * (now - first - 60_000)) };
  });
  const moments: Date[] = [];
  for (let at = first; at < now - 60_000; at += next() * 0.5 * DAY) moments.push(new Date(at));
  // Around each change of the clocks, and on the edges of those days.
  for (const change of clockChanges(zone, 415)) {
    for (const by of [-1, 0, 30, 59, 60, 61, 90, 119, 120, 121].map((minutes) => minutes * 60_000)) {
      moments.push(new Date(change.getTime() + by));
    }
    moments.push(new Date(change.getTime() + DAY - 1000), new Date(change.getTime() + DAY + 1000));
  }
  // Today, so far.
  moments.push(new Date(now - 30_000), startOf(dateIn(new Date(now), zone), zone));
  await platform.db.inStore(storeId, async (tx) => {
    for (const [i, id] of goods.entries()) {
      await tx.execute(sql`insert into products (id, store_id, slug, title, description, price, status)
        values (${id}, ${storeId}, ${`thing-${i}`}, ${JSON.stringify({ en: `Thing ${i}` })}::jsonb, '{}'::jsonb, 100, 'active')`);
      for (const [position, kind] of kindsOf[i]!.entries()) {
        const title = { en: kind.choices.map((each) => each.value.en).join(' / ') };
        const values = kind.choices.map(() => randomUUID());
        await tx.execute(sql`insert into variants (id, store_id, product_id, "values", title, position)
          values (${kind.id}, ${storeId}, ${id}, ${`{${values.join(',')}}`}::uuid[], ${JSON.stringify(kind.choices.length ? title : {})}::jsonb, ${position + 1})`);
      }
    }
    await tx.execute(
      sql`insert into customers (id, store_id, name, country, city, created_at) values ${sql.join(
        people.map(
          (each, i) =>
            sql`(${each.id}, ${storeId}, ${`Buyer ${i}`}, ${each.country}, ${each.city}, ${each.at.toISOString()})`,
        ),
        sql`, `,
      )}`,
    );
    const orderRows = [];
    const lineRows = [];
    for (const [i, at] of moments.entries()) {
      const id = randomUUID();
      const chosen = [...goods].sort(() => next() - 0.5).slice(0, 1 + Math.floor(next() * 3));
      let total = 1500; // Delivery: an order's total is more than its lines.
      for (const product of chosen) {
        const price = 500 + Math.floor(next() * 4500);
        const quantity = 1 + Math.floor(next() * 3);
        total += price * quantity;
        // Renamed halfway: each product shows the name of its latest order.
        const name = `Thing ${goods.indexOf(product)}${at.getTime() > now - 200 * DAY ? ' (new)' : ''}`;
        const kind = pick(kindsOf[goods.indexOf(product)]!);
        const variantTitle = kind.choices.length
          ? JSON.stringify({ en: kind.choices.map((each) => each.value.en).join(' / ') })
          : null;
        lineRows.push(
          sql`(${storeId}, ${id}, ${product}, ${kind.id}, ${JSON.stringify({ en: name })}::jsonb, ${variantTitle}::jsonb,
               ${JSON.stringify(kind.choices)}::jsonb, ${price}, ${quantity})`,
        );
      }
      const buyer = pick(people);
      orderRows.push(
        sql`(${id}, ${storeId}, ${1000 + i}, ${buyer.id}, ${pick(STATUSES)}, ${next() < 0.5 ? 'card' : 'cash_on_delivery'},
             'AED', ${total}, ${at.toISOString()})`,
      );
    }
    for (let start = 0; start < orderRows.length; start += 500) {
      await tx.execute(sql`insert into orders (id, store_id, number, customer_id, status, payment_method, currency, total,
        placed_at) values ${sql.join(orderRows.slice(start, start + 500), sql`, `)}`);
    }
    for (let start = 0; start < lineRows.length; start += 500) {
      await tx.execute(sql`insert into order_lines (store_id, order_id, product_id, variant_id, title, variant_title,
        choices, unit_price, quantity)
        values ${sql.join(lineRows.slice(start, start + 500), sql`, `)}`);
    }
  });
  return goods;
}

/** What the worker does with events: hands them on, and runs each job, in the order given. */
async function events(): Promise<EventJob[]> {
  const jobs: EventJob[] = [];
  const queue = {
    addBulk: (batch: { data: EventJob }[]) => {
      jobs.push(...batch.map((job) => job.data));
      return Promise.resolve([]);
    },
  };
  while ((await relayEvents(platform.everyStore, queue as never, platform.modules)) > 0);
  return jobs;
}
const run = async (jobs: EventJob[]) => {
  for (const job of jobs) await handleEvent(platform.db, platform.modules, platform.files, job);
};

/** Every figure, breakdown and report a person can ask for, over periods that cross both changes of the clocks. */
function questions(storeId: string): string[] {
  const zone = 'Europe/London';
  const day = (at: Date) => label(dateIn(at, zone), 'day');
  const changes = clockChanges(zone, 415);
  const periods = [
    'period=7d',
    'period=30d&compare=last-year',
    'period=90d',
    'period=month',
    'period=last-month',
    'period=year',
    'period=12m',
    ...changes.map(
      (change) =>
        `period=custom&from=${day(new Date(change.getTime() - 3 * DAY))}&to=${day(new Date(change.getTime() + 2 * DAY))}`,
    ),
    `period=custom&from=${day(new Date(Date.now() - 430 * DAY))}&to=${day(new Date())}&compare=none`,
  ];
  const [one, two] = products;
  const filters = [
    '',
    'filter=customers.country:AE',
    'filter=customers.city:London',
    'filter=customers.country:GB,SA&filter=sales.payment:card',
    `filter=catalog.product:${one}`,
    `filter=catalog.product:${one},${two}`,
    `filter=catalog.product:${two}&filter=customers.city:dubai`,
  ];
  const at = `/stores/${storeId}`;
  const asked: string[] = [];
  for (const period of periods) {
    for (const filter of filters) {
      const both = [period, filter].filter(Boolean).join('&');
      asked.push(`${at}/figures?${both}&points=sales.sales,sales.orders,sales.average,customers.new`);
      asked.push(
        `${at}/breakdowns?id=sales.products&${both}`,
        `${at}/breakdowns?id=sales.countries&${both}&limit=3`,
        `${at}/breakdowns?id=sales.variants&${both}`,
      );
    }
  }
  // Reports read the same sums as figures: three periods are enough for every group.
  for (const period of [periods[1]!, periods[7]!, periods.at(-1)!]) {
    for (const filter of filters) {
      for (const group of [
        'day',
        'week',
        'month',
        'product',
        'variant',
        'option',
        'country',
        'city',
        'payment',
        'status',
        'customer',
      ]) {
        asked.push(`${at}/reports/sales.sales?${[period, filter].filter(Boolean).join('&')}&group=${group}`);
      }
    }
    for (const filter of ['', 'filter=customers.country:GB', 'filter=customers.city:Dubai']) {
      for (const group of ['day', 'week', 'month', 'country', 'city']) {
        asked.push(`${at}/reports/customers.new?${[period, filter].filter(Boolean).join('&')}&group=${group}`);
      }
    }
  }
  return asked;
}

/** An answer without the moment it was asked, which moves on between two questions. */
const steady = (body: Record<string, unknown>) => {
  const { to: _to, earlierTo: _earlierTo, ...rest } = body;
  return rest;
};

async function answers(storeId: string): Promise<Map<string, unknown>> {
  const all = new Map<string, unknown>();
  for (const path of questions(storeId)) {
    const reply = await admin('GET', path);
    expect(reply.status, path).toBe(200);
    all.set(path, steady(reply.body));
  }
  return all;
}

/** The answers from the records alone: a summary being built is not read. */
async function fromRecords(storeId: string): Promise<Map<string, unknown>> {
  const kept = await platform.adminQuery(
    `select summary, through::text from summary_states where store_id = '${storeId}'`,
  );
  await platform.adminQuery(`update summary_states set through = null where store_id = '${storeId}'`);
  try {
    return await answers(storeId);
  } finally {
    for (const row of kept) {
      await platform.adminQuery(
        `update summary_states set through = '${String(row['through'])}' where store_id = '${storeId}' and summary = '${String(row['summary'])}'`,
      );
    }
  }
}

function same(got: Map<string, unknown>, wanted: Map<string, unknown>) {
  expect(got.size).toBe(wanted.size);
  for (const [path, body] of wanted) expect(got.get(path), path).toEqual(body);
}

const states = (storeId: string) =>
  platform.adminQuery(
    `select summary, zone, through::text as through from summary_states where store_id = '${storeId}' order by summary`,
  );

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  const made = await admin('POST', '/stores', {
    slug: 'summaries',
    name: 'Summaries store',
    country: 'GB',
    timeZone: 'Europe/London',
    currency: 'AED',
    languages: ['en'],
    brand: { logoUrl: null, color: '#222222', tagline: {} },
  });
  store = made.body.id;
  other = (
    await admin('POST', '/stores', {
      slug: 'summaries-other',
      name: 'Other',
      country: 'AE',
      currency: 'AED',
      languages: ['en'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    })
  ).body.id;
  products = await fill(store, 'Europe/London', 7);
  await fill(other, 'Asia/Dubai', 11);
}, 120_000);
afterAll(() => platform?.stop());

describe('summaries', () => {
  it('give every figure, breakdown and report the same numbers as the orders do', async () => {
    const before = await answers(store);
    await summaries().round(clock);
    expect(errors).toEqual([]);
    const today = label(dateIn(clock, 'Europe/London'), 'day');
    expect(await states(store)).toEqual(
      SUMMARIES.map((summary) => ({ summary, zone: 'Europe/London', through: today })),
    );
    const [rows] = await platform.adminQuery(`select count(*)::int as n from sales_days where store_id = '${store}'`);
    expect(rows!['n']).toBeGreaterThan(300);
    // Thing 0's four variants and Thing 1's two; Red is one value across both, however each wrote it.
    const [variants] = await platform.adminQuery(
      `select count(distinct variant_id)::int as n from sales_variant_days where store_id = '${store}'`,
    );
    expect(variants!['n']).toBe(10);
    const keys = await platform.adminQuery(
      `select distinct replace(key, chr(31), ': ') as key from sales_option_days where store_id = '${store}' order by 1`,
    );
    expect(keys.map((row) => row['key'])).toEqual([
      'colour: blue',
      'colour: green',
      'colour: red',
      'size: m',
      'size: s',
    ]);
    same(await answers(store), before);
  }, 300_000);

  it('are what the figures read for the days that are over, and are fixed by the nightly check', async () => {
    const path = `/stores/${store}/figures?period=30d&ids=sales.orders`;
    const orders = async () => (await admin('GET', path)).body.figures[0].value as number;
    const counted = await orders();
    // Written straight into the table, with no event: only the nightly check can notice.
    const day = new Date(Date.now() - 3 * DAY);
    await platform.db.inStore(store, async (tx) => {
      const [buyer] = (await tx.execute<{ id: string }>(sql`select id from customers limit 1`)).rows;
      await tx.execute(sql`insert into orders (store_id, number, customer_id, status, payment_method, currency, total,
        placed_at) values (${store}, 99001, ${buyer!.id}, 'delivered', 'card', 'AED', 5000, ${day.toISOString()})`);
    });
    expect(await orders()).toBe(counted);
    await summaries().round(nightPasses());
    expect(warnings).toEqual([
      `summary sales.orders of store ${store}: ${label(dateIn(day, 'Europe/London'), 'day')} differed from the records and was fixed`,
    ]);
    expect(await orders()).toBe(counted + 1);
    same(await answers(store), await fromRecords(store));
  }, 300_000);

  it('work a day out again when an order moves, however often and in whatever order the events come', async () => {
    warnings.length = 0;
    const [old] = await platform.adminQuery(
      `select id from orders where store_id = '${store}' and status = 'new' and placed_at < now() - interval '40 days'
       order by placed_at limit 1`,
    );
    const [newer] = await platform.adminQuery(
      `select id from orders where store_id = '${store}' and status = 'confirmed' and placed_at < now() - interval '2 days'
       order by placed_at desc limit 1`,
    );
    expect(
      (await admin('POST', `/stores/${store}/orders/${String(old!['id'])}/move`, { status: 'cancelled' })).status,
    ).toBe(200);
    expect(
      (await admin('POST', `/stores/${store}/orders/${String(newer!['id'])}/move`, { status: 'shipped' })).status,
    ).toBe(200);
    const jobs = await events();
    expect(
      jobs
        .filter((job) => job.storeId === store && job.subscription.startsWith('summaries.'))
        .map((job) => job.subscription),
    ).toEqual(
      [1, 2].flatMap(() => [
        'summaries.sales.orders.order.moved',
        'summaries.sales.products.order.moved',
        'summaries.sales.product-details.order.moved',
        'summaries.sales.variants.order.moved',
        'summaries.sales.options.order.moved',
      ]),
    );
    // Twice, and the second time backwards.
    await run(jobs);
    await run([...jobs].reverse());
    const marked = await platform.adminQuery(
      `select summary from summary_changes where store_id = '${store}' order by 1`,
    );
    expect(marked.map((row) => row['summary'])).toEqual(
      ['sales.options', 'sales.orders', 'sales.product-details', 'sales.products', 'sales.variants'].flatMap(
        (summary) => [summary, summary],
      ),
    );
    await summaries().round(clock);
    expect(await platform.adminQuery(`select * from summary_changes where store_id = '${store}'`)).toEqual([]);
    expect(warnings).toEqual([]);
    same(await answers(store), await fromRecords(store));
  }, 300_000);

  it('are built again on the store’s new clock when its time zone changes', async () => {
    const before = await fromRecords(store);
    expect((await admin('PATCH', `/stores/${store}`, { timeZone: 'Asia/Dubai' })).status).toBe(200);
    // Until they are built again, the figures read the orders.
    const dubai = await answers(store);
    expect(dubai).not.toEqual(before);
    await summaries().round(clock);
    expect(await states(store)).toEqual(
      SUMMARIES.map((summary) => ({ summary, zone: 'Asia/Dubai', through: label(dateIn(clock, 'Asia/Dubai'), 'day') })),
    );
    same(await answers(store), dubai);
    same(await fromRecords(store), dubai);
    expect((await admin('PATCH', `/stores/${store}`, { timeZone: 'Europe/London' })).status).toBe(200);
    await summaries().round(clock);
    same(await answers(store), before);
  }, 600_000);

  it('keep each store’s sums to itself', async () => {
    const mine = await platform.db.inStore(
      store,
      async (tx) =>
        (
          await tx.execute<{ other: number }>(sql`select count(*) filter (where store_id <> ${store})::int as other,
        count(*)::int as total from sales_days`)
        ).rows[0]!,
    );
    expect(mine.other).toBe(0);
    // The other store's figures are its own, from its own summaries.
    expect(await states(other)).toHaveLength(SUMMARIES.length);
    const path = `/stores/${other}/figures?period=12m&ids=sales.sales`;
    const kept = steady((await admin('GET', path)).body);
    await platform.adminQuery(`update summary_states set through = null where store_id = '${other}'`);
    expect(steady((await admin('GET', path)).body)).toEqual(kept);
    await summaries().round(clock);
    // The worker's own login sees which stores need work, never their sums.
    const refused = await platform.everyStore
      .shared((tx) => tx.execute(sql`select * from sales_days limit 1`))
      .catch((error: Error) => error);
    expect(String((refused as Error).cause)).toMatch(/permission denied/);
  }, 120_000);
});
