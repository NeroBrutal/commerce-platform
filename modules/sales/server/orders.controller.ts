import { CurrentStaff, Endpoint, Input, pageOf, type Staff } from '@commerce/core';
import { Controller, Get, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { orderQuery, OrdersService } from './orders.service.js';
import { ORDER_STATUSES, PAYMENT_METHODS, type OrderStatus } from './tables.js';

const orderRow = z.object({
  id: z.string(),
  number: z.number(),
  status: z.enum(ORDER_STATUSES),
  paymentMethod: z.enum(PAYMENT_METHODS),
  currency: z.string(),
  total: z.number(),
  placedAt: z.date(),
});
const orderView = orderRow.extend({
  customer: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    city: z.string().nullable(),
    country: z.string(),
  }),
  lines: z.array(
    z.object({
      id: z.string(),
      productId: z.string(),
      variantId: z.string(),
      title: z.record(z.string(), z.string()),
      /** The variant's name when it was ordered, such as "Navy / 50×50"; null for a product without options. */
      variantTitle: z.record(z.string(), z.string()).nullable(),
      sku: z.string().nullable(),
      unitPrice: z.number(),
      quantity: z.number(),
    }),
  ),
  next: z.array(z.enum(ORDER_STATUSES)),
});
const move = z.object({ status: z.enum(ORDER_STATUSES) });

const VIEW = { permission: 'orders.view' };
const EDIT = { permission: 'orders.edit' };

@ApiTags('Orders')
@Controller('stores/:storeId/orders')
export class OrdersController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Get()
  @Endpoint({
    summary: "Orders, newest first. Search looks at the number and the customer's name",
    access: VIEW,
    risk: 'read',
    query: orderQuery,
    returns: pageOf(orderRow.extend({ customerName: z.string() })),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof orderQuery>) {
    return this.orders.list(staff.storeId, query);
  }

  @Get('summary')
  @Endpoint({
    summary: 'The last 30 days: orders and sales, and how many orders wait to be confirmed',
    access: VIEW,
    risk: 'read',
    returns: z.object({ orders: z.number(), sales: z.number(), waiting: z.number() }),
  })
  summary(@CurrentStaff() staff: Staff) {
    return this.orders.summary(staff.storeId);
  }

  @Get(':id')
  @Endpoint({ summary: 'One order', access: VIEW, risk: 'read', returns: orderView })
  read(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.read(staff.storeId, id);
  }

  @Post(':id/move')
  @Endpoint({
    summary: 'Move an order to its next status',
    access: EDIT,
    risk: 'final',
    body: move,
    returns: orderView,
    status: 200,
  })
  move(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: { status: OrderStatus },
  ) {
    return this.orders.move(staff, id, input.status);
  }
}
