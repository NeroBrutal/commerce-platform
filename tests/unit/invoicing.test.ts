import { describe, expect, it } from 'vitest';
import {
  dayAfter,
  documentLines,
  netOf,
  partsOf,
  paymentLines,
  rateText,
  stateOf,
  thousandthsOf,
} from '../../modules/invoicing/server/amounts.js';

describe('invoice amounts', () => {
  it('reads quantities with up to three decimals, and nothing else', () => {
    expect(thousandthsOf('1')).toBe(1000);
    expect(thousandthsOf('1.5')).toBe(1500);
    expect(thousandthsOf(2.25)).toBe(2250);
    expect(thousandthsOf('0.001')).toBe(1);
    for (const wrong of ['0', '1.2345', '-1', '1,5', '', 'two', '1e3', '1000001']) {
      expect(thousandthsOf(wrong)).toBeNull();
    }
  });

  it('rounds each line and each tax part to the smallest unit, halves up', () => {
    expect(netOf(1500, 10000)).toBe(15000);
    expect(netOf(333, 100)).toBe(33);
    expect(netOf(1500, 1)).toBe(2);
    expect(partsOf(15000, [{ rate: 500 }])).toEqual([750]);
    expect(partsOf(1010, [{ rate: 500 }])).toEqual([51]);
    expect(partsOf(15000, [{ rate: 900 }, { rate: 900 }])).toEqual([1350, 1350]);
    // The biggest line there can be stays exact: no floating point on the way.
    expect(netOf(1_000_000, 10_000_000_000)).toBe(10_000_000_000_000);
    expect(netOf(1_234_567, 7_654_321_000)).toBe(9_449_772_114_007);
  });

  it('writes rates as people read them', () => {
    expect(rateText(500)).toBe('5%');
    expect(rateText(250)).toBe('2.5%');
    expect(rateText(1800)).toBe('18%');
    expect(rateText(0)).toBe('0%');
  });

  const lines = [
    { accountId: 'sales', description: 'Tray', net: 15000, taxes: [{ accountId: 'vat', amount: 750 }] },
    { accountId: 'shipping', description: 'Delivery', net: 5000, taxes: [] },
  ];
  const shape = (rows: { accountId: string; debit: number; credit: number }[]) =>
    rows.map((row) => [row.accountId, row.debit, row.credit]);

  it('puts an invoice on the debit side of what is owed, and a credit note on the other', () => {
    expect(shape(documentLines('invoice', 'owed', 20750, lines))).toEqual([
      ['owed', 20750, 0],
      ['sales', 0, 15000],
      ['shipping', 0, 5000],
      ['vat', 0, 750],
    ]);
    expect(shape(documentLines('credit_note', 'owed', 20750, lines))).toEqual([
      ['owed', 0, 20750],
      ['sales', 15000, 0],
      ['shipping', 5000, 0],
      ['vat', 750, 0],
    ]);
  });

  it('puts a bill on the credit side of what the store owes, and a supplier credit on the other', () => {
    expect(shape(documentLines('bill', 'payable', 20750, lines))).toEqual([
      ['payable', 0, 20750],
      ['sales', 15000, 0],
      ['shipping', 5000, 0],
      ['vat', 750, 0],
    ]);
    expect(shape(documentLines('supplier_credit', 'payable', 20750, lines))[0]).toEqual(['payable', 20750, 0]);
  });

  it('adds up tax going to one account, and leaves out lines with nothing on them', () => {
    const free = [
      { accountId: 'sales', description: 'A', net: 1000, taxes: [{ accountId: 'vat', amount: 50 }] },
      { accountId: 'sales', description: 'B', net: 0, taxes: [{ accountId: 'vat', amount: 0 }] },
      { accountId: 'sales', description: 'C', net: 2000, taxes: [{ accountId: 'vat', amount: 100 }] },
    ];
    expect(shape(documentLines('invoice', 'owed', 3150, free))).toEqual([
      ['owed', 3150, 0],
      ['sales', 0, 1000],
      ['sales', 0, 2000],
      ['vat', 0, 150],
    ]);
  });

  it('pays against what is owed, the way each kind needs', () => {
    expect(shape(paymentLines('invoice', 'owed', 'bank', 500))).toEqual([
      ['bank', 500, 0],
      ['owed', 0, 500],
    ]);
    expect(shape(paymentLines('credit_note', 'owed', 'bank', 500))).toEqual([
      ['bank', 0, 500],
      ['owed', 500, 0],
    ]);
    expect(shape(paymentLines('bill', 'payable', 'bank', 500))).toEqual([
      ['bank', 0, 500],
      ['payable', 500, 0],
    ]);
    expect(shape(paymentLines('supplier_credit', 'payable', 'bank', 500))).toEqual([
      ['bank', 500, 0],
      ['payable', 0, 500],
    ]);
  });

  it('says where a document stands', () => {
    const at = (
      settled: number,
      dueDate = '2026-12-31',
      status = 'posted',
      kind: 'invoice' | 'credit_note' = 'invoice',
    ) => stateOf({ kind, status, total: 1000, settled, dueDate }, '2026-12-24');
    expect(at(0, '2026-12-31', 'draft')).toBe('draft');
    expect(at(0, '2026-12-31', 'cancelled')).toBe('cancelled');
    expect(at(0)).toBe('unpaid');
    expect(at(400)).toBe('partly_paid');
    expect(at(1000)).toBe('paid');
    expect(at(400, '2026-12-23')).toBe('overdue');
    expect(at(1000, '2026-12-23')).toBe('paid');
    expect(at(400, '2026-12-23', 'posted', 'credit_note')).toBe('partly_paid');
    expect(dayAfter('2026-12-24', 30)).toBe('2027-01-23');
  });
});
