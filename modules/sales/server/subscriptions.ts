import { subscribe, type StoreTx } from '@commerce/core';
import { setCustomerTotals } from '../../customers/public.js';
import { countCustomerOrders, orderMoved, orderPlaced } from './orders.service.js';

const recount = async (tx: StoreTx, { customerId }: { customerId: string }) =>
  setCustomerTotals(tx, customerId, await countCustomerOrders(tx, customerId));

export const subscriptions = [
  subscribe('sales.count-customer-orders', orderPlaced, recount),
  subscribe('sales.recount-customer-orders', orderMoved, recount),
];
