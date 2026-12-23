import { sql } from 'drizzle-orm';
import type { Platform } from './platform.js';

/** An order to write: when, for how much, its status, and its customer's country and city. Its line is a Tray or a Mug, in turn. */
export interface OrderRow {
  at: Date;
  total: number;
  status?: string;
  country?: string;
  city?: string;
  payment?: 'card' | 'cash_on_delivery';
}

/** Writes orders straight into the store, at the times given, so the sums are known. */
export async function writeOrders(platform: Platform, storeId: string, rows: OrderRow[]) {
  await platform.db.inStore(storeId, async (tx) => {
    const goods: string[] = [];
    const kinds: string[] = [];
    for (const title of ['Tray', 'Mug']) {
      const { rows: made } = await tx.execute<{ id: string }>(
        sql`insert into products (store_id, slug, title, description, price, status)
            values (${storeId}, ${title.toLowerCase()}, ${JSON.stringify({ en: title })}::jsonb, '{}'::jsonb, 100, 'active')
            returning id`,
      );
      // Its one variant, as the catalog gives every product without options (docs/variants.md).
      const { rows: variant } = await tx.execute<{ id: string }>(
        sql`insert into variants (store_id, product_id, title, position) values (${storeId}, ${made[0]!.id}, '{}'::jsonb, 1)
            returning id`,
      );
      goods.push(made[0]!.id);
      kinds.push(variant[0]!.id);
    }
    for (const [i, row] of rows.entries()) {
      const { rows: made } = await tx.execute<{ id: string }>(
        sql`insert into customers (store_id, name, country, city, created_at)
            values (${storeId}, ${`Buyer ${i}`}, ${row.country ?? 'AE'}, ${row.city ?? null}, ${row.at.toISOString()})
            returning id`,
      );
      const { rows: order } = await tx.execute<{ id: string }>(
        sql`insert into orders (store_id, number, customer_id, status, payment_method, currency, total, placed_at)
            values (${storeId}, ${1000 + i}, ${made[0]!.id}, ${row.status ?? 'confirmed'}, ${row.payment ?? 'card'}, 'AED', ${row.total},
                    ${row.at.toISOString()}) returning id`,
      );
      await tx.execute(
        sql`insert into order_lines (store_id, order_id, product_id, variant_id, title, unit_price, quantity)
            values (${storeId}, ${order[0]!.id}, ${goods[i % 2]!}, ${kinds[i % 2]!},
                    ${JSON.stringify({ en: i % 2 ? 'Mug' : 'Tray' })}::jsonb, ${row.total}, 1)`,
      );
    }
  });
}
