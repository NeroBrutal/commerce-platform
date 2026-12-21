import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Connectors, type StoreTx } from '@commerce/core';
import type { Type } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
