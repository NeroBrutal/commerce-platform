import { describe, expect, it } from 'vitest';
import { brandColors, contrast } from '../../packages/ui/src/brand.js';
import { upload } from '../../packages/ui/src/api.js';
import { formatBytes, formatMoney, inLanguage, moneyFromInput, moneyToInput } from '../../packages/ui/src/format.js';
import { sizeFor, srcSetOf } from '../../packages/ui/src/media.js';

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

describe('pictures', () => {
  const picture = {
    sizes: [160, 480, 1200].map((width) => ({ width, url: `https://files.test/p/${width}.webp` })),
  };

  it('take the smallest width that is still sharp where they are shown', () => {
    expect(sizeFor(picture, 40)).toBe('https://files.test/p/160.webp');
    expect(sizeFor(picture, 80)).toBe('https://files.test/p/160.webp');
    expect(sizeFor(picture, 81)).toBe('https://files.test/p/480.webp');
    expect(sizeFor(picture, 2000)).toBe('https://files.test/p/1200.webp');
    expect(srcSetOf(picture)).toBe(
      'https://files.test/p/160.webp 160w, https://files.test/p/480.webp 480w, https://files.test/p/1200.webp 1200w',
    );
  });

  it('are sent as they are, with their type, and their name in the address', async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response(JSON.stringify({ id: 'x' }), { status: 201 });
    }) as typeof fetch;
    try {
      const file = new File([new Uint8Array([1, 2, 3])], 'Green mug & co.jpg', { type: 'image/jpeg' });
      expect(await upload('/stores/s1/pictures', file)).toEqual({ id: 'x' });
      expect(sent[0]!.url).toBe('/api/stores/s1/pictures?name=Green%20mug%20%26%20co.jpg');
      expect(sent[0]!.init).toMatchObject({ method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: file });
    } finally {
      globalThis.fetch = real;
    }
  });

  it('give their size in a way people read', () => {
    expect(plain(formatBytes(900, 'en'))).toBe('900 byte');
    expect(plain(formatBytes(48_230, 'en'))).toBe('47 kB');
    expect(plain(formatBytes(7_800, 'en'))).toBe('7.6 kB');
    expect(plain(formatBytes(3.5 * 1024 * 1024, 'en'))).toBe('3.5 MB');
  });
});
