import type { StoreTx } from '@commerce/core';
import type { Type } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { ProductsService } from '../../catalog/public.js';
import { customers } from '../../customers/public.js';
import { OrdersService } from './orders.service.js';
import { orders, type OrderStatus } from './tables.js';

/** Two dozen orders over the last six weeks. The same every time: nothing here is random. */
export async function demoOrders(tx: StoreTx, get: <T>(service: Type<T>) => T): Promise<void> {
  const service = get(OrdersService);
  const people = await tx.select({ id: customers.id }).from(customers).orderBy(asc(customers.id));
  // One variant of each product on sale: the first of a product that comes in several.
  const goods = (await get(ProductsService).variantsOnSale(tx)).map((variant) => variant.id);
  const day = 24 * 60 * 60 * 1000;
  const total = 24;
  for (let i = 0; i < total; i++) {
    const daysAgo = Math.round(((total - 1 - i) * 42) / total);
    const order = await service.place(tx, {
      customerId: people[(i * 7) % people.length]!.id,
      paymentMethod: i % 3 === 0 ? 'card' : 'cash_on_delivery',
      lines: [
        { variantId: goods[(i * 3) % goods.length]!, quantity: 1 + (i % 2) },
        ...(i % 4 === 1 ? [{ variantId: goods[(i * 3 + 2) % goods.length]!, quantity: 1 }] : []),
      ],
      placedAt: new Date(Date.now() - daysAgo * day - i * 11 * 60 * 1000),
    });
    const status: OrderStatus =
      i % 9 === 4
        ? 'cancelled'
        : daysAgo > 9
          ? 'delivered'
          : daysAgo > 5
            ? 'shipped'
            : daysAgo > 2
              ? 'confirmed'
              : 'new';
    if (status !== 'new') await tx.update(orders).set({ status }).where(eq(orders.id, order.id));
  }
}
