export type Language = 'en' | 'ar';
/** A text in every language of the dashboard. The type makes sure none is forgotten. */
export type Text = Record<Language, string>;

// Arabic with Latin digits, as is usual in the Gulf, so amounts and order numbers read the same in both languages.
export const localeFor = (language: Language) => (language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB');

/** How many decimals the currency has: 2 for AED, 3 for KWD, 0 for JPY. */
export const currencyDigits = (currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** 8900 in AED is "AED 89.00"; 8900 in KWD is "KWD 8.900". */
export function formatMoney(amount: number, currency: string, language: Language): string {
  return new Intl.NumberFormat(localeFor(language), { style: 'currency', currency, currencyDisplay: 'code' }).format(
    amount / 10 ** currencyDigits(currency),
  );
}

/** For a form field: 8900 in AED is "89.00". */
export const moneyToInput = (amount: number, currency: string) =>
  (amount / 10 ** currencyDigits(currency)).toFixed(currencyDigits(currency));

/** What someone typed, as the smallest unit. Null when it is not an amount this currency can have. */
export function moneyFromInput(typed: string, currency: string): number | null {
  const places = currencyDigits(currency);
  const match = /^(\d{1,10})(?:\.(\d*))?$/.exec(typed.trim().replaceAll(',', ''));
  if (!match || (match[2]?.length ?? 0) > places) return null;
  return Number(match[1]) * 10 ** places + Number((match[2] ?? '').padEnd(places, '0') || 0);
}

export const formatDate = (iso: string, language: Language) =>
  new Intl.DateTimeFormat(localeFor(language), { day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(iso),
  );

export const formatTime = (iso: string, language: Language) =>
  new Intl.DateTimeFormat(localeFor(language), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

export const formatNumber = (value: number, language: Language) =>
  new Intl.NumberFormat(localeFor(language)).format(value);

export const countryName = (code: string, language: Language) =>
  new Intl.DisplayNames([localeFor(language)], { type: 'region' }).of(code) ?? code;

/** A store's own text: the dashboard's language when the store has it, or whichever it does have. */
export const inLanguage = (text: Partial<Record<string, string>>, language: Language) =>
  text[language] || Object.values(text).find(Boolean) || '';

/** 48 230 bytes is "47 kB": one decimal below 10. */
export function formatBytes(bytes: number, language: Language): string {
  const [amount, unit] =
    bytes >= 1024 * 1024
      ? [bytes / 1024 / 1024, 'megabyte']
      : bytes >= 1024
        ? [bytes / 1024, 'kilobyte']
        : [bytes, 'byte'];
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: amount < 10 && unit !== 'byte' ? 1 : 0,
  }).format(amount);
}

/** The roles every store starts with. Roles a store makes keep the name it gave them. */
export const builtInRoles: Record<string, Text> = {
  Owner: { en: 'Owner', ar: 'مالك' },
  Manager: { en: 'Manager', ar: 'مدير' },
  Viewer: { en: 'Viewer', ar: 'مشاهد' },
};
