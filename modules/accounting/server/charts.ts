import type { AccountType, JournalKind } from './tables.js';

/**
 * The accounts a store starts with, by country. Every country gets the same base chart; they differ only in their tax
 * accounts. These are a sensible starting point, not an official or legal chart: no country here requires one, and
 * staff add, rename and archive accounts as their accountant prefers. Tax rates are not part of a chart (see 6.4).
 */
export interface ChartAccount {
  code: string;
  name: { en: string; ar: string };
  type: AccountType;
  /** What the platform finds it by, whatever it is called later. */
  role?: string;
}

const account = (code: string, en: string, ar: string, type: AccountType, role?: string): ChartAccount =>
  role ? { code, name: { en, ar }, type, role } : { code, name: { en, ar }, type };

const BEFORE_TAX: ChartAccount[] = [
  account('1000', 'Cash on hand', 'النقدية في الصندوق', 'bank_cash', 'cash'),
  account('1010', 'Bank', 'البنك', 'bank_cash', 'bank'),
  account('1100', 'Accounts receivable', 'الذمم المدينة', 'receivable', 'receivable'),
  account('1200', 'Inventory', 'المخزون', 'current_asset', 'inventory'),
  account('1300', 'Prepaid expenses', 'المصروفات المدفوعة مقدماً', 'current_asset'),
  account('1500', 'Equipment', 'المعدات', 'fixed_asset'),
  account('1510', 'Furniture and fittings', 'الأثاث والتجهيزات', 'fixed_asset'),
  account('1590', 'Accumulated depreciation', 'مجمع الإهلاك', 'fixed_asset'),
  account('2000', 'Accounts payable', 'الذمم الدائنة', 'payable', 'payable'),
  account('2100', 'Accrued expenses', 'المصروفات المستحقة', 'current_liability'),
  account('2200', 'Customer advances', 'دفعات مقدمة من العملاء', 'current_liability'),
  account('2300', 'Salaries payable', 'الرواتب المستحقة', 'current_liability'),
  account('2400', 'Loans', 'القروض', 'current_liability'),
];

const AFTER_TAX: ChartAccount[] = [
  account('3000', 'Owner’s capital', 'رأس مال المالك', 'equity', 'capital'),
  account('3100', 'Owner’s drawings', 'مسحوبات المالك', 'equity'),
  account('3200', 'Retained earnings', 'الأرباح المحتجزة', 'equity', 'retained_earnings'),
  account('4000', 'Sales', 'المبيعات', 'income', 'sales'),
  account('4100', 'Shipping charged', 'إيرادات الشحن', 'income', 'shipping_income'),
  account('4200', 'Discounts given', 'الخصومات الممنوحة', 'income', 'discounts'),
  account('4900', 'Other income', 'إيرادات أخرى', 'income'),
  account('5000', 'Cost of goods sold', 'تكلفة البضاعة المباعة', 'cost_of_sales', 'cost_of_goods'),
  account('5100', 'Shipping and delivery costs', 'تكاليف الشحن والتوصيل', 'cost_of_sales'),
  account('6000', 'Salaries and wages', 'الرواتب والأجور', 'expense'),
  account('6100', 'Rent', 'الإيجار', 'expense'),
  account('6200', 'Utilities', 'المرافق', 'expense'),
  account('6300', 'Marketing and advertising', 'التسويق والإعلان', 'expense'),
  account('6400', 'Payment fees', 'رسوم الدفع', 'expense', 'payment_fees'),
  account('6500', 'Software and subscriptions', 'البرامج والاشتراكات', 'expense'),
  account('6600', 'Office supplies', 'اللوازم المكتبية', 'expense'),
  account('6700', 'Bank charges', 'الرسوم البنكية', 'expense'),
  account('6800', 'Depreciation', 'الإهلاك', 'expense'),
  account('6900', 'Other expenses', 'مصروفات أخرى', 'expense'),
];

const VAT = [
  account('2500', 'Output VAT', 'ضريبة القيمة المضافة على المبيعات', 'tax', 'vat_out'),
  account('2510', 'Input VAT', 'ضريبة القيمة المضافة على المشتريات', 'tax', 'vat_in'),
];
const GST = [
  account('2500', 'Output CGST', 'ضريبة CGST على المبيعات', 'tax', 'cgst_out'),
  account('2501', 'Output SGST', 'ضريبة SGST على المبيعات', 'tax', 'sgst_out'),
  account('2502', 'Output IGST', 'ضريبة IGST على المبيعات', 'tax', 'igst_out'),
  account('2510', 'Input CGST', 'ضريبة CGST على المشتريات', 'tax', 'cgst_in'),
  account('2511', 'Input SGST', 'ضريبة SGST على المشتريات', 'tax', 'sgst_in'),
  account('2512', 'Input IGST', 'ضريبة IGST على المشتريات', 'tax', 'igst_in'),
];
const SALES_TAX = [
  account('2500', 'Sales tax collected', 'ضريبة المبيعات المحصلة', 'tax', 'tax_out'),
  account('2510', 'Sales tax paid', 'ضريبة المبيعات المدفوعة', 'tax', 'tax_in'),
];

export const CHARTS = {
  /** Countries with VAT: the United Arab Emirates, Saudi Arabia, Bahrain and Oman. */
  vat: { label: { en: 'Gulf, with VAT', ar: 'الخليج، مع ضريبة القيمة المضافة' }, tax: VAT },
  /** Gulf countries without VAT: Kuwait and Qatar. */
  'no-tax': { label: { en: 'Gulf, without VAT', ar: 'الخليج، بدون ضريبة القيمة المضافة' }, tax: [] },
  india: { label: { en: 'India, with GST', ar: 'الهند، مع ضريبة السلع والخدمات' }, tax: GST },
  base: { label: { en: 'International', ar: 'دولي' }, tax: SALES_TAX },
} satisfies Record<string, { label: { en: string; ar: string }; tax: ChartAccount[] }>;
export type ChartId = keyof typeof CHARTS;

const BY_COUNTRY: Record<string, ChartId> = {
  AE: 'vat',
  SA: 'vat',
  BH: 'vat',
  OM: 'vat',
  KW: 'no-tax',
  QA: 'no-tax',
  IN: 'india',
};

/** The chart for a store in a country (ISO 3166 code). */
export const chartFor = (country: string): ChartId => BY_COUNTRY[country.toUpperCase()] ?? 'base';

/** Every account of a chart, ordered by code. */
export const accountsOf = (chart: ChartId): ChartAccount[] =>
  [...BEFORE_TAX, ...CHARTS[chart].tax, ...AFTER_TAX].sort((a, b) => a.code.localeCompare(b.code));

export interface ChartJournal {
  code: string;
  name: { en: string; ar: string };
  kind: JournalKind;
}

/** The journals every store starts with. Each one's role is its kind. */
export const JOURNALS: ChartJournal[] = [
  { code: 'SAL', name: { en: 'Sales', ar: 'المبيعات' }, kind: 'sales' },
  { code: 'PUR', name: { en: 'Purchases', ar: 'المشتريات' }, kind: 'purchases' },
  { code: 'BNK', name: { en: 'Bank', ar: 'البنك' }, kind: 'bank' },
  { code: 'CSH', name: { en: 'Cash', ar: 'النقدية' }, kind: 'cash' },
  { code: 'GEN', name: { en: 'General', ar: 'القيود العامة' }, kind: 'general' },
];
