import { defineModule } from '@commerce/core';
import { demoOrders } from './server/demo.js';
import { OrdersController } from './server/orders.controller.js';
import { OrdersService } from './server/orders.service.js';
import { subscriptions } from './server/subscriptions.js';

export default defineModule({
  id: 'sales',
  name: { en: 'Sales', ar: 'المبيعات' },
  summary: { en: 'Orders, from placed to delivered.', ar: 'الطلبات من لحظة إنشائها حتى تسليمها.' },
  area: 'sales',
  requires: ['catalog', 'customers'],
  onByDefault: true,
  permissions: [
    { id: 'orders.view', label: { en: 'See orders', ar: 'عرض الطلبات' } },
    { id: 'orders.edit', label: { en: 'Move orders along', ar: 'تحديث حالة الطلبات' } },
  ],
  controllers: [OrdersController],
  providers: [OrdersService],
  subscriptions,
  demo: demoOrders,
});
