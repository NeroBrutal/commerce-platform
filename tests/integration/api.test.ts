import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleEvent } from '../../apps/worker/dist/handle.js';
import { relayEvents, type EventJob } from '../../apps/worker/dist/relay.js';
import { ADMIN, anId, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let store: string;
let admin: ReturnType<Platform['as']>;

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  store = `/stores/${(await admin('GET', '/me')).body.stores[0].id}`;
});
afterAll(() => platform?.stop());

const roleId = async (name: string): Promise<string> =>
  (await admin('GET', `${store}/roles`)).body.find((role: { name: string }) => role.name === name).id;

async function addPerson(email: string, role: string) {
  return admin('POST', `${store}/members`, { name: email.split('@')[0], email, roleId: await roleId(role) });
}

describe('signing in', () => {
  it('refuses a missing, foreign, expired or misaddressed token', async () => {
    const tokens = [
      '',
      'nonsense',
      await platform.token(ADMIN.email, {}, { issuer: 'https://elsewhere.test' }),
      await platform.token(ADMIN.email, {}, { audience: 'account' }),
      await platform.token(ADMIN.email, {}, { expires: '-1m' }),
    ];
    for (const token of tokens) {
      expect((await platform.call('GET', '/me', { authorization: `Bearer ${token}` })).status).toBe(401);
    }
  });

  it('never gives a prepared account to an unverified email or a second sign-in', async () => {
    await admin('GET', '/me');
    const attempt = async (claims: object) =>
      platform.call('GET', '/me', { authorization: `Bearer ${await platform.token(ADMIN.email, { ...claims })}` });
    expect((await attempt({ sub: 'someone-else' })).status).toBe(403);
    expect((await attempt({ sub: 'someone-else', email_verified: false })).status).toBe(403);
  });
});

describe('the platform', () => {
  it('has a name anyone can read and only a platform admin can change', async () => {
    expect((await platform.call('GET', '/branding', {})).body.brandName).toBe('Test platform');
    await addPerson('manager@example.com', 'Manager');
    const change = { brandName: 'Renamed' };
    expect((await platform.as('manager@example.com')('PATCH', '/platform/branding', change)).status).toBe(403);
    expect((await admin('PATCH', '/platform/branding', change)).body.brandName).toBe('Renamed');
    expect((await admin('PATCH', '/platform/branding', { brandColor: 'red' })).body.error.fields).toHaveProperty(
      'brandColor',
    );
  });

  it('starts a second time without changing anything', async () => {
    const before = (await admin('GET', `${store}/orders?limit=100`)).body.items.length;
    expect(before).toBe(24);
    expect((await admin('GET', '/me')).body.stores).toHaveLength(1);
  });
});

describe('the team', () => {
  it('returns a first password once, for someone new only', async () => {
    const first = await addPerson('new.person@example.com', 'Viewer');
    expect(first.status).toBe(201);
    expect(first.body.firstPassword).toMatch(/^\w{4}(-\w{4}){3}$/);
    expect(platform.accounts.made.at(-1)).toMatchObject({ email: 'new.person@example.com', temporary: true });
    expect((await addPerson('new.person@example.com', 'Viewer')).status).toBe(409);
  });

  it('lets a viewer look and not touch', async () => {
    await addPerson('viewer@example.com', 'Viewer');
    const viewer = platform.as('viewer@example.com');
    const { items } = (await viewer('GET', `${store}/orders?status=new`)).body;
    expect(items.length).toBeGreaterThan(0);
    expect((await viewer('POST', `${store}/orders/${items[0].id}/move`, { status: 'confirmed' })).status).toBe(403);
    expect((await viewer('PATCH', store, { name: 'Mine now' })).status).toBe(403);
    expect((await viewer('GET', `${store}/activity`)).status).toBe(403);
  });

  it('never lets someone hand out more than they hold', async () => {
    const role = await admin('POST', `${store}/roles`, { name: 'Hiring', permissions: ['team.view', 'team.edit'] });
    expect(role.status).toBe(201);
    await addPerson('hiring@example.com', 'Hiring');
    const hiring = platform.as('hiring@example.com');
    const invite = { name: 'Friend', email: 'friend@example.com', roleId: await roleId('Owner') };
    expect((await hiring('POST', `${store}/members`, invite)).status).toBe(403);
    expect(platform.accounts.made.some((account) => account.email === 'friend@example.com')).toBe(false);
    const wider = { name: 'Hiring', permissions: ['team.view', 'team.edit', 'orders.edit'] };
    expect((await hiring('PATCH', `${store}/roles/${role.body.id}`, wider)).status).toBe(403);
    const everything = { name: 'All', permissions: ['*'] };
    expect((await hiring('POST', `${store}/roles`, everything)).status).toBe(422);
    const owner = (await admin('GET', `${store}/members`)).body.find((m: { email: string }) => m.email === ADMIN.email);
    expect((await hiring('DELETE', `${store}/members/${owner.userId}`)).status).toBe(403);
  });

  it('keeps built-in roles and roles in use', async () => {
    expect((await admin('DELETE', `${store}/roles/${await roleId('Manager')}`)).status).toBe(403);
    expect((await admin('DELETE', `${store}/roles/${await roleId('Hiring')}`)).status).toBe(409);
  });
});

describe('products', () => {
  const candle = {
    title: { en: 'Sea salt candle', ar: '' },
    description: {},
    price: 5000,
    status: 'draft',
    imageUrl: null,
  };

  it('reach the website only while they are active, with nothing extra', async () => {
    const added = await admin('POST', `${store}/products`, candle);
    expect(added.status).toBe(201);
    // The demo store already has one with this name.
    expect(added.body.slug).toBe('sea-salt-candle-2');
    expect((await platform.website()('/shop/products/sea-salt-candle-2')).status).toBe(404);

    await admin('PATCH', `${store}/products/${added.body.id}`, { status: 'active', price: 5500 });
    const shown = await platform.website()('/shop/products/sea-salt-candle-2');
    expect(shown.body.price).toBe(5500);
    expect(Object.keys(shown.body).sort()).toEqual([
      'description',
      'id',
      'options',
      'picture',
      'pictureUrl',
      'price',
      'slug',
      'title',
      'variants',
    ]);
    // Sold as it is: one variant, with nothing to choose.
    expect(shown.body.options).toEqual([]);
    expect(shown.body.variants).toEqual([
      { id: expect.any(String), values: [], title: {}, price: 5500, picture: null },
    ]);
  });

  it('have pictures a browser can open, and can be saved again as they are', async () => {
    const [demo] = (await admin('GET', `${store}/products?search=mug`)).body.items;
    expect(demo.pictureUrl).toBe('https://api.test/assets/demo/stoneware-mug.svg');
    const saved = await admin('PATCH', `${store}/products/${demo.id}`, { imageUrl: demo.imageUrl, price: 6600 });
    expect(saved.status).toBe(200);
    expect((await fetch(new URL(demo.imageUrl, platform.base))).status).toBe(200);
  });

  it('names the field that is wrong', async () => {
    const wrong = { ...candle, price: -1, title: {}, imageUrl: 'javascript:alert(1)' };
    const { status, body } = await admin('POST', `${store}/products`, wrong);
    expect(status).toBe(422);
    expect(Object.keys(body.error.fields).sort()).toEqual(['imageUrl', 'price', 'title']);
  });

  it('are read in pages that neither skip nor repeat', async () => {
    const seen: string[] = [];
    let after = '';
    do {
      const { body } = await admin('GET', `${store}/products?limit=3${after && `&after=${after}`}`);
      seen.push(...body.items.map((item: { id: string }) => item.id));
      after = body.nextCursor ?? '';
    } while (after);
    expect(seen).toHaveLength(9);
    expect(new Set(seen).size).toBe(9);
  });

  it('searches for % as a character, not as "anything"', async () => {
    expect((await admin('GET', `${store}/products?search=%25`)).body.items).toEqual([]);
    expect((await admin('GET', `${store}/products?search=mug`)).body.items).toHaveLength(1);
  });
});

describe('orders', () => {
  it('move only forward, and leave a trace', async () => {
    const [order] = (await admin('GET', `${store}/orders?status=new`)).body.items;
    const move = (status: string) => admin('POST', `${store}/orders/${order.id}/move`, { status });
    expect((await move('delivered')).status).toBe(409);
    expect((await move('confirmed')).body).toMatchObject({ status: 'confirmed', next: ['shipped', 'cancelled'] });
    const [latest] = (await admin('GET', `${store}/activity?limit=1`)).body.items;
    expect(latest).toMatchObject({ action: 'order.moved', subject: `#${order.number}`, actorName: 'admin' });
  });

  it('are counted for each customer by the worker, however often an event is delivered', async () => {
    const jobs: EventJob[] = [];
    const queue = {
      addBulk: (batch: { data: EventJob }[]) => {
        jobs.push(...batch.map((job) => job.data));
        return Promise.resolve([]);
      },
    };
    while ((await relayEvents(platform.everyStore, queue as never, platform.modules)) > 0);
    expect(jobs.length).toBeGreaterThanOrEqual(24);
    expect(await relayEvents(platform.everyStore, queue as never, platform.modules)).toBe(0);
    for (const job of [...jobs, ...jobs]) await handleEvent(platform.db, platform.modules, platform.files, job);

    const customers = (await admin('GET', `${store}/customers?limit=100`)).body.items;
    const orders = (await admin('GET', `${store}/orders?limit=100`)).body.items;
    const sold = orders.filter((order: { status: string }) => order.status !== 'cancelled');
    const total = (rows: Record<string, number>[], field: string) => rows.reduce((sum, row) => sum + row[field]!, 0);
    expect(total(customers, 'orderCount')).toBe(sold.length);
    expect(total(customers, 'totalSpent')).toBe(total(sold, 'total'));
  });
});

describe('apps', () => {
  const enabled = async () =>
    (await admin('GET', `${store}/apps`)).body
      .filter((a: { enabled: boolean }) => a.enabled)
      .map((a: { id: string }) => a.id);

  it('switch off only when nothing needs them, and then answer nobody', async () => {
    const needed = await admin('PUT', `${store}/apps/catalog`, { enabled: false });
    expect(needed.status).toBe(409);
    expect(needed.body.error.message).toContain('Sales');

    await admin('PUT', `${store}/apps/sales`, { enabled: false });
    await admin('PUT', `${store}/apps/catalog`, { enabled: false });
    expect((await admin('GET', `${store}/orders`)).body.error.code).toBe('APP_IS_OFF');
    expect((await platform.website()('/shop/products')).status).toBe(403);
    expect((await platform.website()('/shop')).status).toBe(200);
  });

  it('bring what they need when switched on again, with their data', async () => {
    await admin('PUT', `${store}/apps/sales`, { enabled: true });
    expect((await enabled()).sort()).toEqual(['ai', 'catalog', 'customers', 'own-services', 'sales', 'test-services']);
    expect((await admin('GET', `${store}/orders?limit=100`)).body.items).toHaveLength(24);
  });
});

describe('answers', () => {
  it('say nothing about what went wrong inside', async () => {
    const missing = await admin('GET', `${store}/orders/${anId()}`);
    expect(missing.body.error).toMatchObject({ code: 'ORDER_NOT_FOUND', requestId: expect.any(String) });
    const bad = await fetch(`${platform.base}/v1/stores`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await platform.token(ADMIN.email)}` },
      body: '{ not json',
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('BAD_REQUEST');
    expect((await platform.call('GET', '/nowhere', {})).body.error.code).toBe('NOT_FOUND');
  });
});
