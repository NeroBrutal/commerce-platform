import { settings } from './settings.js';

export type Language = 'en' | 'ar';
export type Texts = Partial<Record<Language, string>>;

export interface Shop {
  name: string;
  currency: string;
  languages: Language[];
  brand: { logoUrl: string | null; color: string; tagline: Texts };
}
export interface Product {
  id: string;
  slug: string;
  title: Texts;
  description: Texts;
  price: number;
  pictureUrl: string | null;
}

/** Reads the store from the API with this website's key. Null when there is no such thing. */
async function read<T>(path: string): Promise<T | null> {
  const { API_INTERNAL_URL, WEBSITE_KEY } = settings();
  const response = await fetch(`${API_INTERNAL_URL}/v1/shop${path}`, {
    headers: { 'x-website-key': WEBSITE_KEY },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return null;
  // The store has switched its products off: the website stays up, with nothing on sale.
  if (response.status === 403 && path) return null;
  if (!response.ok) throw new Error(`The API answered ${response.status} to /shop${path}`);
  return (await response.json()) as T;
}

export const readShop = async () => (await read<Shop>(''))!;
export const readProduct = (slug: string) => read<Product>(`/products/${encodeURIComponent(slug)}`);
export const readProducts = async (after: string | null) =>
  (await read<{ items: Product[]; nextCursor: string | null }>(
    `/products?limit=24${after ? `&after=${encodeURIComponent(after)}` : ''}`,
  )) ?? { items: [], nextCursor: null };

export const inLanguage = (texts: Texts, language: Language) =>
  texts[language] || Object.values(texts).find(Boolean) || '';

const locale = (language: Language) => (language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB');

/** Amounts are whole numbers of the smallest unit, which is a hundredth of most currencies but not of all. */
export function formatPrice(amount: number, currency: string, language: Language): string {
  const format = new Intl.NumberFormat(locale(language), { style: 'currency', currency, currencyDisplay: 'code' });
  return format.format(amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

export const decimalPrice = (amount: number, currency: string) => {
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return (amount / 10 ** digits).toFixed(digits);
};
