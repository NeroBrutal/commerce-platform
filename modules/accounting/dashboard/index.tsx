import { defineDashboard } from '@commerce/ui';
import { BookOpen, CalendarCheck, Library, NotebookPen } from 'lucide-react';
import { Accounts } from './accounts.js';
import { Entries } from './entries.js';
import { Journals } from './journals.js';
import { Periods } from './periods.js';
import { text } from './shared.js';

const VIEW = 'accounting.view';

export default defineDashboard({
  screens: [
    { path: '/journal-entries', label: text.entries, icon: NotebookPen, permission: VIEW, component: Entries },
    { path: '/chart-of-accounts', label: text.accounts, icon: BookOpen, permission: VIEW, component: Accounts },
    { path: '/journals', label: text.journals, icon: Library, permission: VIEW, component: Journals },
    { path: '/periods', label: text.periods, icon: CalendarCheck, permission: VIEW, component: Periods },
  ],
  activity: {
    'account.added': { en: 'added the account', ar: 'أضاف الحساب' },
    'account.changed': { en: 'changed the account', ar: 'عدّل الحساب' },
    'account.deleted': { en: 'deleted the account', ar: 'حذف الحساب' },
    'journal.added': { en: 'added the journal', ar: 'أضاف اليومية' },
    'journal.changed': { en: 'changed the journal', ar: 'عدّل اليومية' },
    'entry.drafted': { en: 'wrote a journal entry', ar: 'كتب قيداً' },
    'entry.changed': { en: 'changed a journal entry', ar: 'عدّل قيداً' },
    'entry.deleted': { en: 'deleted a journal entry', ar: 'حذف قيداً' },
    'entry.posted': { en: 'posted the entry', ar: 'رحّل القيد' },
    'entry.reversed': { en: 'reversed the entry', ar: 'عكس القيد' },
    'books.changed': { en: 'changed the financial year', ar: 'غيّر السنة المالية' },
    'books.locked': { en: 'locked the books through', ar: 'قفل الدفاتر حتى' },
    'year.closed': { en: 'closed the year', ar: 'أقفل السنة' },
  },
});
