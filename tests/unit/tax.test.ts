import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { qrCode, zatcaQrText } from '../../packages/core/src/files/qr.js';
import { cleanTaxNumber, placeName, taxNumberProblem } from '../../modules/invoicing/common/places.js';
import { adjustable, buildReturn, headOf, type Built, type Fact } from '../../modules/tax/server/boxes.js';
import { dueOf, periodsOf } from '../../modules/tax/server/returns.service.js';

let next = 0;
/** A line: 100.00 by default, with its tax parts as [name, role, amount, reverse charge]. */
function fact(
  over: Partial<Fact> & Pick<Fact, 'side' | 'kind'>,
  parts: [string, string, number, boolean?][] = [],
): Fact {
  return {
    documentId: `doc-${++next}`,
    sign: 1,
    net: 10_000,
    country: null,
    place: null,
    registered: false,
    ...over,
    parts: parts.map(([name, role, amount, due]) => ({ name, role, amount, due: !!due })),
  };
}

const cell = (built: Built, box: string, column: string) =>
  built.sections.flatMap((section) => section.rows).find((row) => row.box === box)?.values[column];

describe('tax numbers', () => {
  it('checks each country’s format', () => {
    expect(taxNumberProblem('AE', '100123456700003')).toBeNull();
    expect(taxNumberProblem('AE', '10012345670000')).not.toBeNull();
    expect(taxNumberProblem('SA', '310122393500003')).toBeNull();
    // Saudi VAT numbers begin and end with 3.
    expect(taxNumberProblem('SA', '210122393500003')).not.toBeNull();
    expect(taxNumberProblem('IN', '27AAPFU0939F1ZV')).toBeNull();
    // An Indian GSTIN starts with a state's code.
    expect(taxNumberProblem('IN', '99AAPFU0939F1ZV')).not.toBeNull();
    expect(cleanTaxNumber(' 27aapfu-0939 f1zv ')).toBe('27AAPFU0939F1ZV');
  });

  it('names the places', () => {
    expect(placeName('ae_vat', 'ras_al_khaimah', 'en')).toBe('Ras Al Khaimah');
    expect(placeName('in_gst', '29', 'en')).toBe('Karnataka');
  });
});

describe('tax periods', () => {
  it('runs from the first day in months or quarters, through the period today is in', () => {
    expect(periodsOf({ startsOn: '2026-10-01', period: 'monthly' }, '2026-12-24')).toEqual([
      { startsOn: '2026-10-01', endsOn: '2026-10-31' },
      { startsOn: '2026-11-01', endsOn: '2026-11-30' },
      { startsOn: '2026-12-01', endsOn: '2026-12-31' },
    ]);
    expect(periodsOf({ startsOn: '2025-11-01', period: 'quarterly' }, '2026-02-01')).toEqual([
      { startsOn: '2025-11-01', endsOn: '2026-01-31' },
      { startsOn: '2026-02-01', endsOn: '2026-04-30' },
    ]);
    expect(periodsOf({ startsOn: '2027-01-01', period: 'monthly' }, '2026-12-24')).toEqual([]);
  });

  it('gives the UAE’s last day to file, 28 days after the period', () => {
    expect(dueOf('ae_vat', { startsOn: '2026-01-01', endsOn: '2026-03-31' })).toBe('2026-04-28');
    expect(dueOf('sa_vat', { startsOn: '2026-01-01', endsOn: '2026-03-31' })).toBeNull();
  });
});

describe('the UAE’s VAT 201', () => {
  const settings = { scheme: 'ae_vat' as const, place: 'dubai' };

  it('puts sales in the emirate of the store, purchases in 9, and reverse charge in 3 and 10', () => {
    const built = buildReturn(settings, [
      fact({ side: 'sales', kind: 'standard' }, [['VAT', 'vat_out', 500]]),
      fact({ side: 'sales', kind: 'standard', sign: -1, net: 2_000 }, [['VAT', 'vat_out', 100]]),
      fact({ side: 'sales', kind: 'zero', net: 3_000 }),
      fact({ side: 'sales', kind: 'exempt', net: 4_000 }),
      fact({ side: 'sales', kind: 'out_of_scope', net: 9_000 }),
      fact({ side: 'purchases', kind: 'standard', net: 6_000 }, [['VAT', 'vat_in', 300]]),
      fact({ side: 'purchases', kind: 'reverse_charge', net: 20_000 }, [['VAT', 'vat_in', 1_000, true]]),
    ]);
    expect(cell(built, '1b', 'amount')).toBe(8_000);
    expect(cell(built, '1b', 'vat')).toBe(400);
    expect(cell(built, '1a', 'amount')).toBe(0);
    expect(cell(built, '4', 'amount')).toBe(3_000);
    expect(cell(built, '4', 'vat')).toBeNull();
    expect(cell(built, '5', 'amount')).toBe(4_000);
    expect(cell(built, '3', 'vat')).toBe(1_000);
    expect(cell(built, '10', 'vat')).toBe(1_000);
    expect(cell(built, '9', 'vat')).toBe(300);
    expect(cell(built, '8', 'amount')).toBe(8_000 + 20_000 + 3_000 + 4_000);
    expect(cell(built, '12', 'vat')).toBe(1_400);
    expect(cell(built, '13', 'vat')).toBe(1_300);
    expect(cell(built, '14', 'vat')).toBe(100);
    expect(built.net).toBe(100);
    expect(built.unplaced).toBe(0);
    expect(built.sources.get('1b')?.size).toBe(2);
  });

  it('takes adjustments where the form has them, and counts lines it cannot place', () => {
    const built = buildReturn(
      settings,
      [fact({ side: 'sales', kind: 'standard' }, [['VAT', 'vat_out', 500]]), fact({ side: 'sales', kind: null })],
      [
        { id: 'a', box: '1b', column: 'adjustment', amount: -50, note: 'Bad debt relief' },
        { id: 'b', box: '9', column: 'adjustment', amount: 20, note: 'Late bill' },
        { id: 'c', box: '8', column: 'vat', amount: 999, note: 'Not a place for it' },
      ],
    );
    expect(cell(built, '8', 'adjustment')).toBe(-50);
    expect(built.net).toBe(500 - 50 - 20);
    expect(built.unplaced).toBe(1);
    expect(adjustable('ae_vat', '1a', 'adjustment')).toBe(true);
    // What the FTA fills in is copied in as an adjustment.
    expect(adjustable('ae_vat', '2', 'vat')).toBe(true);
    expect(adjustable('ae_vat', '8', 'vat')).toBe(false);
    expect(adjustable('ae_vat', '4', 'vat')).toBe(false);
  });
});

describe('ZATCA’s VAT return', () => {
  const settings = { scheme: 'sa_vat' as const, place: null };

  it('fills fields 1 to 12, exports apart from zero rated sales at home', () => {
    const built = buildReturn(settings, [
      fact({ side: 'sales', kind: 'standard', net: 100_000 }, [['VAT', 'vat_out', 15_000]]),
      fact({ side: 'sales', kind: 'zero', net: 5_000, country: 'SA' }),
      fact({ side: 'sales', kind: 'zero', net: 7_000, country: 'AE' }),
      fact({ side: 'purchases', kind: 'standard', net: 40_000 }, [['VAT', 'vat_in', 6_000]]),
    ]);
    expect(cell(built, '1', 'vat')).toBe(15_000);
    expect(cell(built, '3', 'amount')).toBe(5_000);
    expect(cell(built, '4', 'amount')).toBe(7_000);
    expect(cell(built, '6', 'amount')).toBe(112_000);
    expect(cell(built, '12', 'vat')).toBe(6_000);
    expect(built.net).toBe(9_000);
  });

  it('counts reverse charge as due and deductible, and an adjustment reduces the deduction', () => {
    // ZATCA's Imports and Exports Guideline: an adjustment in field 9 reduces what can be deducted.
    const built = buildReturn(
      settings,
      [fact({ side: 'purchases', kind: 'reverse_charge', net: 10_000_000 }, [['VAT', 'vat_in', 1_500_000, true]])],
      [{ id: 'a', box: '9', column: 'adjustment', amount: -3_000_000, note: 'Returned' }],
    );
    expect(cell(built, '9', 'vat')).toBe(1_500_000 - 450_000);
    expect(built.net).toBe(450_000);
    expect(adjustable('sa_vat', '1', 'adjustment')).toBe(true);
    expect(adjustable('sa_vat', '1', 'amount')).toBe(false);
  });

  it('adds the corrections from earlier periods to the net', () => {
    const built = buildReturn(
      settings,
      [],
      [{ id: 'a', box: 'corrections', column: 'vat', amount: -2_500, note: 'x' }],
    );
    expect(built.net).toBe(-2_500);
  });
});

describe('India’s GSTR-3B', () => {
  const settings = { scheme: 'in_gst' as const, place: '27' };
  const within = (cgst: number): [string, string, number][] => [
    ['CGST', 'cgst_out', cgst],
    ['SGST', 'sgst_out', cgst],
  ];

  it('puts tax under its head, and inter-state sales to unregistered persons in 3.2 by state', () => {
    const built = buildReturn(settings, [
      fact({ side: 'sales', kind: 'standard', place: '27' }, within(900)),
      fact({ side: 'sales', kind: 'standard', place: '29' }, [['IGST', 'igst_out', 1_800]]),
      fact({ side: 'sales', kind: 'standard', place: '29', registered: true }, [['IGST', 'igst_out', 1_800]]),
      fact({ side: 'sales', kind: 'zero', country: 'US', net: 5_000 }),
      fact({ side: 'sales', kind: 'exempt', net: 2_000 }),
      fact({ side: 'sales', kind: 'out_of_scope', net: 1_000 }),
      fact({ side: 'purchases', kind: 'standard', place: '27' }, [
        ['CGST', 'cgst_in', 400],
        ['SGST', 'sgst_in', 400],
      ]),
      fact({ side: 'purchases', kind: 'reverse_charge', place: '27' }, [
        ['CGST', 'cgst_in', 250, true],
        ['SGST', 'sgst_in', 250, true],
      ]),
      fact({ side: 'purchases', kind: 'exempt', place: '29', net: 3_000 }),
    ]);
    expect(cell(built, '3.1(a)', 'value')).toBe(30_000);
    expect(cell(built, '3.1(a)', 'igst')).toBe(3_600);
    expect(cell(built, '3.1(a)', 'cgst')).toBe(900);
    expect(cell(built, '3.2:29', 'value')).toBe(10_000);
    expect(cell(built, '3.2:29', 'igst')).toBe(1_800);
    expect(cell(built, '3.1(b)', 'value')).toBe(5_000);
    expect(cell(built, '3.1(c)', 'value')).toBe(2_000);
    expect(cell(built, '3.1(e)', 'value')).toBe(1_000);
    expect(cell(built, '3.1(d)', 'cgst')).toBe(250);
    expect(cell(built, '4(A)(3)', 'cgst')).toBe(250);
    expect(cell(built, '4(A)(5)', 'sgst')).toBe(400);
    expect(cell(built, '5(1)', 'inter')).toBe(3_000);
    // Owed: IGST 3,600; CGST 900 + 250; SGST 900 + 250. Credit: CGST 650; SGST 650.
    expect(cell(built, 'net', 'igst')).toBe(3_600);
    expect(cell(built, 'net', 'cgst')).toBe(500);
    expect(built.net).toBe(3_600 + 500 + 500);
  });

  it('knows a part by its account, else by its name', () => {
    expect(headOf({ role: 'igst_in', name: 'Tax' })).toBe('igst');
    expect(headOf({ role: null, name: 'UTGST' })).toBe('sgst');
    expect(headOf({ role: null, name: 'VAT' })).toBeNull();
  });
});

describe('the QR code', () => {
  const modules = (text: string) => qrCode(text);

  it('picks the smallest version, with the finder patterns in three corners', () => {
    const small = modules('hello');
    expect(small.length).toBe(21);
    for (const [x, y] of [
      [0, 0],
      [14, 0],
      [0, 14],
    ] as const) {
      expect(small[y]![x]).toBe(true);
      expect(small[y + 1]![x + 1]).toBe(false);
      expect(small[y + 3]![x + 3]).toBe(true);
    }
    expect(modules('x'.repeat(100)).length).toBe(41);
    expect(() => modules('z'.repeat(2400))).toThrow(RangeError);
  });

  it('stays the code Apple’s Vision framework read back when it was written', () => {
    // The modules for these texts were decoded by macOS Vision (VNDetectBarcodesRequest) on 2026-12-24, versions 1 to 40.
    const hash = (text: string) =>
      createHash('sha256')
        .update(
          modules(text)
            .map((row) => row.map((dark) => (dark ? '1' : '0')).join(''))
            .join('\n'),
        )
        .digest('hex')
        .slice(0, 16);
    expect(hash('hello')).toMatchInlineSnapshot(`"52a7aa67e7296ede"`);
    expect(hash('z'.repeat(2300))).toMatchInlineSnapshot(`"d13e54f77115c8fd"`);
  });

  it('carries ZATCA’s five fields as tag, length and UTF-8 value', () => {
    const text = zatcaQrText({
      sellerName: 'شركة الاختبار',
      vatNumber: '310122393500003',
      at: new Date('2022-02-21T12:13:57.123Z'),
      total: '1150.00',
      vat: '150.00',
    });
    const bytes = Buffer.from(text, 'base64');
    const fields: string[] = [];
    for (let at = 0; at < bytes.length;) {
      expect(bytes[at]).toBe(fields.length + 1);
      const length = bytes[at + 1]!;
      fields.push(bytes.subarray(at + 2, at + 2 + length).toString('utf8'));
      at += 2 + length;
    }
    expect(fields).toEqual(['شركة الاختبار', '310122393500003', '2022-02-21T12:13:57Z', '1150.00', '150.00']);
  });

  it('cuts a seller name over 255 bytes at a whole character', () => {
    const bytes = Buffer.from(
      zatcaQrText({ sellerName: 'ش'.repeat(200), vatNumber: '3', at: new Date(0), total: '1', vat: '0' }),
      'base64',
    );
    expect(bytes[1]).toBe(254);
    expect(bytes.subarray(2, 256).toString('utf8')).toBe('ش'.repeat(127));
  });
});
