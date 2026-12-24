import { localeFor, useDashboard, type Language, type Text } from '@commerce/ui';

export type AccountType =
  | 'bank_cash'
  | 'receivable'
  | 'current_asset'
  | 'fixed_asset'
  | 'payable'
  | 'current_liability'
  | 'tax'
  | 'equity'
  | 'income'
  | 'cost_of_sales'
  | 'expense';
export type JournalKind = 'sales' | 'purchases' | 'bank' | 'cash' | 'general';

export interface Account {
  id: string;
  code: string;
  name: Partial<Record<string, string>>;
  type: AccountType;
  role: string | null;
  archived: boolean;
  debit: number;
  credit: number;
  used: boolean;
}

export interface Journal {
  id: string;
  code: string;
  name: Partial<Record<string, string>>;
  kind: JournalKind;
  role: string | null;
  archived: boolean;
  posted: number;
  drafts: number;
}

export interface EntryRow {
  id: string;
  number: string | null;
  status: 'draft' | 'posted';
  kind: 'manual' | 'reversal' | 'closing' | 'document';
  date: string;
  memo: string;
  currency: string;
  journal: { id: string; code: string; name: Partial<Record<string, string>> };
  total: number;
  reversed: boolean;
}

export interface Entry extends EntryRow {
  credits: number;
  lines: {
    id: string;
    account: { id: string; code: string; name: Partial<Record<string, string>>; type: AccountType; archived: boolean };
    debit: number;
    credit: number;
    description: string;
  }[];
  reverses: { id: string; number: string | null } | null;
  reversedBy: { id: string; number: string | null } | null;
  /** The document another app posted it for, such as an invoice. */
  source: { label: Partial<Record<string, string>>; path: string } | null;
  createdAt: string;
  postedAt: string | null;
  locked: boolean;
}

export interface Books {
  chart: string;
  chartLabel: Text;
  currency: string;
  today: string;
  yearStarts: number;
  lockedThrough: string | null;
  thisYear: { starts: string; ends: string };
  closings: { yearEnds: string; entry: { id: string; number: string | null } | null; closedAt: string }[];
  nextClose: { starts: string; ends: string; ended: boolean; drafts: number } | null;
}

export const TYPES: { type: AccountType; label: Text }[] = [
  { type: 'bank_cash', label: { en: 'Bank and cash', ar: 'البنك والنقدية' } },
  { type: 'receivable', label: { en: 'Receivable', ar: 'الذمم المدينة' } },
  { type: 'current_asset', label: { en: 'Current assets', ar: 'الأصول المتداولة' } },
  { type: 'fixed_asset', label: { en: 'Fixed assets', ar: 'الأصول الثابتة' } },
  { type: 'payable', label: { en: 'Payable', ar: 'الذمم الدائنة' } },
  { type: 'current_liability', label: { en: 'Current liabilities', ar: 'الالتزامات المتداولة' } },
  { type: 'tax', label: { en: 'Tax', ar: 'الضرائب' } },
  { type: 'equity', label: { en: 'Equity', ar: 'حقوق الملكية' } },
  { type: 'income', label: { en: 'Income', ar: 'الإيرادات' } },
  { type: 'cost_of_sales', label: { en: 'Cost of sales', ar: 'تكلفة المبيعات' } },
  { type: 'expense', label: { en: 'Expenses', ar: 'المصروفات' } },
];
export const typeLabel = (type: AccountType) => TYPES.find((each) => each.type === type)!.label;

export const KINDS: Record<JournalKind, Text> = {
  sales: { en: 'Sales', ar: 'المبيعات' },
  purchases: { en: 'Purchases', ar: 'المشتريات' },
  bank: { en: 'Bank', ar: 'البنك' },
  cash: { en: 'Cash', ar: 'النقدية' },
  general: { en: 'General', ar: 'عامة' },
};

export const languageNames: Record<Language, string> = { en: 'English', ar: 'العربية' };

export const text = {
  accounts: { en: 'Chart of accounts', ar: 'دليل الحسابات' },
  entries: { en: 'Journal entries', ar: 'القيود اليومية' },
  journals: { en: 'Journals', ar: 'اليوميات' },
  periods: { en: 'Periods and closing', ar: 'الفترات والإقفال' },
  code: { en: 'Code', ar: 'الرمز' },
  name: { en: 'Name', ar: 'الاسم' },
  type: { en: 'Type', ar: 'النوع' },
  kind: { en: 'Kind', ar: 'النوع' },
  balance: { en: 'Balance', ar: 'الرصيد' },
  debit: { en: 'Debit', ar: 'مدين' },
  credit: { en: 'Credit', ar: 'دائن' },
  debits: { en: 'Debits', ar: 'إجمالي المدين' },
  credits: { en: 'Credits', ar: 'إجمالي الدائن' },
  difference: { en: 'Difference', ar: 'الفرق' },
  dr: { en: 'Dr', ar: 'مدين' },
  cr: { en: 'Cr', ar: 'دائن' },
  archived: { en: 'Archived', ar: 'مؤرشف' },
  active: { en: 'Active', ar: 'نشط' },
  all: { en: 'All', ar: 'الكل' },
  status: { en: 'Status', ar: 'الحالة' },
  draft: { en: 'Draft', ar: 'مسودة' },
  posted: { en: 'Posted', ar: 'مرحّل' },
  reversed: { en: 'Reversed', ar: 'معكوس' },
  date: { en: 'Date', ar: 'التاريخ' },
  journal: { en: 'Journal', ar: 'اليومية' },
  memo: { en: 'Memo', ar: 'البيان' },
  number: { en: 'Number', ar: 'الرقم' },
  account: { en: 'Account', ar: 'الحساب' },
  description: { en: 'Description', ar: 'الوصف' },
  total: { en: 'Total', ar: 'الإجمالي' },
  save: { en: 'Save', ar: 'حفظ' },
  saved: { en: 'Saved', ar: 'تم الحفظ' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  ledger: { en: 'See its ledger', ar: 'عرض دفتره' },
} satisfies Record<string, Text>;

/** Fills {name} in a text. */
export const filled = (words: string, values: Record<string, string | number>) =>
  words.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all));

/** A calendar day ("2026-12-24") as the store's people read it, the same day wherever the browser is. */
export function useDay() {
  const { language } = useDashboard();
  return (day: string) =>
    new Intl.DateTimeFormat(localeFor(language), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${day}T00:00:00Z`));
}

/** A balance on its side: 1,200.00 Dr, or nothing to say for zero. */
export function Balance({ debit, credit, currency }: { debit: number; credit: number; currency?: string }) {
  const { say, money } = useDashboard();
  const net = debit - credit;
  if (net === 0) {
    return (
      <span className="balance soft">
        {money(0, currency)}
        <small />
      </span>
    );
  }
  return (
    <span className="balance">
      {money(Math.abs(net), currency)}
      <small>{say(net > 0 ? text.dr : text.cr)}</small>
    </span>
  );
}

/** The name in the person's language, after the code: "1010 Bank". */
export function useAccountName() {
  const { own } = useDashboard();
  return (account: Pick<Account, 'code' | 'name'>) => `${account.code} ${own(account.name)}`;
}
