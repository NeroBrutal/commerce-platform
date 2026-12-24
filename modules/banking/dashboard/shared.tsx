import { localeFor, useDashboard, type Text } from '@commerce/ui';

export type Name = Partial<Record<string, string>>;
export interface AccountRef {
  id: string;
  code: string;
  name: Name;
}

export interface BankAccount {
  id: string;
  name: string;
  bank: string;
  numberEnd: string;
  archived: boolean;
  account: AccountRef;
  currency: string;
  bookBalance: number;
  statementBalance: number | null;
  statementDate: string | null;
  toMatch: number;
  toMatchIn: number;
  toMatchOut: number;
  matched: number;
  notOnStatement: number;
  lastImport: string | null;
}

export interface ChartAccount extends AccountRef {
  type: string;
  role: string | null;
  archived: boolean;
}

export interface LedgerLine {
  id: string;
  entryId: string;
  number: string | null;
  date: string;
  memo: string;
  amount: number;
}

export type MatchItem =
  | { kind: 'ledger'; lineId: string }
  | { kind: 'document'; documentId: string; amount: number }
  | { kind: 'advance'; side: 'sales' | 'purchases'; partyId: string; amount: number }
  | { kind: 'account'; accountId: string; amount: number; memo: string };

export interface SuggestedDocument {
  id: string;
  kind: string;
  number: string;
  party: { id: string; name: string };
  open: number;
  paid: number;
}

export interface Suggestion {
  kind: 'ledger' | 'documents' | 'rule';
  sure: boolean;
  items: MatchItem[];
  ledger?: LedgerLine;
  documents?: SuggestedDocument[];
  rule?: { id: string; contains: string; account: AccountRef; memo: string };
}

export interface Line {
  id: string;
  bankAccountId: string;
  date: string;
  description: string;
  reference: string;
  amount: number;
  balance: number | null;
  matched: boolean;
  suggestions: Suggestion[];
  matches: {
    id: string;
    made: 'ledger' | 'payment' | 'advance' | 'entry';
    line: LedgerLine;
    source: { label: Name; path: string } | null;
    reversed: boolean;
  }[];
}

export interface Statement {
  id: string;
  fileName: string;
  firstDate: string;
  lastDate: string;
  lines: number;
  skipped: number;
  matched: number;
  importedAt: string;
}

export interface Rule {
  id: string;
  contains: string;
  direction: 'in' | 'out' | 'both';
  account: AccountRef;
  memo: string;
  bankAccount: { id: string; name: string } | null;
}

/** Invoices and supplier credits bring money in; bills and credit notes take it out. */
export const MONEY_IN_KINDS = ['invoice', 'supplier_credit'];

export const text = {
  bankAccounts: { en: 'Bank accounts', ar: 'الحسابات البنكية' },
  rules: { en: 'Bank rules', ar: 'قواعد البنك' },
  date: { en: 'Date', ar: 'التاريخ' },
  description: { en: 'Description', ar: 'البيان' },
  reference: { en: 'Reference', ar: 'المرجع' },
  amount: { en: 'Amount', ar: 'المبلغ' },
  balance: { en: 'Balance', ar: 'الرصيد' },
  account: { en: 'Account', ar: 'الحساب' },
  memo: { en: 'Memo', ar: 'الوصف' },
  name: { en: 'Name', ar: 'الاسم' },
  bank: { en: 'Bank', ar: 'البنك' },
  numberEnd: { en: 'Last 4 of the account number', ar: 'آخر 4 من رقم الحساب' },
  bookBalance: { en: 'In the books', ar: 'في الدفاتر' },
  statementBalance: { en: 'On the statement', ar: 'في كشف الحساب' },
  toMatch: { en: 'To match', ar: 'للمطابقة' },
  matched: { en: 'Matched', ar: 'مطابقة' },
  statements: { en: 'Statements', ar: 'كشوف الحساب' },
  moneyIn: { en: 'Money in', ar: 'وارد' },
  moneyOut: { en: 'Money out', ar: 'صادر' },
  both: { en: 'Both', ar: 'الاتجاهان' },
  save: { en: 'Save', ar: 'حفظ' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  remove: { en: 'Remove', ar: 'حذف' },
  change: { en: 'Change', ar: 'تعديل' },
  choose: { en: 'Choose', ar: 'اختيار' },
  allAccounts: { en: 'Every bank account', ar: 'كل الحسابات البنكية' },
  import: { en: 'Import statement', ar: 'استيراد كشف حساب' },
  badAmount: { en: 'Enter an amount, such as 12.50', ar: 'أدخل مبلغاً، مثل 12.50' },
  noMatch: { en: 'Nothing matches', ar: 'لا يوجد ما يطابق' },
} satisfies Record<string, Text>;

/** Fills {name} in a text. */
export const filled = (words: string, values: Record<string, string | number>) =>
  words.replace(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all));

/** A text with a count in it, in its form for one or for more: "1 line", "3 lines". */
export interface Counted {
  one: Text;
  other: Text;
}
export function useCount() {
  const { say } = useDashboard();
  return (count: number, forms: Counted) => filled(say(count === 1 ? forms.one : forms.other), { count });
}

/** "4000 Sales". */
export function useAccountName() {
  const { own } = useDashboard();
  return (account: Pick<AccountRef, 'code' | 'name'>) => `${account.code} ${own(account.name)}`;
}

/** A day as "3 Dec 2026", in the dashboard's language. */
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

/** "Gulf Bank · ••4821". */
export function accountNote(account: Pick<BankAccount, 'bank' | 'numberEnd'>) {
  return [account.bank, account.numberEnd ? `••${account.numberEnd}` : ''].filter(Boolean).join(' · ');
}

/** What an item adds to the line: money in above zero. */
export function signedOf(item: MatchItem, ledger: Map<string, number>, documentKinds: Map<string, string>) {
  switch (item.kind) {
    case 'ledger':
      return ledger.get(item.lineId) ?? 0;
    case 'document':
      return MONEY_IN_KINDS.includes(documentKinds.get(item.documentId) ?? '') ? item.amount : -item.amount;
    case 'advance':
      return item.side === 'sales' ? item.amount : -item.amount;
    case 'account':
      return item.amount;
  }
}
