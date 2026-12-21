import {
  announce,
  AppError,
  audit,
  contains,
  Database,
  defineEvent,
  invalid,
  listQuery,
  ModuleSettings,
  notFound,
  page,
  stores,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, ilike, lt, ne, or, sql, sum } from 'drizzle-orm';
import { z } from 'zod';
import { ProductsService } from '../../catalog/public.js';
import { customers } from '../../customers/public.js';
import { ORDER_STATUSES, orderLines, orderNumbers, orders, PAYMENT_METHODS, type OrderStatus } from './tables.js';

export const orderQuery = listQuery.extend({ status: z.enum(ORDER_STATUSES).optional() });
export const orderPlaced = defineEvent('order.placed', z.object({ orderId: z.string(), customerId: z.string() }));
export const orderMoved = defineEvent(
  'order.moved',
  z.object({ orderId: z.string(), customerId: z.string(), status: z.enum(ORDER_STATUSES) }),
);

/** Where an order may go from each status. Delivered and cancelled are the end. */
export const NEXT: Record<OrderStatus, OrderStatus[]> = {
  new: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export interface PlaceOrder {
  customerId: string;
  paymentMethod: (typeof PAYMENT_METHODS)[number];
  lines: { productId: string; quantity: number }[];
  placedAt?: Date;
}

@Injectable()
export class OrdersService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ProductsService) private readonly products: ProductsService,
    @Inject(ModuleSettings) private readonly settings: ModuleSettings,
  ) {}

  /** Prices come from the catalog, never from whoever is ordering. */
  async place(tx: StoreTx, input: PlaceOrder) {
    if (input.lines.length === 0) throw invalid({ lines: 'Add at least one product' });
    const found = await this.products.byIds(tx, [...new Set(input.lines.map((line) => line.productId))]);
    const lines = input.lines.map((line) => {
      const product = found.find((each) => each.id === line.productId && each.status === 'active');
      if (!product) throw invalid({ lines: 'One of these products is not on sale' });
      return { ...line, title: product.title, unitPrice: product.price };
    });
    const [store] = await tx.select({ currency: stores.currency }).from(stores).where(eq(stores.id, tx.storeId));
    const { firstNumber } = await this.settings.of(tx, 'sales');
    const [counter] = await tx
      .insert(orderNumbers)
      .values({ storeId: tx.storeId, last: Number(firstNumber) })
      .onConflictDoUpdate({ target: orderNumbers.storeId, set: { last: sql`${orderNumbers.last} + 1` } })
      .returning();
    const [order] = await tx
      .insert(orders)
      .values({
        storeId: tx.storeId,
        number: counter!.last,
        customerId: input.customerId,
        paymentMethod: input.paymentMethod,
        currency: store!.currency,
        total: lines.reduce((total, line) => total + line.unitPrice * line.quantity, 0),
        placedAt: input.placedAt ?? new Date(),
      })
      .returning();
    await tx.insert(orderLines).values(lines.map((line) => ({ ...line, storeId: tx.storeId, orderId: order!.id })));
    await announce(tx, orderPlaced, { orderId: order!.id, customerId: input.customerId });
    return order!;
  }

  list(storeId: string, query: z.output<typeof orderQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const like = query.search ? contains(query.search.replace(/^#/, '')) : undefined;
      const rows = await tx
        .select({
          id: orders.id,
          number: orders.number,
          status: orders.status,
          paymentMethod: orders.paymentMethod,
          currency: orders.currency,
          total: orders.total,
          placedAt: orders.placedAt,
          customerName: customers.name,
        })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(
          and(
            query.status ? eq(orders.status, query.status) : undefined,
            like ? or(sql`${orders.number}::text ilike ${like}`, ilike(customers.name, like)) : undefined,
            query.after ? lt(orders.id, query.after) : undefined,
          ),
        )
        .orderBy(desc(orders.id))
        .limit(query.limit + 1);
      return page(rows, query.limit);
    });
  }

  read(storeId: string, id: string) {
    return this.db.inStore(storeId, (tx) => this.find(tx, id));
  }

  move(by: Staff, id: string, status: OrderStatus) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
      if (!order) throw notFound('order');
      if (!NEXT[order.status].includes(status)) {
        throw new AppError(409, 'ORDER_CANNOT_MOVE', `An order that is ${order.status} cannot become ${status}.`);
      }
      await tx.update(orders).set({ status }).where(eq(orders.id, id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'order.moved',
        subject: `#${order.number}`,
        details: { status: { from: order.status, to: status } },
      });
      await announce(tx, orderMoved, { orderId: id, customerId: order.customerId, status });
      return this.find(tx, id);
    });
  }

  /** The last 30 days, leaving out cancelled orders. */
  summary(storeId: string) {
    return this.db.inStore(storeId, async (tx) => {
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const sold = and(gte(orders.placedAt, since), ne(orders.status, 'cancelled'));
      const [totals] = await tx
        .select({ orders: count(), sales: sum(orders.total) })
        .from(orders)
        .where(sold);
      const [waiting] = await tx.select({ orders: count() }).from(orders).where(eq(orders.status, 'new'));
      return { orders: totals!.orders, sales: Number(totals!.sales ?? 0), waiting: waiting!.orders };
    });
  }

  private async find(tx: StoreTx, id: string) {
    const [row] = await tx
      .select({ order: orders, customer: customers })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(eq(orders.id, id));
    if (!row) throw notFound('order');
    const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, id)).orderBy(asc(orderLines.id));
    return { ...row.order, customer: row.customer, lines, next: NEXT[row.order.status] };
  }
}

/** Works out what a customer has bought from scratch each time, so running it twice changes nothing. */
export async function countCustomerOrders(tx: StoreTx, customerId: string) {
  const [totals] = await tx
    .select({ orderCount: count(), totalSpent: sum(orders.total) })
    .from(orders)
    .where(and(eq(orders.customerId, customerId), ne(orders.status, 'cancelled')));
  return { orderCount: totals!.orderCount, totalSpent: Number(totals!.totalSpent ?? 0) };
}
