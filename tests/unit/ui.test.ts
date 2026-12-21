import { describe, expect, it } from 'vitest';
import { brandColors, contrast } from '../../packages/ui/src/brand.js';
import { formatMoney, inLanguage, moneyFromInput, moneyToInput } from '../../packages/ui/src/format.js';

const plain = (text: string) => text.replace(/[\u00a0\u200f\u200e]/g, ' ').trim();

describe('money', () => {
  it('follows how many decimals each currency has', () => {
    expect(plain(formatMoney(8900, 'AED', 'en'))).toBe('AED 89.00');
    expect(plain(formatMoney(8900, 'KWD', 'en'))).toBe('KWD 8.900');
    expect(plain(formatMoney(8900, 'JPY', 'en'))).toBe('JPY 8,900');
    expect(formatMoney(8900, 'AED', 'ar')).toContain('89.00');
  });
  it('is read back exactly, without rounding', () => {
    expect(moneyFromInput('1.15', 'AED')).toBe(115);
    expect(moneyFromInput('19.99', 'AED')).toBe(1999);
    expect(moneyFromInput('1,250', 'AED')).toBe(125000);
    expect(moneyFromInput('8.9', 'KWD')).toBe(8900);
    for (const wrong of ['', 'abc', '-5', '1.999', '1e3', '.5']) expect(moneyFromInput(wrong, 'AED')).toBeNull();
    expect(moneyFromInput(moneyToInput(1999, 'AED'), 'AED')).toBe(1999);
  });
});

describe('the brand colour', () => {
  it('can be read on both themes whatever is chosen', () => {
    for (const color of ['#ffffff', '#000000', '#ffe600', '#1f5f5b', '#8a4b2f', '#7f7f7f', '#0000ff']) {
      const { onBrand, inkLight, inkDark } = brandColors(color);
      expect(contrast(color, onBrand), color).toBeGreaterThanOrEqual(4);
      expect(contrast(inkLight, '#ffffff'), color).toBeGreaterThanOrEqual(4.5);
      expect(contrast(inkDark, '#1e2426'), color).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("a store's own text", () => {
  it('falls back to a language the store has', () => {
    expect(inLanguage({ en: 'Mug', ar: 'كوب' }, 'ar')).toBe('كوب');
    expect(inLanguage({ en: 'Mug', ar: '' }, 'ar')).toBe('Mug');
    expect(inLanguage({}, 'en')).toBe('');
  });
});
