import { defineDashboard } from '@commerce/ui';
import { Landmark, ListFilter } from 'lucide-react';
import { BankAccounts } from './accounts.js';
import { Rules } from './rules.js';
import { text } from './shared.js';

const VIEW = 'banking.view';

export default defineDashboard({
  screens: [
    { path: '/bank-accounts', label: text.bankAccounts, icon: Landmark, permission: VIEW, component: BankAccounts },
    { path: '/bank-rules', label: text.rules, icon: ListFilter, permission: VIEW, component: Rules },
  ],
  activity: {
    'bank-account.added': { en: 'added the bank account', ar: 'أضاف الحساب البنكي' },
    'bank-account.changed': { en: 'changed the bank account', ar: 'عدّل الحساب البنكي' },
    'bank-account.archived': { en: 'archived the bank account', ar: 'أرشف الحساب البنكي' },
    'statement.imported': { en: 'imported the statement', ar: 'استورد كشف الحساب' },
    'statement.removed': { en: 'took back the statement', ar: 'سحب كشف الحساب' },
    'line.matched': { en: 'matched the bank line', ar: 'طابق البند البنكي' },
    'line.unmatched': { en: 'unmatched the bank line', ar: 'ألغى مطابقة البند البنكي' },
    'rule.added': { en: 'added the bank rule', ar: 'أضاف القاعدة البنكية' },
    'rule.changed': { en: 'changed the bank rule', ar: 'عدّل القاعدة البنكية' },
    'rule.removed': { en: 'removed the bank rule', ar: 'حذف القاعدة البنكية' },
  },
});
