import { defineModule } from '@commerce/core';
import { BankAccountsService } from './server/accounts.service.js';
import { BankAccountsController, MatchingController } from './server/banking.controller.js';
import { figures, reports } from './server/figures.js';
import { MatchingService } from './server/matching.service.js';

export default defineModule({
  id: 'banking',
  name: { en: 'Banking', ar: 'البنوك' },
  summary: {
    en: 'Bank accounts, their statements imported from CSV, and each line matched to the books.',
    ar: 'الحسابات البنكية وكشوفها المستوردة من ملفات CSV، ومطابقة كل سطر مع الدفاتر.',
  },
  area: 'finance',
  requires: ['accounting', 'customers', 'invoicing'],
  permissions: [
    { id: 'banking.view', label: { en: 'See bank accounts and statements', ar: 'عرض الحسابات البنكية والكشوف' } },
    { id: 'banking.import', label: { en: 'Import bank statements', ar: 'استيراد كشوف الحساب' } },
    {
      id: 'banking.match',
      label: {
        en: 'Match statement lines to the books, and change the rules',
        ar: 'مطابقة أسطر الكشوف وتعديل القواعد',
      },
    },
    {
      id: 'banking.accounts',
      label: { en: 'Add and change bank accounts', ar: 'إضافة الحسابات البنكية وتعديلها' },
      ownerOnly: true,
    },
  ],
  controllers: [BankAccountsController, MatchingController],
  providers: [BankAccountsService, MatchingService],
  figures,
  reports,
});
