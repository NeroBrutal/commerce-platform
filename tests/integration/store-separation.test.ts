import { stores, roles, users, websites, auditLog } from '@commerce/core';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let demo: string;
let other: string;

const OTHER_STORE = {
  slug: 'other',
  name: 'Other store',
  country: 'KW',
  currency: 'KWD',
  languages: ['ar'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};

beforeAll(async () => {
  platform = await startPlatform();
  const admin = platform.as(ADMIN.email);
  demo = (await admin('GET', '/me')).body.stores[0].id;
  other = (await admin('POST', '/stores', OTHER_STORE)).body.id;
});
afterAll(() => platform?.stop());

describe('store separation in the database', () => {
  it('covers every table that holds store data, for reading and writing', async () => {
    const tables = await platform.adminQuery(
      `select c.table_name from information_schema.columns c where c.table_schema = 'public' and c.column_name = 'store_id'`,
    );
    expect(tables.length).toBeGreaterThanOrEqual(11);
    for (const { table_name: table } of tables) {
      const count = (storeId: string) =>
        platform.db.inStore(storeId, async (tx) => {
          const { rows } = await tx.execute<{ mine: number; all: number }>(
            sql.raw(
              `select count(*) filter (where store_id = '${storeId}')::int as mine, count(*)::int as all from "${String(table)}"`,
            ),
          );
          return rows[0]!;
        });
      for (const storeId of [demo, other]) {
        const { mine, all } = await count(storeId);
        expect(all, `${String(table)} shows another store's rows`).toBe(mine);
      }
      // Nothing at all without a store.
      const { rows } = await platform.db.shared((tx) =>
        tx.execute<{ n: number }>(sql.raw(`select count(*)::int as n from "${String(table)}"`)),
      );
      expect(rows[0]!.n, `${String(table)} is readable without a store`).toBe(0);
    }
  });

  it('refuses to write into another store', async () => {
    const write = platform.db.inStore(demo, (tx) =>
      tx.insert(websites).values({ storeId: other, name: 'x', url: 'https://x.test', keyHash: 'x' }),
    );
    await expect(write).rejects.toMatchObject({ cause: { message: expect.stringContaining('row-level security') } });
    const changed = await platform.db.inStore(demo, (tx) =>
      tx
        .update(stores)
        .set({ name: 'taken over' })
        .where(sql`${stores.id} = ${other}`)
        .returning(),
    );
    expect(changed).toEqual([]);
  });

  it('never lets the API change or erase the audit log, or make a platform admin', async () => {
    const attempts = [
      () => platform.db.inStore(demo, (tx) => tx.delete(auditLog)),
      () => platform.db.inStore(demo, (tx) => tx.update(auditLog).set({ subject: 'x' })),
      () => platform.db.shared((tx) => tx.update(users).set({ isPlatformAdmin: true })),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toMatchObject({
        cause: { message: expect.stringContaining('permission denied') },
      });
    }
  });

  it('gives the worker the events of every store and nothing else', async () => {
    const { rows } = await platform.everyStore.shared((tx) =>
      tx.execute<{ n: number }>(sql`select count(distinct store_id)::int as n from events`),
    );
    expect(rows[0]!.n).toBe(2);
    await expect(platform.everyStore.inStore(demo, (tx) => tx.select().from(roles))).rejects.toMatchObject({
      cause: { message: expect.stringContaining('permission denied') },
    });
  });
});

describe('store separation through the API', () => {
  it("answers someone else's store exactly like one that does not exist", async () => {
    const stranger = platform.as('stranger@example.com');
    const theirs = await stranger('GET', `/stores/${demo}/orders`);
    const missing = await stranger('GET', '/stores/00000000-0000-7000-8000-000000000000/orders');
    expect(theirs.status).toBe(404);
    expect({ ...theirs.body.error, requestId: '' }).toEqual({ ...missing.body.error, requestId: '' });
    expect((await stranger('GET', '/me')).body.stores).toEqual([]);
  });

  it("does not find one store's order from inside another", async () => {
    const admin = platform.as(ADMIN.email);
    const order = (await admin('GET', `/stores/${demo}/orders`)).body.items[0];
    expect((await admin('GET', `/stores/${demo}/orders/${order.id}`)).status).toBe(200);
    expect((await admin('GET', `/stores/${other}/orders/${order.id}`)).status).toBe(404);
    expect((await admin('POST', `/stores/${other}/orders/${order.id}/move`, { status: 'cancelled' })).status).toBe(404);
  });

  it('shows a website only the store its key belongs to', async () => {
    const admin = platform.as(ADMIN.email);
    const { key, id } = (await admin('POST', `/stores/${other}/websites`, { name: 'Shop', url: 'https://other.test' }))
      .body;
    expect((await platform.website()('/shop')).body.name).toBe('Cedar & Salt');
    expect((await platform.website(key)('/shop')).body.name).toBe('Other store');
    expect((await platform.website(key)('/shop/products')).body.items).toEqual([]);

    await admin('DELETE', `/stores/${other}/websites/${id}`);
    expect((await platform.website(key)('/shop')).status).toBe(401);
    expect((await platform.website('web_wrong')('/shop')).status).toBe(401);
  });
});
