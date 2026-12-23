import type { Picture, Texts } from './shop.js';

/** What a product comes in, as the website sees it: only the values some variant on sale has (docs/variants.md). */
export interface ShopOption {
  id: string;
  name: Texts;
  kind: 'plain' | 'colour';
  values: { id: string; name: Texts; swatch: string | null; picture: Picture | null }[];
}
export interface ShopVariant {
  id: string;
  /** Its value of each option, in the options' order. */
  values: string[];
  title: Texts;
  price: number;
  picture: Picture | null;
}

/** The variant asked for in the address, or the first on sale. */
export const chosenOf = (variants: ShopVariant[], asked: string | null) =>
  variants.find((variant) => variant.id === asked) ?? variants[0];

/**
 * Where choosing `value` for option `position` leads from `from`: the variant with the same other values, or else the
 * one that keeps the most of them. `exact` says whether the other values could all be kept.
 */
export function choiceOf(variants: ShopVariant[], from: ShopVariant, position: number, value: string) {
  const having = variants.filter((variant) => variant.values[position] === value);
  const kept = (variant: ShopVariant) =>
    variant.values.filter((each, i) => i !== position && each === from.values[i]).length;
  const best = having.reduce<ShopVariant | undefined>(
    (found, each) => (!found || kept(each) > kept(found) ? each : found),
    undefined,
  );
  return best && { variant: best, exact: kept(best) === from.values.length - 1 };
}

/** The lowest and highest price on sale, for search engines. */
export const priceRange = (variants: ShopVariant[]) => ({
  low: Math.min(...variants.map((variant) => variant.price)),
  high: Math.max(...variants.map((variant) => variant.price)),
});
