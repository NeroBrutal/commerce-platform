import { defineModule } from '@commerce/core';
import { figures, reports } from './server/figures.js';
import { ReturnsService } from './server/returns.service.js';
import { TaxReturnsController } from './server/tax.controller.js';

export default defineModule({
  id: 'tax',
  name: { en: 'Tax', ar: 'الضرائب' },
  summary: {
    en: 'VAT and GST returns worked out from the invoices and bills, adjusted, exported and marked filed.',
    ar: 'إقرارات ضريبة القيمة المضافة وضريبة السلع والخدمات من الفواتير، مع تعديلها وتصديرها وتسجيل تقديمها.',
  },
  area: 'finance',
  requires: ['accounting', 'customers', 'invoicing'],
  permissions: [
    { id: 'tax.view', label: { en: 'See tax returns', ar: 'عرض الإقرارات الضريبية' } },
    {
      id: 'tax.file',
      label: {
        en: 'Adjust tax returns and mark them filed',
        ar: 'تعديل الإقرارات الضريبية وتسجيل تقديمها',
      },
      ownerOnly: true,
    },
  ],
  controllers: [TaxReturnsController],
  providers: [ReturnsService],
  figures,
  reports,
});
