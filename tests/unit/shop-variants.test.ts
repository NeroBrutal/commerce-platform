import { describe, expect, it } from 'vitest';
import { choiceOf, chosenOf, priceRange, type ShopVariant } from '../../apps/storefront/src/lib/variants.js';

// Colour (sand, navy) × size (s, l); navy in small is not sold.
const variant = (id: string, values: string[], price = 100): ShopVariant => ({
  id,
  values,
  title: { en: values.join(' / ') },
  price,
  picture: null,
});
const sandS = variant('1', ['sand', 's']);
const sandL = variant('2', ['sand', 'l'], 120);
const navyL = variant('3', ['navy', 'l'], 120);
const variants = [sandS, sandL, navyL];

describe('choosing a variant on the website', () => {
  it('shows the one in the address, or the first', () => {
    expect(chosenOf(variants, '3')).toBe(navyL);
    expect(chosenOf(variants, 'gone')).toBe(sandS);
    expect(chosenOf(variants, null)).toBe(sandS);
  });

  it('keeps the other values when it can, and says when it cannot', () => {
    expect(choiceOf(variants, sandS, 1, 'l')).toEqual({ variant: sandL, exact: true });
    expect(choiceOf(variants, sandL, 0, 'navy')).toEqual({ variant: navyL, exact: true });
    // Navy comes only in large: choosing it from small changes the size too.
    expect(choiceOf(variants, sandS, 0, 'navy')).toEqual({ variant: navyL, exact: false });
    expect(choiceOf(variants, sandS, 0, 'olive')).toBeUndefined();
  });

  it('gives search engines the range of prices', () => {
    expect(priceRange(variants)).toEqual({ low: 100, high: 120 });
  });
});
