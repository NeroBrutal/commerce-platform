import { defineModule } from '@commerce/core';
import { DocumentsService } from './server/documents.service.js';
import { figures, reports } from './server/figures.js';
import { BillsController, InvoicesController, PartiesController } from './server/invoicing.controller.js';
import { PartiesService } from './server/parties.service.js';

export default defineModule({
  id: 'invoicing',
  name: { en: 'Invoicing', ar: 'الفواتير' },
  summary: {
    en: 'Invoices and credit notes to customers, bills from suppliers, and the payments against them.',
    ar: 'فواتير العملاء وإشعاراتهم الدائنة، وفواتير الموردين، والمدفوعات عليها.',
  },
  area: 'finance',
  requires: ['accounting', 'customers'],
  permissions: [
    { id: 'invoicing.view', label: { en: 'See invoices and bills', ar: 'عرض الفواتير' } },
    {
      id: 'invoicing.sales',
      label: {
        en: 'Make invoices and credit notes, and record customer payments',
        ar: 'إصدار الفواتير وتسجيل دفعات العملاء',
      },
    },
    {
      id: 'invoicing.purchases',
      label: {
        en: 'Enter supplier bills and suppliers, and record payments to them',
        ar: 'إدخال فواتير الموردين وتسجيل الدفع لهم',
      },
    },
    {
      id: 'invoicing.taxes',
      label: { en: 'Change the tax rates', ar: 'تعديل نسب الضريبة' },
      ownerOnly: true,
    },
  ],
  controllers: [InvoicesController, BillsController, PartiesController],
  providers: [DocumentsService, PartiesService],
  figures,
  reports,
});
