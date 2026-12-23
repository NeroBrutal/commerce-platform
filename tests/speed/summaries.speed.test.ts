import { dateIn, label, Summaries } from '@commerce/core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from '../integration/platform.js';

/**
 * How fast the screens answer over three years of a busy store, with and without summaries (docs/summaries.md):
 * about 330,000 orders, 300 a day, in a database of its own that is removed afterwards. Run it with
 * `npx vitest run --project speed` after `npm run build:server`.
 */

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let store: string;

const DAYS = 3 * 365;
const PER_DAY = 300;
const RUNS = 5;
const ZONE = 'Asia/Dubai';

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  store = (
    await admin('POST', '/stores', {
      slug: 'speed',
      name: 'Speed store',
      country: 'AE',
      currency: 'AED',
      languages: ['en'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    })
  ).body.id;
  const started = Date.now();
  // Written by the database itself: invented people and things, nothing real.
  await platform.adminQuery(`
    insert into products (store_id, slug, title, description, price, status)
    select '${store}', 'thing-' || g, jsonb_build_object('en', 'Thing ' || g), '{}'::jsonb, 1000, 'active'
    from generate_series(1, 60) g;
    insert into variants (store_id, product_id, title, position)
    select store_id, id, '{}'::jsonb, 1 from products where store_id = '${store}';
    insert into customers (store_id, name, country, city, created_at)
    select '${store}', 'Buyer ' || g,
      (array['AE','AE','AE','SA','SA','KW','OM','GB'])[1 + g % 8],
      (array['Dubai','Abu Dhabi','Sharjah','Riyadh','Jeddah','Kuwait City','Muscat','London','Ajman','Al Ain'])[1 + g % 10],
      now() - random() * interval '${DAYS} days'
    from generate_series(1, 20000) g;
    create temporary table buyers as
      select row_number() over () as n, id from customers where store_id = '${store}';
    create temporary table goods as
      select row_number() over () as n, p.id, p.title, v.id as variant_id
      from products p join variants v on v.product_id = p.id where p.store_id = '${store}';
    insert into orders (store_id, number, customer_id, status, payment_method, currency, total, placed_at)
    select '${store}', 1000 + g, b.id,
      (array['delivered','delivered','delivered','delivered','delivered','delivered','shipped','confirmed','new','cancelled'])[1 + g % 10],
      (array['card','cash_on_delivery'])[1 + (g / 7) % 2],
      'AED', 0, now() - (g::float / ${PER_DAY}) * interval '1 day'
    from generate_series(1, ${DAYS * PER_DAY}) g
    join buyers b on b.n = 1 + (g::bigint * 7919) % 20000;
    insert into order_lines (store_id, order_id, product_id, variant_id, title, unit_price, quantity)
    select '${store}', o.id, p.id, p.variant_id, p.title, 500 + (o.number * 37 + k * 11) % 4500, 1 + (o.number + k) % 3
    from orders o
    cross join lateral generate_series(1, 1 + o.number % 3) k
    join goods p on p.n = 1 + (o.number * 13 + k * 17) % 60
    where o.store_id = '${store}';
    update orders o set total = 1500 + l.sum
    from (select order_id, sum(unit_price * quantity) as sum from order_lines where store_id = '${store}' group by 1) l
    where l.order_id = o.id;
    analyze;
  `);
  const [counted] = await platform.adminQuery(
    `select (select count(*) from orders where store_id = '${store}')::int as orders,
            (select count(*) from order_lines where store_id = '${store}')::int as lines`,
  );
  console.log(
    `Filled: ${String(counted!['orders'])} orders, ${String(counted!['lines'])} lines, in ${seconds(started)}`,
  );
}, 1_800_000);
afterAll(() => platform?.stop());

const seconds = (since: number) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

function screens() {
  const today = label(dateIn(new Date(), ZONE), 'day');
  const first = label(dateIn(new Date(Date.now() - (DAYS - 1) * 24 * 60 * 60 * 1000), ZONE), 'day');
  const years = `period=custom&from=${first}&to=${today}`;
  const at = `/stores/${store}`;
  return {
    // What Home asks for, all at once, as the browser does.
    Home: [
      `${at}/figures?${years}&ids=sales.sales,sales.orders,sales.average,sales.waiting`,
      `${at}/figures?${years}&ids=sales.sales&points=sales.sales`,
      `${at}/breakdowns?id=sales.products&${years}`,
      `${at}/breakdowns?id=sales.countries&${years}`,
      `${at}/figures?${years}&ids=customers.new&points=customers.new`,
      `${at}/orders?limit=6`,
    ],
    // A dashboard of the UAE's card sales.
    Dashboard: [
      `${at}/figures?${years}&ids=sales.sales,sales.orders,sales.average&filter=customers.country:AE&filter=sales.payment:card`,
      `${at}/figures?${years}&ids=sales.orders&points=sales.orders&filter=customers.country:AE&filter=sales.payment:card`,
      `${at}/breakdowns?id=sales.products&${years}&limit=5&filter=customers.country:AE&filter=sales.payment:card`,
      `${at}/reports/sales.sales?${years}&group=city&filter=customers.country:AE&filter=sales.payment:card`,
    ],
    'Sales report by month': [`${at}/reports/sales.sales?${years}&group=month`],
  };
}

async function time(paths: string[]): Promise<number[]> {
  const ask = () =>
    Promise.all(
      paths.map(async (path) => {
        const reply = await admin('GET', path);
        expect(reply.status, path).toBe(200);
        return reply.body as unknown;
      }),
    );
  await ask(); // Once to warm up, not counted.
  const runs: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now();
    await ask();
    runs.push(performance.now() - started);
  }
  return runs;
}

const middle = (runs: number[]) => [...runs].sort((a, b) => a - b)[Math.floor(runs.length / 2)]!;

it('answers over three years from summaries much faster, with the same numbers', async () => {
  const asked = screens();
  const answers = async () =>
    Object.fromEntries(
      await Promise.all(
        Object.values(asked)
          .flat()
          .filter((path) => !path.endsWith('/orders?limit=6'))
          .map(async (path) => {
            const {
              to: _to,
              earlierTo: _earlierTo,
              ...body
            } = (await admin('GET', path)).body as Record<string, unknown>;
            return [path, body] as const;
          }),
      ),
    );
  const before: Record<string, number[]> = {};
  for (const [screen, paths] of Object.entries(asked)) before[screen] = await time(paths);
  const fromOrders = await answers();

  const started = Date.now();
  await new Summaries(platform.db, platform.everyStore, platform.modules, { ...console, log: () => undefined }).round();
  await platform.adminQuery('analyze');
  const [kept] = await platform.adminQuery(
    `select (select count(*) from sales_days)::int as orders, (select count(*) from sales_product_days)::int as products,
            (select count(*) from sales_product_detail_days)::int as details,
            (select count(*) from customer_days)::int as customers`,
  );
  console.log(
    `Summaries built in ${seconds(started)}: ${String(kept!['orders'])} order rows, ${String(kept!['products'])} product rows, ${String(kept!['details'])} detailed product rows, ${String(kept!['customers'])} customer rows`,
  );

  const after: Record<string, number[]> = {};
  for (const [screen, paths] of Object.entries(asked)) after[screen] = await time(paths);
  expect(await answers()).toEqual(fromOrders);

  const ms = (value: number) => `${Math.round(value)} ms`;
  const lines = Object.keys(asked).map((screen) => {
    const was = before[screen]!;
    const now = after[screen]!;
    return `${screen.padEnd(22)} ${ms(middle(was)).padStart(8)} → ${ms(middle(now)).padStart(7)}   (${(middle(was) / middle(now)).toFixed(1)}× faster; runs before ${was.map(ms).join(', ')}; after ${now.map(ms).join(', ')})`;
  });
  console.log(`Middle of ${RUNS} runs, from the orders → from summaries:\n${lines.join('\n')}`);
  // Each call on its own, to see where the time goes.
  const calls: string[] = [];
  for (const path of Object.values(asked).flat()) {
    calls.push(`${ms(middle(await time([path]))).padStart(7)}  ${path.replace(`/stores/${store}`, '').slice(0, 150)}`);
  }
  console.log(`Each call from summaries, middle of ${RUNS} runs:\n${calls.join('\n')}`);
}, 1_800_000);
