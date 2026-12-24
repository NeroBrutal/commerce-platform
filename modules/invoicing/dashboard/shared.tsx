import { Badge, localeFor, useDashboard, type Text, type Tone } from '@commerce/ui';

export type Side = 'sales' | 'purchases';
export type Kind = 'invoice' | 'credit_note' | 'bill' | 'supplier_credit';
export type State = 'draft' | 'unpaid' | 'partly_paid' | 'paid' | 'overdue' | 'cancelled';
type Name = Partial<Record<string, string>>;

export interface DocumentRow {
  id: string;
  kind: Kind;
  number: string | null;
  status: 'draft' | 'posted' | 'cancelled';
  state: State;
  party: { id: string; name: string };
  date: string;
  dueDate: string;
  reference: string;
  currency: string;
  subtotal: number;
  tax: number;
  total: number;
  settled: number;
  open: number;
}

interface Numbered {
  id: string;
  number: string | null;
}

export interface Document extends DocumentRow {
  party: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    city: string | null;
    country: string | null;
    taxNumber: string | null;
    /** India: the state's GST code. */
    region: string | null;
  };
  notes: string;
  /** India: where the supply is made. */
  place: { code: string; name: string } | null;
  /** The store's registration on the document's date: it is a tax invoice. */
  seller: {
    scheme: Scheme;
    taxNumber: string;
    legalName: string;
    address: string;
    placeName: Text;
  } | null;
  lines: {
    id: string;
    description: string;
    quantity: string;
    unitPrice: number;
    account: { id: string; code: string; name: Name };
    tax: { id: string; name: Name; rateText: string } | null;
    kind: TaxKind | null;
    /** India: the HSN or SAC code. */
    code: string | null;
    net: number;
    taxAmount: number;
  }[];
  taxes: { name: string; rate: number; rateText: string; amount: number; reverseCharge: boolean }[];
  credits: Numbered | null;
  entry: Numbered | null;
  cancelEntry: Numbered | null;
  payments: {
    id: string;
    date: string;
    amount: number;
    account: { id: string; code: string; name: Name };
    entry: Numbered;
    cancelEntry: Numbered | null;
    cancelled: boolean;
  }[];
  creditUses: {
    id: string;
    amount: number;
    createdAt: string;
    /** What it was taken from: a credit, or an advance (whose number is its ledger entry's). */
    other: { id: string; number: string | null; kind: Kind | 'advance' };
  }[];
  createdAt: string;
  postedAt: string | null;
  cancelledAt: string | null;
  today: string;
}

export interface Account {
  id: string;
  code: string;
  name: Name;
  type: string;
  role: string | null;
  archived: boolean;
}

export interface TaxPart {
  name: string;
  rate: number;
  salesAccountId: string | null;
  purchasesAccountId: string | null;
}

export type TaxKind = 'standard' | 'zero' | 'exempt' | 'out_of_scope' | 'reverse_charge';
export type Scheme = 'ae_vat' | 'sa_vat' | 'in_gst';

export interface Tax {
  id: string;
  name: Name;
  applies: 'sales' | 'purchases' | 'both';
  kind: TaxKind;
  parts: TaxPart[];
  /** India: the parts on a supply to another state (IGST), in place of `parts`. */
  interState: TaxPart[] | null;
  rate: number;
  rateText: string;
  archived: boolean;
}

/** The kinds of rate, as the returns sort them. */
export const TAX_KIND_WORDS: Record<TaxKind, Text> = {
  standard: { en: 'Taxed', ar: 'خاضعة للضريبة' },
  zero: { en: 'Zero-rated', ar: 'نسبة صفر' },
  exempt: { en: 'Exempt', ar: 'معفاة' },
  out_of_scope: { en: 'Out of scope', ar: 'خارج النطاق' },
  reverse_charge: { en: 'Reverse charge', ar: 'احتساب عكسي' },
};

/** The store's tax registration, as Invoicing gives it. */
export interface Registration {
  scheme: Scheme | null;
  country: string;
  registered: {
    taxNumber: string;
    legalName: string;
    address: string;
    place: string | null;
    placeName: Text;
    period: 'monthly' | 'quarterly';
    startsOn: string;
  } | null;
  filedThrough: string | null;
  places: { code: string; name: Text }[];
}

/** What each country calls the tax number. */
export const TAX_NUMBER_WORDS: Record<Scheme, Text> = {
  ae_vat: { en: 'TRN', ar: 'رقم التسجيل الضريبي' },
  sa_vat: { en: 'VAT number', ar: 'الرقم الضريبي' },
  in_gst: { en: 'GSTIN', ar: 'GSTIN' },
};

export interface Supplier {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  taxNumber: string | null;
  /** India: the state's GST code. */
  region: string | null;
  archived: boolean;
  createdAt: string;
}

/** Money paid before an invoice or bill, kept to be used on one later. */
export interface Advance {
  id: string;
  side: Side;
  party: { id: string; name: string };
  date: string;
  amount: number;
  used: number;
  left: number;
  account: Pick<Account, 'id' | 'code' | 'name'>;
  entry: { id: string; number: string };
  cancelEntry: { id: string; number: string } | null;
  cancelled: boolean;
  uses: { id: string; amount: number; document: { id: string; number: string | null } }[];
}

/** What each side is called and where it lives. */
export const SIDES: Record<
  Side,
  {
    path: string;
    api: string;
    /** Where its advances are kept. */
    advances: string;
    permission: string;
    title: Text;
    kinds: [Kind, Kind];
    party: Text;
    choose: Text;
    lineRole: string;
  }
> = {
  sales: {
    path: '/invoices',
    api: '/invoicing/invoices',
    advances: '/invoicing/customer-advances',
    permission: 'invoicing.sales',
    title: { en: 'Invoices', ar: 'الفواتير' },
    kinds: ['invoice', 'credit_note'],
    party: { en: 'Customer', ar: 'العميل' },
    choose: { en: 'Choose a customer', ar: 'اختر عميلاً' },
    lineRole: 'sales',
  },
  purchases: {
    path: '/bills',
    api: '/invoicing/bills',
    advances: '/invoicing/supplier-advances',
    permission: 'invoicing.purchases',
    title: { en: 'Bills', ar: 'فواتير الموردين' },
    kinds: ['bill', 'supplier_credit'],
    party: { en: 'Supplier', ar: 'المورد' },
    choose: { en: 'Choose a supplier', ar: 'اختر مورداً' },
    lineRole: 'cost_of_goods',
  },
};

export const KINDS: Record<Kind, { label: Text; credit: boolean; side: Side }> = {
  invoice: { label: { en: 'Invoice', ar: 'فاتورة' }, credit: false, side: 'sales' },
  credit_note: { label: { en: 'Credit note', ar: 'إشعار دائن' }, credit: true, side: 'sales' },
  bill: { label: { en: 'Bill', ar: 'فاتورة مورد' }, credit: false, side: 'purchases' },
  supplier_credit: { label: { en: 'Supplier credit', ar: 'إشعار دائن من مورد' }, credit: true, side: 'purchases' },
};

const STATES: Record<State, { label: Text; tone: Tone }> = {
  draft: { label: { en: 'Draft', ar: 'مسودة' }, tone: 'waiting' },
  unpaid: { label: { en: 'Unpaid', ar: 'غير مدفوعة' }, tone: 'neutral' },
  partly_paid: { label: { en: 'Partly paid', ar: 'مدفوعة جزئياً' }, tone: 'moving' },
  paid: { label: { en: 'Paid', ar: 'مدفوعة' }, tone: 'good' },
  overdue: { label: { en: 'Overdue', ar: 'متأخرة' }, tone: 'bad' },
  cancelled: { label: { en: 'Cancelled', ar: 'ملغاة' }, tone: 'neutral' },
};

/** A credit is "Used" or "Refunded" once nothing is left of it, rather than "Paid". */
const CREDIT_STATES: Partial<Record<State, Text>> = {
  unpaid: { en: 'Not used', ar: 'غير مستخدم' },
  partly_paid: { en: 'Partly used', ar: 'مستخدم جزئياً' },
  paid: { en: 'Used', ar: 'مستخدم' },
  overdue: { en: 'Not used', ar: 'غير مستخدم' },
};

export function StateBadge({ document }: { document: Pick<DocumentRow, 'state' | 'kind'> }) {
  const { say } = useDashboard();
  const state = STATES[document.state];
  const credit = KINDS[document.kind].credit ? CREDIT_STATES[document.state] : undefined;
  const tone = credit && document.state === 'overdue' ? 'neutral' : state.tone;
  return <Badge tone={tone}>{say(credit ?? state.label)}</Badge>;
}

export const text = {
  suppliers: { en: 'Suppliers', ar: 'الموردون' },
  taxes: { en: 'Tax rates', ar: 'نسب الضريبة' },
  number: { en: 'Number', ar: 'الرقم' },
  date: { en: 'Date', ar: 'التاريخ' },
  due: { en: 'Due', ar: 'الاستحقاق' },
  dueDate: { en: 'Due date', ar: 'تاريخ الاستحقاق' },
  status: { en: 'Status', ar: 'الحالة' },
  kind: { en: 'Kind', ar: 'النوع' },
  total: { en: 'Total', ar: 'الإجمالي' },
  subtotal: { en: 'Subtotal', ar: 'المجموع قبل الضريبة' },
  tax: { en: 'Tax', ar: 'الضريبة' },
  owed: { en: 'Still owed', ar: 'المتبقي' },
  settled: { en: 'Paid and credited', ar: 'المدفوع والمخصوم' },
  reference: { en: 'Reference', ar: 'المرجع' },
  notes: { en: 'Notes', ar: 'ملاحظات' },
  account: { en: 'Account', ar: 'الحساب' },
  amount: { en: 'Amount', ar: 'المبلغ' },
  description: { en: 'Description', ar: 'الوصف' },
  quantity: { en: 'Qty', ar: 'الكمية' },
  price: { en: 'Unit price', ar: 'سعر الوحدة' },
  noTax: { en: 'No tax', ar: 'بلا ضريبة' },
  name: { en: 'Name', ar: 'الاسم' },
  email: { en: 'Email', ar: 'البريد الإلكتروني' },
  phone: { en: 'Phone', ar: 'الهاتف' },
  city: { en: 'City', ar: 'المدينة' },
  country: { en: 'Country', ar: 'البلد' },
  taxNumber: { en: 'Tax number', ar: 'الرقم الضريبي' },
  archived: { en: 'Archived', ar: 'مؤرشف' },
  active: { en: 'Active', ar: 'نشط' },
  all: { en: 'All', ar: 'الكل' },
  save: { en: 'Save', ar: 'حفظ' },
  saved: { en: 'Saved', ar: 'تم الحفظ' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  entry: { en: 'Ledger entry', ar: 'قيد اليومية' },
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

/** The day `days` after `day`. */
export function dayAfter(day: string, days: number) {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** Today on the store's clock, as "2026-12-24". */
export const todayIn = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );

/** The account by its code and name: "4000 Sales". */
export function useAccountName() {
  const { own } = useDashboard();
  return (account: Pick<Account, 'code' | 'name'>) => `${account.code} ${own(account.name)}`;
}

/** A document's number, or what it is while it is a draft. */
export function useDocumentName() {
  const { say } = useDashboard();
  return (document: Pick<DocumentRow, 'number' | 'kind'>) =>
    document.number ?? `${say(KINDS[document.kind].label)} · ${say({ en: 'draft', ar: 'مسودة' })}`;
}

/** Each line's net and tax worked out as the server does: rounded on each line, halves up. */
export function lineAmounts(thousandths: number | null, unitPrice: number | null, tax: Tax | undefined) {
  if (thousandths === null || unitPrice === null) return { net: 0, parts: [] as number[] };
  const net = Math.round((thousandths * unitPrice) / 1000);
  return { net, parts: (tax?.parts ?? []).map((part) => Math.round((net * part.rate) / 10_000)) };
}

/** A quantity as thousandths: "1.5" is 1500; null when it is not one. */
export function thousandthsOf(typed: string): number | null {
  const value = typed.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(value)) return null;
  const [whole, part = ''] = value.split('.');
  const result = Number(whole) * 1000 + Number(part.padEnd(3, '0'));
  return result > 0 && result <= 1_000_000_000 ? result : null;
}
