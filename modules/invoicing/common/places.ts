/**
 * The places and tax numbers the tax rules need, shared by the server and the dashboard (so nothing here imports
 * anything). Sources are in docs/tax.md.
 */

type Text = { en: string; ar: string };

/** The tax returns the platform builds, one per country it knows. */
export const SCHEMES = ['ae_vat', 'sa_vat', 'in_gst'] as const;
export type Scheme = (typeof SCHEMES)[number];

/** The country each return is for. */
export const SCHEME_COUNTRY: Record<Scheme, string> = { ae_vat: 'AE', sa_vat: 'SA', in_gst: 'IN' };
export const schemeOf = (country: string): Scheme | null =>
  (Object.entries(SCHEME_COUNTRY).find(([, code]) => code === country)?.[0] as Scheme | undefined) ?? null;

/**
 * The emirates, in the order of boxes 1a to 1g of the FTA's VAT 201 return. A UAE store reports its standard-rated
 * sales in the emirate of its establishment most closely connected to the supply.
 */
export const EMIRATES: { code: string; box: string; name: Text }[] = [
  { code: 'abu_dhabi', box: '1a', name: { en: 'Abu Dhabi', ar: 'أبوظبي' } },
  { code: 'dubai', box: '1b', name: { en: 'Dubai', ar: 'دبي' } },
  { code: 'sharjah', box: '1c', name: { en: 'Sharjah', ar: 'الشارقة' } },
  { code: 'ajman', box: '1d', name: { en: 'Ajman', ar: 'عجمان' } },
  { code: 'umm_al_quwain', box: '1e', name: { en: 'Umm Al Quwain', ar: 'أم القيوين' } },
  { code: 'ras_al_khaimah', box: '1f', name: { en: 'Ras Al Khaimah', ar: 'رأس الخيمة' } },
  { code: 'fujairah', box: '1g', name: { en: 'Fujairah', ar: 'الفجيرة' } },
];

/**
 * India's states and union territories by their GST code, the first two characters of every GSTIN. Proper names stay
 * as they are in Arabic. 25 (Daman and Diu) and 28 (Andhra Pradesh before 2014) are no longer given.
 */
export const INDIAN_STATES: { code: string; name: string }[] = [
  ['01', 'Jammu and Kashmir'],
  ['02', 'Himachal Pradesh'],
  ['03', 'Punjab'],
  ['04', 'Chandigarh'],
  ['05', 'Uttarakhand'],
  ['06', 'Haryana'],
  ['07', 'Delhi'],
  ['08', 'Rajasthan'],
  ['09', 'Uttar Pradesh'],
  ['10', 'Bihar'],
  ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'],
  ['13', 'Nagaland'],
  ['14', 'Manipur'],
  ['15', 'Mizoram'],
  ['16', 'Tripura'],
  ['17', 'Meghalaya'],
  ['18', 'Assam'],
  ['19', 'West Bengal'],
  ['20', 'Jharkhand'],
  ['21', 'Odisha'],
  ['22', 'Chhattisgarh'],
  ['23', 'Madhya Pradesh'],
  ['24', 'Gujarat'],
  ['26', 'Dadra and Nagar Haveli and Daman and Diu'],
  ['27', 'Maharashtra'],
  ['29', 'Karnataka'],
  ['30', 'Goa'],
  ['31', 'Lakshadweep'],
  ['32', 'Kerala'],
  ['33', 'Tamil Nadu'],
  ['34', 'Puducherry'],
  ['35', 'Andaman and Nicobar Islands'],
  ['36', 'Telangana'],
  ['37', 'Andhra Pradesh'],
  ['38', 'Ladakh'],
  ['97', 'Other Territory'],
].map(([code, name]) => ({ code: code!, name: name! }));

export const isEmirate = (code: string) => EMIRATES.some((each) => each.code === code);
export const isIndianState = (code: string) => INDIAN_STATES.some((each) => each.code === code);

/** A place's name: an emirate in the language asked for, an Indian state as it is written. */
export function placeName(scheme: Scheme | null, code: string | null, language: 'en' | 'ar') {
  if (!code) return '';
  if (scheme === 'ae_vat') return EMIRATES.find((each) => each.code === code)?.name[language] ?? code;
  return INDIAN_STATES.find((each) => each.code === code)?.name ?? code;
}

/** A tax number as it is stored: capitals, without spaces or dashes. */
export const cleanTaxNumber = (value: string) => value.replace(/[\s-]/g, '').toUpperCase();

/**
 * What is wrong with a tax number from `country`, or null when it looks right. Only its shape is checked, not whether
 * the authority issued it:
 * - UAE: a TRN of 15 digits.
 * - Saudi Arabia: 15 digits that start and end with 3 (ZATCA).
 * - India: a GSTIN of 15 characters, a state code, the 10-character PAN, two for the entity and a check character
 *   (CGST Rules, rule 10).
 * Numbers from other countries are kept as they are typed.
 */
export function taxNumberProblem(country: string | null, value: string): string | null {
  const number = cleanTaxNumber(value);
  if (country === 'AE' && !/^\d{15}$/.test(number)) return 'Enter the 15 digits of the TRN';
  if (country === 'SA' && !/^3\d{13}3$/.test(number))
    return 'Enter the 15 digits of the VAT number, which start and end with 3';
  if (country === 'IN') {
    if (!/^\d{2}[A-Z0-9]{13}$/.test(number)) return 'Enter the 15 characters of the GSTIN';
    if (!isIndianState(number.slice(0, 2))) return 'The GSTIN starts with a state code that does not exist';
  }
  if (number.length > 40) return 'Use at most 40 characters';
  return null;
}
