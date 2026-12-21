import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Connectors, type StoreTx } from '@commerce/core';
import type { Type } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sampleCourier } from '../../examples/remote-courier/server.js';
import type * as Customers from '../../modules/dist/customers/public.js';
import type * as Orders from '../../modules/dist/sales/server/orders.service.js';
import type * as TestPayments from '../../modules/dist/test-services/server/payments.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let demo: string;
let other: string;

const built = async <T>(file: string) =>
  (await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, '../../modules/dist', file)).href)) as T;

const newStore = (slug: string) => ({
  slug,
  name: slug,
  country: 'KW',
  currency: 'KWD',
  languages: ['en'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
});

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  demo = (await admin('GET', '/me')).body.stores[0].id;
  other = (await admin('POST', '/stores', newStore('other'))).body.id;
});
afterAll(() => platform?.stop());

describe('app settings', () => {
  it('show what an app declares, with its defaults', async () => {
    const apps = (await admin('GET', `/stores/${demo}/apps`)).body;
    expect(apps.find((app: { id: string }) => app.id === 'sales').hasSettings).toBe(true);
    expect(apps.find((app: { id: string }) => app.id === 'catalog').hasSettings).toBe(false);
    const { status, body } = await admin('GET', `/stores/${demo}/apps/sales/settings`);
    expect(status).toBe(200);
    expect(body.fields[0]).toMatchObject({ key: 'firstNumber', kind: 'number', default: 1001 });
    expect(body.values).toEqual({ firstNumber: 1001 });
    expect((await admin('GET', `/stores/${demo}/apps/catalog/settings`)).status).toBe(404);
  });

  it('accept only what is declared, and say what is wrong', async () => {
    const wrong = await admin('PUT', `/stores/${demo}/apps/sales/settings`, { firstNumber: 0, colour: 'red' });
    expect(wrong.status).toBe(422);
    expect(Object.keys(wrong.body.error.fields).sort()).toEqual(['colour', 'firstNumber']);
  });

  it("are used by the app: a new store's first order takes the number set", async () => {
    const store = (await admin('POST', '/stores', newStore('numbers'))).body.id;
    const saved = await admin('PUT', `/stores/${store}/apps/sales/settings`, { firstNumber: 5000 });
    expect(saved.body.values).toEqual({ firstNumber: 5000 });

    const product = (
      await admin('POST', `/stores/${store}/products`, {
        title: { en: 'Cup' },
        description: {},
        price: 1500,
        status: 'active',
        imageUrl: null,
      })
    ).body;
    const { customers } = await built<typeof Customers>('customers/public.js');
    const { OrdersService } = await built<typeof Orders>('sales/server/orders.service.js');
    const orders = platform.app.get(OrdersService as Type<Orders.OrdersService>, { strict: false });
    const order = await platform.db.inStore(store, async (tx: StoreTx) => {
      const [customer] = await tx.insert(customers).values({ storeId: store, name: 'Sara', country: 'KW' }).returning();
      return orders.place(tx, {
        customerId: customer!.id,
        paymentMethod: 'card',
        lines: [{ productId: product.id, quantity: 1 }],
      });
    });
    expect(order.number).toBe(5000);

    const [entry] = (await admin('GET', `/stores/${store}/activity`)).body.items.filter(
      (each: { action: string }) => each.action === 'settings.changed',
    );
    expect(entry).toMatchObject({ subject: 'Sales', details: { firstNumber: { from: null, to: 5000 } } });
  });

  it('are kept apart per store, and closed to people of other stores', async () => {
    await admin('PUT', `/stores/${demo}/apps/sales/settings`, { firstNumber: 7000 });
    expect((await admin('GET', `/stores/${other}/apps/sales/settings`)).body.values).toEqual({ firstNumber: 1001 });
    const stranger = platform.as('stranger@example.com');
    expect((await stranger('GET', `/stores/${demo}/apps/sales/settings`)).status).toBe(404);
    expect((await stranger('PUT', `/stores/${demo}/apps/sales/settings`, { firstNumber: 1 })).status).toBe(404);
  });
});

describe('outside services', () => {
  const services = async (store: string, kind: string) =>
    (await admin('GET', `/stores/${store}/connectors?kind=${kind}`)).body as {
      id: string;
      enabled: boolean;
      ready: boolean;
      test: boolean;
      settings: { values: Record<string, unknown>; secrets: Record<string, boolean> };
    }[];

  it("are offered by the store's apps: the demo has the test courier on and the card waiting for a key", async () => {
    expect(await services(demo, 'courier')).toMatchObject([{ id: 'test-courier', enabled: true, ready: true }]);
    expect(await services(demo, 'payment')).toMatchObject([
      { id: 'test-card', enabled: false, ready: false, test: true },
    ]);
    // The other store has no app that brings any.
    expect(await services(other, 'payment')).toEqual([]);
    expect((await admin('PUT', `/stores/${other}/connectors/test-card`, { enabled: true })).status).toBe(403);
  });

  it('switch on only once set up, and save only a key the service accepts', async () => {
    const early = await admin('PUT', `/stores/${demo}/connectors/test-card`, { enabled: true });
    expect([early.status, early.body.error.code]).toEqual([409, 'SERVICE_NOT_READY']);

    const refused = await admin('PUT', `/stores/${demo}/connectors/test-card/settings`, { key: 'live_123' });
    expect([refused.status, refused.body.error.fields]).toEqual([422, { key: 'A test key starts with test_' }]);
    expect((await services(demo, 'payment'))[0]!.settings.secrets).toEqual({ key: false });

    const saved = await admin('PUT', `/stores/${demo}/connectors/test-card/settings`, { key: 'test_secret_42' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      ready: true,
      settings: { secrets: { key: true }, values: { outcome: 'paid' } },
    });
    expect(JSON.stringify(saved.body)).not.toContain('test_secret_42');

    const [row] = await platform.adminQuery(`select secrets::text from settings where owner = 'connector:test-card'`);
    expect(row!['secrets']).not.toContain('test_secret_42');
    const log = JSON.stringify((await admin('GET', `/stores/${demo}/activity`)).body);
    expect(log).toContain('connector.settings_changed');
    expect(log).not.toContain('test_secret_42');

    const on = await admin('PUT', `/stores/${demo}/connectors/test-card`, { enabled: true });
    expect(on.body).toMatchObject({ id: 'test-card', enabled: true });
  });

  it('come ready to use, with the key in place, without the caller ever holding it', async () => {
    const connectors = platform.app.get(Connectors);
    const [card, ...more] = await connectors.use(demo, 'payment', { currency: 'AED', country: 'AE' });
    expect(more).toEqual([]);
    const started = await card!.start({
      reference: '1042',
      amount: { amount: 8900, currency: 'AED' },
      returnUrl: 'https://shop.test/thanks',
      idempotencyKey: 'order-1042',
    });
    expect(started.redirectUrl).toBe(`https://shop.test/thanks?payment=${started.id}`);
    expect(await card!.status(started.id)).toBe('paid');

    const { signTestWebhook } = await built<typeof TestPayments>('test-services/server/payments.js');
    const body = JSON.stringify({ id: started.id, state: 'paid' });
    const signed = { 'x-test-signature': signTestWebhook(body, 'test_secret_42') };
    expect(await card!.webhook({ headers: signed, body })).toEqual({ id: started.id, state: 'paid' });
    expect(await card!.webhook({ headers: { 'x-test-signature': signTestWebhook(body, 'test_wrong') }, body })).toBe(
      null,
    );
    expect(await connectors.use(other, 'payment')).toEqual([]);
  });

  it('keep the order a store puts them in, and accept only a full list', async () => {
    const wrong = await admin('PUT', `/stores/${demo}/connectors`, { kind: 'payment', ids: [] });
    expect(wrong.status).toBe(422);
    const right = await admin('PUT', `/stores/${demo}/connectors`, { kind: 'payment', ids: ['test-card'] });
    expect(right.body.map((each: { id: string }) => each.id)).toEqual(['test-card']);
  });

  it('stop with their app, and come back as they were', async () => {
    await admin('PUT', `/stores/${demo}/apps/test-services`, { enabled: false });
    expect(await services(demo, 'payment')).toEqual([]);
    expect(await platform.app.get(Connectors).use(demo, 'payment')).toEqual([]);
    await admin('PUT', `/stores/${demo}/apps/test-services`, { enabled: true });
    expect(await services(demo, 'payment')).toMatchObject([{ id: 'test-card', enabled: true, ready: true }]);
  });

  it("keep each store's settings to itself", async () => {
    await admin('PUT', `/stores/${other}/apps/test-services`, { enabled: true });
    expect(await services(other, 'payment')).toMatchObject([
      { id: 'test-card', enabled: false, ready: false, settings: { secrets: { key: false } } },
    ]);
    const stranger = platform.as('stranger@example.com');
    expect((await stranger('GET', `/stores/${demo}/connectors?kind=payment`)).status).toBe(404);
  });
});

describe("a store's own services", () => {
  const cash = {
    template: 'pay-offline',
    name: { en: 'Cash on delivery', ar: '' },
    settings: { instructionsEn: 'Pay the driver in cash.', countries: [{ country: 'AE' }], maxAmount: 100000 },
  };

  it('are offered as templates by the apps that are on', async () => {
    const templates = (await admin('GET', `/stores/${demo}/connectors/templates?kind=courier`)).body;
    expect(templates).toMatchObject([{ id: 'delivery-prices', app: 'own-services' }]);
    expect(templates[0].fields[0]).toMatchObject({ key: 'rates', kind: 'list', columns: expect.any(Array) });
  });

  it('are made from a form, checked like any setting, and then work like any other service', async () => {
    const wrong = await admin('POST', `/stores/${demo}/connectors`, {
      template: 'delivery-prices',
      name: { en: '', ar: '' },
      settings: { rates: [{ country: 'AE' }], trackingLink: 'https://x.test/' },
    });
    expect(wrong.status).toBe(422);
    expect(Object.keys(wrong.body.error.fields)).toContain('name.en');

    const made = await admin('POST', `/stores/${demo}/connectors`, cash);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      own: true,
      enabled: false,
      ready: true,
      name: { en: 'Cash on delivery', ar: 'Cash on delivery' },
    });
    expect(made.body.id).toMatch(/^own-/);
    await admin('PUT', `/stores/${demo}/connectors/${made.body.id}`, { enabled: true });

    const connectors = platform.app.get(Connectors);
    const ids = async (where: object) =>
      (await connectors.use(demo, 'payment', where)).map((each) => (each as { id: string }).id);
    expect(await ids({ country: 'AE', amount: { amount: 8900, currency: 'AED' } })).toContain(made.body.id);
    expect(await ids({ country: 'KW' })).not.toContain(made.body.id);
    expect(await ids({ country: 'AE', amount: { amount: 900000, currency: 'AED' } })).not.toContain(made.body.id);
    const offered = await connectors.use(demo, 'payment', { country: 'AE' });
    const own = offered.find((each) => (each as { id: string }).id === made.body.id);
    expect(own?.instructions?.('en')).toBe('Pay the driver in cash.');
  });

  it('can be renamed and removed by the store, unlike the ones apps bring', async () => {
    const list = await admin('GET', `/stores/${demo}/connectors?kind=payment`);
    const own = list.body.find((each: { own: boolean }) => each.own);
    const renamed = await admin('PUT', `/stores/${demo}/connectors/${own.id}`, { name: { en: 'Cash', ar: 'نقداً' } });
    expect(renamed.body.name).toEqual({ en: 'Cash', ar: 'نقداً' });
    expect((await admin('PUT', `/stores/${demo}/connectors/test-card`, { name: { en: 'x', ar: 'x' } })).status).toBe(
      409,
    );
    expect((await admin('DELETE', `/stores/${demo}/connectors/test-card`)).status).toBe(409);

    expect((await admin('DELETE', `/stores/${demo}/connectors/${own.id}`)).status).toBe(204);
    expect(
      (await admin('GET', `/stores/${demo}/connectors?kind=payment`)).body.map((each: { id: string }) => each.id),
    ).not.toContain(own.id);
    const left = await platform.adminQuery(
      `select count(*)::int as n from settings where owner = 'connector:${own.id}'`,
    );
    expect(left[0]!['n']).toBe(0);
    const actions = (await admin('GET', `/stores/${demo}/activity`)).body.items.map(
      (each: { action: string }) => each.action,
    );
    expect(actions).toEqual(expect.arrayContaining(['connector.added', 'connector.renamed', 'connector.removed']));
  });

  it('belong to their store only', async () => {
    const mine = (await admin('POST', `/stores/${demo}/connectors`, cash)).body;
    expect((await admin('PUT', `/stores/${other}/connectors/${mine.id}`, { enabled: true })).status).toBe(404);
    expect((await admin('DELETE', `/stores/${other}/connectors/${mine.id}`)).status).toBe(404);
    expect(
      (await admin('GET', `/stores/${other}/connectors?kind=payment`)).body.map((each: { id: string }) => each.id),
    ).not.toContain(mine.id);
  });
});

describe("services on a developer's own server", () => {
  /** The example from examples/remote-courier, with the keys its developer was given. */
  const keys = new Map<string, string>();
  let courier: Server;
  let address: string;
  /** Answers /manifest with something that is not a service. */
  let wrong: Server;
  let wrongAddress: string;
  const listening = async (server: Server) => {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  beforeAll(async () => {
    courier = sampleCourier((service) => keys.get(service));
    address = await listening(courier);
    wrong = createServer((_request, response) => response.end(JSON.stringify({ kind: 'courier' })));
    wrongAddress = await listening(wrong);
  });
  afterAll(() => {
    courier?.close();
    wrong?.close();
  });

  it('are connected by their address, which must answer with what they are', async () => {
    const asPayment = await admin('POST', `/stores/${demo}/connectors/remote`, { kind: 'payment', url: address });
    expect(asPayment.status).toBe(422);
    expect(asPayment.body.error.fields.url).toBe('This is a delivery service, not a payment service');
    const notAService = await admin('POST', `/stores/${demo}/connectors/remote`, {
      kind: 'courier',
      url: wrongAddress,
    });
    expect(notAService.body.error.fields.url).toMatch(/^Its \/manifest is not in the expected shape \(name\)/);
    courier.close();
    const closed = await admin('POST', `/stores/${demo}/connectors/remote`, { kind: 'courier', url: address });
    expect(closed.body.error.fields.url).toBe('This address could not be reached');
    courier = sampleCourier((service) => keys.get(service));
    await new Promise<void>((done) => courier.listen(Number(new URL(address).port), '127.0.0.1', done));
  });

  it('get a signing key once, and work only when their developer has it', async () => {
    const made = await admin('POST', `/stores/${demo}/connectors/remote`, { kind: 'courier', url: `${address}/` });
    expect(made.status).toBe(201);
    const { service, signingKey } = made.body;
    expect(signingKey).toMatch(/^sk_/);
    expect(service).toMatchObject({
      own: true,
      app: null,
      remote: { url: address },
      enabled: false,
      ready: false,
      name: { en: 'Sample couriers', ar: 'شركة الشحن النموذجية' },
    });
    expect(service.settings.fields.map((field: { key: string }) => field.key)).toEqual(['account', 'nextDay']);
    const listed = (await admin('GET', `/stores/${demo}/connectors?kind=courier`)).body;
    expect(JSON.stringify(listed)).not.toContain(signingKey);
    const stored = await platform.adminQuery(`select signing_key from own_connectors where url = '${address}'`);
    expect(stored[0]!['signing_key']).not.toContain(signingKey);

    const unknown = await admin('POST', `/stores/${demo}/connectors/${service.id}/check`);
    expect(unknown.status).toBe(502);
    expect(unknown.body.error.message).toBe(
      'Sample couriers did not answer as expected: it refused our signature, so give its developer the newest signing key.',
    );
    keys.set(service.id, signingKey);
    expect((await admin('POST', `/stores/${demo}/connectors/${service.id}/check`)).status).toBe(200);

    const refused = await admin('PUT', `/stores/${demo}/connectors/${service.id}/settings`, { account: '1234' });
    expect(refused.status).toBe(422);
    expect(refused.body.error.fields).toEqual({ account: 'Use your account number with us, such as ACC-1234' });
    const saved = await admin('PUT', `/stores/${demo}/connectors/${service.id}/settings`, {
      account: 'ACC-1',
      nextDay: true,
    });
    expect(saved.body.ready).toBe(true);
    expect((await admin('PUT', `/stores/${demo}/connectors/${service.id}`, { enabled: true })).body.enabled).toBe(true);

    const connectors = platform.app.get(Connectors);
    const ready = (await connectors.use(demo, 'courier', { country: 'AE' })).find(
      (each) => (each as { id: string }).id === service.id,
    )!;
    const shipment = {
      from: { country: 'AE', city: 'Dubai', lines: ['Warehouse 1'] },
      to: { country: 'AE', city: 'Abu Dhabi', lines: ['Villa 2'] },
      parcels: [{ weightGrams: 2500 }],
      value: { amount: 20000, currency: 'AED' },
    };
    expect(await ready.rates(shipment)).toEqual([
      {
        service: 'standard',
        name: { en: 'Standard', ar: 'عادي' },
        price: { amount: 1900, currency: 'AED' },
        days: { min: 2, max: 3 },
      },
      {
        service: 'next-day',
        name: { en: 'Next day', ar: 'اليوم التالي' },
        price: { amount: 3800, currency: 'AED' },
        days: { min: 1, max: 1 },
      },
    ]);
    const tracked = await ready.track!('AB 12');
    expect(tracked.state).toBe('in_transit');
    expect(tracked.events[0]!.at).toBeInstanceOf(Date);
    expect(ready.trackingLink!('AB 12')).toBe('https://track.example.com/AB%2012');
    expect(
      (await connectors.use(demo, 'courier', { country: 'GB' })).map((each) => (each as { id: string }).id),
    ).not.toContain(service.id);

    const renewed = await admin('POST', `/stores/${demo}/connectors/${service.id}/key`);
    expect(renewed.body.signingKey).not.toBe(signingKey);
    // Its developer still has the old key, so calls signed with the new one are refused.
    const renewedReady = (await connectors.use(demo, 'courier', { country: 'AE' })).find(
      (each) => (each as { id: string }).id === service.id,
    )!;
    await expect(renewedReady.rates(shipment)).rejects.toMatchObject({ status: 502 });
    keys.set(service.id, renewed.body.signingKey);
    expect((await admin('POST', `/stores/${demo}/connectors/${service.id}/check`)).status).toBe(200);

    const actions = (await admin('GET', `/stores/${demo}/activity`)).body.items.map(
      (each: { action: string }) => each.action,
    );
    expect(actions).toEqual(expect.arrayContaining(['connector.connected', 'connector.key_changed']));
  });

  it('belong to their store only', async () => {
    const mine = (await admin('POST', `/stores/${demo}/connectors/remote`, { kind: 'courier', url: address })).body
      .service;
    for (const [method, path] of [
      ['POST', `/connectors/${mine.id}/check`],
      ['POST', `/connectors/${mine.id}/key`],
      ['PUT', `/connectors/${mine.id}/settings`],
      ['DELETE', `/connectors/${mine.id}`],
    ] as const) {
      expect(
        (await admin(method, `/stores/${other}${path}`, method === 'PUT' ? { account: 'ACC-1' } : undefined)).status,
      ).toBe(404);
    }
    expect(
      (await admin('GET', `/stores/${other}/connectors?kind=courier`)).body.map((each: { id: string }) => each.id),
    ).not.toContain(mine.id);
    expect((await admin('DELETE', `/stores/${demo}/connectors/${mine.id}`)).status).toBe(204);
  });

  it('cannot be checked or given a key when they are not on their own server', async () => {
    expect((await admin('POST', `/stores/${demo}/connectors/test-courier/check`)).status).toBe(409);
    expect((await admin('POST', `/stores/${demo}/connectors/test-courier/key`)).status).toBe(409);
  });
});

describe('services with an API, connected without code', () => {
  /** A courier's API: GET /rates with an X-Api-Key header. */
  let api: Server;
  let address: string;
  let seenKey: string | undefined;
  beforeAll(async () => {
    api = createServer((request, response) => {
      seenKey = request.headers['x-api-key'] as string | undefined;
      if (seenKey !== 'live-key' && seenKey !== 'new-key') return void response.writeHead(401).end('{}');
      const to = new URL(request.url!, 'http://here').searchParams.get('to');
      response.end(JSON.stringify({ quotes: to === 'AE' ? [{ id: 'eco', title: 'Economy', amount: 12.5 }] : [] }));
    });
    await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
    address = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  });
  afterAll(() => api?.close());

  const recipe = () => ({
    kind: 'courier',
    baseUrl: address,
    auth: { type: 'header', header: 'X-Api-Key' },
    steps: {
      rates: {
        method: 'GET',
        path: '/rates?to={{to.country}}',
        answer: { list: 'quotes', price: 'amount', wholeUnits: true, service: 'id', name: 'title' },
      },
    },
  });

  it('are refused until every needed step and the key are there', async () => {
    const noSteps = await admin('POST', `/stores/${demo}/connectors/api`, {
      name: { en: 'Quick', ar: '' },
      recipe: { ...recipe(), steps: {} },
    });
    expect(noSteps.status).toBe(422);
    expect(noSteps.body.error.fields).toEqual({ 'recipe.steps.rates': 'This step is needed' });
    const noKey = await admin('POST', `/stores/${demo}/connectors/api`, {
      name: { en: 'Quick', ar: '' },
      recipe: recipe(),
    });
    expect(noKey.body.error.fields).toEqual({ apiKey: 'Fill this in' });
    expect(
      (await admin('GET', `/stores/${demo}/connectors?kind=courier`)).body.map(
        (each: { name: { en: string } }) => each.name.en,
      ),
    ).not.toContain('Quick');
  });

  it('can be tried step by step before they are added, on made-up data in the store’s currency', async () => {
    const wrongKey = await admin('POST', `/stores/${demo}/connectors/test-step`, {
      recipe: recipe(),
      settings: { apiKey: 'nope' },
      step: 'rates',
    });
    expect(wrongKey.status).toBe(200);
    expect(wrongKey.body).toMatchObject({ problem: 'It answered 401', answer: { status: 401 } });
    expect(wrongKey.body.request.headers['x-api-key']).toBe('••••••');

    const tried = await admin('POST', `/stores/${demo}/connectors/test-step`, {
      recipe: recipe(),
      settings: { apiKey: 'live-key' },
      step: 'rates',
      sample: { country: 'AE' },
    });
    expect(tried.body.problem).toBeUndefined();
    expect(tried.body.request.url).toBe(`${address}/rates?to=AE`);
    expect(tried.body.result).toEqual([
      { service: 'eco', name: { en: 'Economy', ar: 'Economy' }, price: { amount: 1250, currency: 'AED' } },
    ]);
    expect(JSON.stringify(tried.body)).not.toContain('live-key');
  });

  it('then work like any other service, with the key kept and used', async () => {
    const made = await admin('POST', `/stores/${demo}/connectors/api`, {
      name: { en: 'Quick couriers', ar: '' },
      recipe: recipe(),
      settings: { apiKey: 'live-key' },
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      own: true,
      app: null,
      ready: true,
      enabled: false,
      recipe: { kind: 'courier', baseUrl: address },
      settings: { secrets: { apiKey: true } },
    });
    expect(JSON.stringify(made.body)).not.toContain('live-key');
    const id = made.body.id as string;
    await admin('PUT', `/stores/${demo}/connectors/${id}`, { enabled: true });

    const connectors = platform.app.get(Connectors);
    const quick = (await connectors.use(demo, 'courier')).find((each) => (each as { id: string }).id === id)!;
    const shipment = {
      from: { country: 'AE', city: 'Dubai', lines: ['W1'] },
      to: { country: 'AE', city: 'Sharjah', lines: ['V2'] },
      parcels: [{ weightGrams: 800 }],
      value: { amount: 9000, currency: 'AED' },
    };
    expect(await quick.rates(shipment)).toMatchObject([{ service: 'eco', price: { amount: 1250 } }]);
    expect(await quick.rates({ ...shipment, to: { ...shipment.to, country: 'GB' } })).toEqual([]);

    // A test of the saved service uses its saved key when none is typed.
    const saved = await admin('POST', `/stores/${demo}/connectors/test-step`, { id, recipe: recipe(), step: 'rates' });
    expect(saved.body.problem).toBeUndefined();
    expect(seenKey).toBe('live-key');

    const changed = await admin('PUT', `/stores/${demo}/connectors/${id}/steps`, {
      recipe: { ...recipe(), steps: { rates: { ...recipe().steps.rates, path: '/rates?to=AE' } } },
    });
    expect(changed.body.recipe.steps.rates.path).toBe('/rates?to=AE');
    const kind = await admin('PUT', `/stores/${demo}/connectors/${id}/steps`, {
      recipe: {
        ...recipe(),
        kind: 'messaging',
        channel: 'sms',
        steps: { send: { method: 'POST', path: '/s', answer: { id: 'id' } } },
      },
    });
    expect(kind.body.error.fields).toEqual({ 'recipe.kind': 'The kind of a service stays as it is' });
    await admin('PUT', `/stores/${demo}/connectors/${id}/settings`, { apiKey: 'new-key' });
    const fresh = (await connectors.use(demo, 'courier')).find((each) => (each as { id: string }).id === id)!;
    await fresh.rates(shipment);
    expect(seenKey).toBe('new-key');

    const actions = (await admin('GET', `/stores/${demo}/activity`)).body.items.map(
      (each: { action: string }) => each.action,
    );
    expect(actions).toEqual(expect.arrayContaining(['connector.steps_changed']));
    expect((await admin('PUT', `/stores/${demo}/connectors/test-courier/steps`, { recipe: recipe() })).status).toBe(
      409,
    );
  });

  it('belong to their store only', async () => {
    const mine = (
      await admin('POST', `/stores/${demo}/connectors/api`, {
        name: { en: 'Mine', ar: '' },
        recipe: recipe(),
        settings: { apiKey: 'live-key' },
      })
    ).body;
    expect((await admin('PUT', `/stores/${other}/connectors/${mine.id}/steps`, { recipe: recipe() })).status).toBe(404);
    expect(
      (await admin('POST', `/stores/${other}/connectors/test-step`, { id: mine.id, recipe: recipe(), step: 'rates' }))
        .status,
    ).toBe(404);
    expect((await admin('DELETE', `/stores/${other}/connectors/${mine.id}`)).status).toBe(404);
    expect((await admin('DELETE', `/stores/${demo}/connectors/${mine.id}`)).status).toBe(204);
  });
});
