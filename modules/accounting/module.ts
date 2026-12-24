import { defineModule } from '@commerce/core';
import { AccountsController, BooksController, EntriesController } from './server/accounting.controller.js';
import { AccountsService } from './server/accounts.service.js';
import { setUpBooks } from './server/books.js';
import { EntriesService } from './server/entries.service.js';
import { filters, reports } from './server/reports.js';

export default defineModule({
  id: 'accounting',
  name: { en: 'Accounting', ar: 'المحاسبة' },
  summary: {
    en: 'Chart of accounts, journal entries, and closing the books.',
    ar: 'دليل الحسابات والقيود اليومية وإقفال الدفاتر.',
  },
  area: 'finance',
  permissions: [
    { id: 'accounting.view', label: { en: 'See the books', ar: 'عرض الدفاتر' } },
    { id: 'accounting.post', label: { en: 'Write and post entries', ar: 'كتابة القيود وترحيلها' } },
    {
      id: 'accounting.accounts',
      label: { en: 'Change the chart of accounts and journals', ar: 'تعديل دليل الحسابات واليوميات' },
      ownerOnly: true,
    },
    {
      id: 'accounting.close',
      label: { en: 'Lock the books and close the year', ar: 'قفل الدفاتر وإقفال السنة' },
      ownerOnly: true,
    },
  ],
  controllers: [AccountsController, EntriesController, BooksController],
  providers: [AccountsService, EntriesService],
  filters,
  reports,
  setUp: setUpBooks,
});
