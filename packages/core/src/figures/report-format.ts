/** How reports put numbers, changes and days into words, in a message or a PDF. */

export type Language = 'en' | 'ar';
type Text = Record<Language, string>;

export const localeOf = (language: Language) => (language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB');
export const said = (text: Partial<Text> | undefined, language: Language, fallback = '') =>
  text?.[language] || text?.en || text?.ar || fallback;

/** A number as people read it: money with its currency, counts with separators. */
export function valueOf(value: number | null | undefined, measure: string, currency: string, language: Language) {
  if (value == null) return '–';
  if (measure === 'money') {
    const digits =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(localeOf(language), { style: 'currency', currency }).format(value / 10 ** digits);
  }
  if (measure === 'percent') return new Intl.NumberFormat(localeOf(language), { style: 'percent' }).format(value);
  return new Intl.NumberFormat(localeOf(language)).format(value);
}

export const changeOf = (now: number | null | undefined, before: number | null | undefined, language: Language) =>
  now == null || before == null || before === 0
    ? undefined
    : new Intl.NumberFormat(localeOf(language), {
        style: 'percent',
        maximumFractionDigits: Math.abs((now - before) / before) < 0.1 ? 1 : 0,
        signDisplay: 'exceptZero',
      }).format((now - before) / Math.abs(before));

/** The days of a period on the store's clock, as "22 Dec 2026" or "1 – 7 Dec 2026". */
export function daysOf(from: Date, to: Date, zone: string, language: Language) {
  const format = new Intl.DateTimeFormat(localeOf(language), {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const last = new Date(to.getTime() - 1);
  const first = format.format(from);
  const end = format.format(last);
  return first === end ? first : format.formatRange(from, last);
}
