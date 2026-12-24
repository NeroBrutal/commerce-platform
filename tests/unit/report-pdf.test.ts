import { describe, expect, it } from 'vitest';
import { piecesOf, reportPdf } from '../../packages/core/src/figures/report-pdf.js';
import type { ReportAnswer } from '../../packages/core/src/figures/reports.js';

/** The pieces' text in drawing order, left to right, with the font each is drawn in. */
const drawn = (text: string, rightToLeft: boolean) =>
  piecesOf(text, rightToLeft).map((piece) => `${piece.font}:${piece.text}`);

describe('Arabic and English on one line', () => {
  it('keeps an English line as it is, in the Latin font', () => {
    expect(drawn('Linen cushion – Navy / 50 × 50 cm', false)).toEqual(['latin:Linen cushion – Navy / 50 × 50 cm']);
  });

  it('gives an Arabic run to the Arabic font whole, for it to join and turn', () => {
    expect(drawn('كل المنتجات', true)).toEqual(['arabic:كل المنتجات']);
  });

  it('puts numbers in an Arabic line in their place, still read left to right', () => {
    // Read from the right: sales, the amount, dirhams. Drawn from the left: dirhams, the amount, sales.
    expect(drawn('المبيعات 4,366.00 درهم', true)).toEqual([
      'arabic:درهم',
      'latin: ',
      'latin:4,366.00',
      'arabic:المبيعات ',
    ]);
  });

  it('mirrors brackets and turns punctuation inside Arabic', () => {
    // "(against 3,900.00)": the opening bracket is on the right, so it is drawn as ")" there.
    expect(drawn('(مقابل 3,900.00)', true)).toEqual(['latin:(', 'latin:3,900.00', 'arabic:مقابل ', 'latin:)']);
    expect(drawn('اللون: Navy', true)).toEqual(['latin:Navy', 'latin: :', 'arabic:اللون']);
  });

  it('sets an Arabic name inside an English line right to left', () => {
    expect(drawn('Best: وسادة من الكتان', false)).toEqual(['latin:Best: ', 'arabic:وسادة من الكتان']);
  });

  it('drops the marks that only steer direction, such as those around an Arabic currency', () => {
    const amount = new Intl.NumberFormat('ar-AE-u-nu-latn', { style: 'currency', currency: 'AED' }).format(4366);
    expect(amount).toContain('\u200f');
    const pieces = piecesOf(amount, true);
    expect(pieces.map((piece) => piece.text).join('')).not.toMatch(/[\u200e\u200f\u061c]/);
    // The currency is drawn left of the number: read from the right, the number comes first.
    expect(pieces.at(-1)!.text.trim()).toBe('4,366.00');
  });
});

const measures = [
  { id: 'sales', label: { en: 'Sales', ar: 'المبيعات' }, measure: 'money' as const, goodWhen: 'up' as const },
  { id: 'orders', label: { en: 'Orders', ar: 'الطلبات' }, measure: 'number' as const, goodWhen: 'up' as const },
];

function answerOf(rows: ReportAnswer['rows'], group: ReportAnswer['group']): ReportAnswer {
  return {
    period: 'custom',
    compare: 'earlier',
    timeZone: 'Asia/Dubai',
    currency: 'AED',
    step: 'day',
    from: new Date('2026-11-30T20:00:00Z'),
    to: new Date('2026-12-31T20:00:00Z'),
    earlierFrom: new Date('2026-10-30T20:00:00Z'),
    earlierTo: new Date('2026-11-30T20:00:00Z'),
    filters: {},
    report: {
      id: 'sales.sales',
      label: { en: 'Sales', ar: 'المبيعات' },
      about: { en: '', ar: '' },
      measures,
      filters: [],
    },
    group,
    rows,
    more: 0,
    total: { values: { sales: 1000, orders: 3 }, earlier: { sales: 800, orders: 2 } },
    unfiltered: [],
    records: { label: { en: 'Orders', ar: 'الطلبات' }, columns: [] },
  };
}

const pagesOf = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;

describe('a report as a PDF', () => {
  const madeAt = new Date('2026-12-24T06:00:00Z');

  it('makes a PDF by day, the table going on to more pages with its total', async () => {
    const rows = Array.from({ length: 31 }, (_, index) => ({
      key: `2026-12-${String(index + 1).padStart(2, '0')}`,
      values: { sales: 1000 * index, orders: index },
      earlier: { sales: 900 * index, orders: index },
    }));
    const pdf = await reportPdf({
      answer: answerOf(rows, { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' }),
      language: 'en',
      show: [],
      store: { name: 'Cedar & Salt' },
      filters: ['Country: United Arab Emirates'],
      madeAt,
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pagesOf(pdf)).toBe(2);
    expect(pdf.toString('latin1')).toContain('NotoSans-Regular');
  });

  it('makes an Arabic PDF with the Arabic font in it', async () => {
    const rows = [
      {
        key: 'a',
        name: { en: 'Linen cushion', ar: 'وسادة من الكتان' },
        values: { sales: 700, orders: 2 },
        earlier: null,
      },
      { key: 'b', name: { en: 'Candle' }, values: { sales: 300, orders: 1 }, earlier: null },
    ];
    const pdf = await reportPdf({
      answer: answerOf(rows, { id: 'product', label: { en: 'Product', ar: 'المنتج' } }),
      language: 'ar',
      show: ['sales'],
      store: { name: 'سيدار آند سولت' },
      filters: [],
      madeAt,
    });
    expect(pagesOf(pdf)).toBe(1);
    expect(pdf.toString('latin1')).toContain('NotoSansArabic');
  });
});
