import { defineModule } from '@commerce/core';
import { demoOrders } from './server/demo.js';
import { breakdowns, figures, filters } from './server/figures.js';
import { reports } from './server/reports.js';
import { OrdersController } from './server/orders.controller.js';
import { orderMoved, orderPlaced, OrdersService } from './server/orders.service.js';
import { subscriptions } from './server/subscriptions.js';
import { summaries } from './server/summaries.js';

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
  settings: {
    fields: [
      {
        key: 'firstNumber',
        kind: 'number',
        whole: true,
        min: 1,
        max: 999_999_999,
        default: 1001,
        label: { en: 'First order number', ar: 'رقم أول طلب' },
        hint: {
          en: 'The number of the store’s first order. Later orders count up from it, so changing it later does nothing.',
          ar: 'رقم أول طلب في المتجر. تتسلسل الطلبات التالية بعده، لذا لا أثر لتغييره بعد ذلك.',
        },
      },
    ],
  },
  controllers: [OrdersController],
  providers: [OrdersService],
  figures,
  breakdowns,
  filters,
  reports,
  summaries,
  subscriptions,
  announces: [
    { event: orderPlaced, label: { en: 'When an order is placed', ar: 'عند إنشاء طلب' } },
    { event: orderMoved, label: { en: 'When an order’s status changes', ar: 'عند تغيّر حالة طلب' } },
  ],
  demo: demoOrders,
});
