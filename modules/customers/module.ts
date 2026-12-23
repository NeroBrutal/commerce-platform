import { defineModule } from '@commerce/core';
import { CustomersController, CustomersService, demoCustomers } from './server/customers.js';
import { figures, filters, summaries } from './server/figures.js';
import { reports } from './server/reports.js';

export default defineModule({
  id: 'customers',
  name: { en: 'Customers', ar: 'العملاء' },
  summary: { en: 'Who buys from you, and how much.', ar: 'من يشتري منك وبكم.' },
  area: 'customers',
  onByDefault: true,
  permissions: [{ id: 'customers.view', label: { en: 'See customers', ar: 'عرض العملاء' } }],
  controllers: [CustomersController],
  providers: [CustomersService],
  figures,
  filters,
  reports,
  summaries,
  demo: demoCustomers,
});
