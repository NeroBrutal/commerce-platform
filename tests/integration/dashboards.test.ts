import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let store: string;
let other: string;

const STORE = {
  slug: 'boards',
  name: 'Boards',
  country: 'AE',
  currency: 'AED',
  languages: ['en'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};

const PARTS = [
  { key: 'tiles', kind: 'figures', width: 'full', ids: ['sales.sales', 'sales.orders'] },
  { key: 'chart', kind: 'chart', width: 'half', id: 'sales.sales' },
  { key: 'products', kind: 'breakdown', width: 'half', id: 'sales.products', as: 'donut' },
];

async function addPerson(storeId: string, email: string, permissions: string[]) {
  const role = await admin('POST', `/stores/${storeId}/roles`, { name: `Role of ${email}`, permissions });
  const added = await admin('POST', `/stores/${storeId}/members`, {
    name: email.split('@')[0],
    email,
    roleId: role.body.id,
  });
  expect(added.status).toBe(201);
  return platform.as(email);
}

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  store = `/stores/${(await admin('POST', '/stores', STORE)).body.id}`;
  other = `/stores/${(await admin('POST', '/stores', { ...STORE, slug: 'boards-other' })).body.id}`;
});
afterAll(() => platform?.stop());

describe('dashboards', () => {
  it('keeps the parts in order with what it opens with', async () => {
    const made = await admin('POST', `${store}/dashboards`, {
      name: '  Sales week ',
      shared: true,
      parts: PARTS,
      view: { period: '7d', compare: 'last-year', filters: { 'customers.country': ['AE'] } },
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ name: 'Sales week', shared: true, mine: true, canEdit: true });
    expect(made.body.parts.map((part: { key: string }) => part.key)).toEqual(['tiles', 'chart', 'products']);
    expect(made.body.parts[1]).toMatchObject({ look: 'area' });
    expect(made.body.parts[2]).toMatchObject({ as: 'donut', limit: 8 });
    const moved = await admin('PATCH', `${store}/dashboards/${made.body.id}`, { parts: [PARTS[2], PARTS[0]] });
    expect(moved.body.parts.map((part: { key: string }) => part.key)).toEqual(['products', 'tiles']);
    expect(moved.body.view).toMatchObject({ period: '7d', compare: 'last-year' });
    const activity = await admin('GET', `${store}/activity`);
    const actions = activity.body.items.map((item: { action: string }) => item.action);
    expect(actions).toEqual(expect.arrayContaining(['dashboard.made', 'dashboard.changed']));
  });

  it('refuses parts and filters no app offers, and two parts with one key', async () => {
    const refused = async (body: object) => (await admin('POST', `${store}/dashboards`, { name: 'x', ...body })).body;
    expect((await refused({ parts: [{ ...PARTS[1], id: 'nope.x' }] })).error.fields).toHaveProperty(['parts.0.id']);
    expect((await refused({ parts: [{ ...PARTS[1], id: 'sales.waiting' }] })).error.fields['parts.0.id']).toContain(
      'cannot be drawn',
    );
    expect((await refused({ parts: [PARTS[0], PARTS[0]] })).error.fields).toHaveProperty(['parts.1.key']);
    expect((await refused({ view: { filters: { 'nope.x': ['1'] } } })).error.fields).toHaveProperty(['view.filters']);
    expect((await refused({ view: { period: 'custom', from: '2026-12-09' } })).error.fields).toBeDefined();
  });

  it('shows a person’s own dashboards to nobody else', async () => {
    const lina = await addPerson(store.slice(8), 'lina@example.com', ['orders.view']);
    const sami = await addPerson(store.slice(8), 'sami@example.com', ['orders.view']);
    const own = await lina('POST', `${store}/dashboards`, { name: 'Mine', parts: [PARTS[0]] });
    expect(own.status).toBe(201);
    expect(own.body).toMatchObject({ shared: false, mine: true, canEdit: true });
    const seen = (await sami('GET', `${store}/dashboards`)).body.map((each: { name: string }) => each.name);
    expect(seen).not.toContain('Mine');
    expect((await sami('GET', `${store}/dashboards/${own.body.id}`)).status).toBe(404);
    expect((await sami('PATCH', `${store}/dashboards/${own.body.id}`, { name: 'Taken' })).status).toBe(404);
    expect((await sami('DELETE', `${store}/dashboards/${own.body.id}`)).status).toBe(404);
    expect((await admin('GET', `${store}/dashboards/${own.body.id}`)).status).toBe(404);
    // Not shared, so nothing about it goes in Activity.
    const activity = (await admin('GET', `${store}/activity`)).body.items;
    expect(activity.some((item: { subject: string }) => item.subject === 'Mine')).toBe(false);
    expect((await lina('DELETE', `${store}/dashboards/${own.body.id}`)).status).toBe(204);
  });

  it('lets only dashboards.edit share, change or delete what everyone sees', async () => {
    const lina = platform.as('lina@example.com');
    expect((await lina('POST', `${store}/dashboards`, { name: 'For all', shared: true })).status).toBe(403);
    const shared = (await admin('GET', `${store}/dashboards`)).body.find((each: { shared: boolean }) => each.shared);
    const seen = await lina('GET', `${store}/dashboards/${shared.id}`);
    expect(seen.body).toMatchObject({ shared: true, mine: false, canEdit: false });
    expect((await lina('PATCH', `${store}/dashboards/${shared.id}`, { name: 'Mine now' })).status).toBe(403);
    expect((await lina('DELETE', `${store}/dashboards/${shared.id}`)).status).toBe(403);
    const own = (await lina('POST', `${store}/dashboards`, { name: 'Lina’s' })).body;
    expect((await lina('PATCH', `${store}/dashboards/${own.id}`, { shared: true })).status).toBe(403);
    const editor = await addPerson(store.slice(8), 'eda@example.com', ['orders.view', 'dashboards.edit']);
    const renamed = await editor('PATCH', `${store}/dashboards/${shared.id}`, { name: 'Renamed' });
    expect(renamed.body).toMatchObject({ name: 'Renamed', canEdit: true, mine: false });
    // Taken back from the store, it becomes the own dashboard of whoever took it back.
    const taken = await editor('PATCH', `${store}/dashboards/${shared.id}`, { shared: false });
    expect(taken.body).toMatchObject({ shared: false, mine: true });
    expect((await admin('GET', `${store}/dashboards/${shared.id}`)).status).toBe(404);
  });

  it('gives the built-in Manager dashboards.edit, and not the Viewer', async () => {
    const roles = (await admin('GET', `${store}/roles`)).body as { name: string; permissions: string[] }[];
    expect(roles.find((role) => role.name === 'Manager')!.permissions).toContain('dashboards.edit');
    expect(roles.find((role) => role.name === 'Viewer')!.permissions).not.toContain('dashboards.edit');
  });

  it('never shows one store’s dashboards in another', async () => {
    const mine = (await admin('POST', `${store}/dashboards`, { name: 'Only here', shared: true })).body;
    expect((await admin('GET', `${other}/dashboards`)).body).toEqual([]);
    expect((await admin('GET', `${other}/dashboards/${mine.id}`)).status).toBe(404);
    expect((await admin('PATCH', `${other}/dashboards/${mine.id}`, { name: 'x' })).status).toBe(404);
    expect((await admin('DELETE', `${other}/dashboards/${mine.id}`)).status).toBe(404);
    expect((await admin('POST', `${other}/dashboards/${mine.id}/parts`, { part: PINNED })).status).toBe(404);
    expect((await admin('GET', `${store}/dashboards/${mine.id}`)).body.name).toBe('Only here');
  });
});

/** "What sold best in Dubai?", as the assistant's chart pins it. */
const PINNED = {
  key: 'pin-dubai',
  kind: 'report',
  width: 'half',
  id: 'sales.sales',
  group: 'product',
  measures: ['sales', 'orders'],
  filters: { 'customers.city': ['dubai'] },
};

describe('pinned report views', () => {
  it('keeps a report view as a part, checked against what the report offers', async () => {
    const made = await admin('POST', `${store}/dashboards`, { name: 'Pinned', parts: [PINNED] });
    expect(made.status).toBe(201);
    expect(made.body.parts[0]).toEqual({ ...PINNED, show: 'chart' });
    const refused = async (part: object) =>
      (await admin('POST', `${store}/dashboards`, { name: 'x', parts: [{ ...PINNED, ...part }] })).body;
    expect((await refused({ id: 'sales.nope' })).error.fields).toEqual({
      'parts.0.id': 'There is no report "sales.nope"',
    });
    expect((await refused({ group: 'colour' })).error.fields['parts.0.group']).toMatch(
      /^The report has no group "colour"/,
    );
    expect((await refused({ measures: ['sales', 'profit'] })).error.fields['parts.0.measures']).toMatch(
      /^The report has no number "profit"/,
    );
    // New customers cannot be narrowed by how they paid.
    expect(
      (
        await refused({
          id: 'customers.new',
          group: 'day',
          measures: ['customers'],
          filters: { 'sales.payment': ['cash'] },
        })
      ).error.fields,
    ).toEqual({ 'parts.0.filters': 'The report cannot be narrowed by "sales.payment"' });
  });

  it('adds one part at the end, for whoever may change the dashboard', async () => {
    const board = (await admin('POST', `${store}/dashboards`, { name: 'Pins', shared: true, parts: [PARTS[0]] })).body;
    const added = await admin('POST', `${store}/dashboards/${board.id}/parts`, { part: PINNED });
    expect(added.status).toBe(201);
    expect(added.body.parts.map((part: { key: string }) => part.key)).toEqual(['tiles', 'pin-dubai']);
    // The same key twice is refused; the same view under a new key is not.
    const twice = await admin('POST', `${store}/dashboards/${board.id}/parts`, { part: PINNED });
    expect(twice.status).toBe(422);
    expect(twice.body.error.fields).toEqual({ 'part.key': 'A part has this key' });
    const again = await admin('POST', `${store}/dashboards/${board.id}/parts`, { part: { ...PINNED, key: 'pin-2' } });
    expect(again.status).toBe(201);
    const activity = (await admin('GET', `${store}/activity`)).body.items;
    expect(activity[0]).toMatchObject({ action: 'dashboard.changed', subject: 'Pins' });
    // Someone without dashboards.edit may pin to their own dashboards only.
    const rami = await addPerson(store.slice(8), 'rami@example.com', ['orders.view']);
    expect((await rami('POST', `${store}/dashboards/${board.id}/parts`, { part: PINNED })).status).toBe(403);
    const own = (await rami('POST', `${store}/dashboards`, { name: 'Rami’s' })).body;
    expect((await rami('POST', `${store}/dashboards/${own.id}/parts`, { part: PINNED })).status).toBe(201);
    expect((await admin('POST', `${store}/dashboards/${own.id}/parts`, { part: PINNED })).status).toBe(404);
  });

  it('holds at most 30 parts', async () => {
    const parts = Array.from({ length: 30 }, (_, index) => ({ ...PINNED, key: `p${index}` }));
    const full = (await admin('POST', `${store}/dashboards`, { name: 'Full', parts })).body;
    const more = await admin('POST', `${store}/dashboards/${full.id}/parts`, { part: { ...PINNED, key: 'p30' } });
    expect(more.status).toBe(422);
    expect(more.body.error.fields.part).toMatch(/at most 30 parts/);
  });
});
