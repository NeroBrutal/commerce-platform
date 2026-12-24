import { describe, expect, it } from 'vitest';
import {
  closingLines,
  normalSide,
  todayIn,
  yearAfter,
  yearOf,
  yearToClose,
} from '../../modules/accounting/server/books.js';
import { accountsOf, chartFor, CHARTS, JOURNALS } from '../../modules/accounting/server/charts.js';
import { entryInput } from '../../modules/accounting/server/entries.service.js';
import { ACCOUNT_TYPES } from '../../modules/accounting/server/tables.js';

describe('financial years', () => {
  it('finds the year a day falls in, from the month it starts', () => {
    expect(yearOf('2026-05-14', 1)).toEqual({ starts: '2026-01-01', ends: '2026-12-31' });
    expect(yearOf('2026-03-31', 4)).toEqual({ starts: '2025-04-01', ends: '2026-03-31' });
    expect(yearOf('2026-04-01', 4)).toEqual({ starts: '2026-04-01', ends: '2027-03-31' });
    // A year starting in March ends on the last day of February, leap years included.
    expect(yearOf('2027-06-01', 3)).toEqual({ starts: '2027-03-01', ends: '2028-02-29' });
    expect(yearAfter({ starts: '2025-04-01', ends: '2026-03-31' }, 4)).toEqual({
      starts: '2026-04-01',
      ends: '2027-03-31',
    });
  });

  it('closes years in order, starting from the oldest posted entry', () => {
    expect(yearToClose({ yearStarts: 1, lastClosed: null, oldestPosted: null })).toBeNull();
    expect(yearToClose({ yearStarts: 1, lastClosed: null, oldestPosted: '2024-07-09' })).toEqual({
      starts: '2024-01-01',
      ends: '2024-12-31',
    });
    expect(yearToClose({ yearStarts: 1, lastClosed: '2024-12-31', oldestPosted: '2024-07-09' })).toEqual({
      starts: '2025-01-01',
      ends: '2025-12-31',
    });
  });

  it('knows the store’s date in its own time zone', () => {
    const at = new Date('2026-12-31T21:00:00Z');
    expect(todayIn('Asia/Dubai', at)).toBe('2027-01-01');
    expect(todayIn('America/New_York', at)).toBe('2026-12-31');
  });
});

describe('the closing entry', () => {
  it('brings income and expenses to nothing and puts the profit in retained earnings', () => {
    const lines = closingLines(
      [
        { accountId: 'sales', debit: 1_000, credit: 121_000 },
        { accountId: 'rent', debit: 45_000, credit: 0 },
        { accountId: 'empty', debit: 500, credit: 500 },
      ],
      'retained',
    );
    expect(lines).toEqual([
      { accountId: 'sales', debit: 120_000, credit: 0 },
      { accountId: 'rent', debit: 0, credit: 45_000 },
      { accountId: 'retained', debit: 0, credit: 75_000 },
    ]);
    const debits = lines.reduce((sum, line) => sum + line.debit, 0);
    expect(lines.reduce((sum, line) => sum + line.credit, 0)).toBe(debits);
  });

  it('takes a loss out of retained earnings, and has nothing to do for an empty year', () => {
    expect(closingLines([{ accountId: 'rent', debit: 300, credit: 0 }], 'retained')).toEqual([
      { accountId: 'rent', debit: 0, credit: 300 },
      { accountId: 'retained', debit: 300, credit: 0 },
    ]);
    expect(closingLines([], 'retained')).toEqual([]);
  });
});

describe('country charts', () => {
  it('picks the chart by country, and the base chart elsewhere', () => {
    expect(['AE', 'SA', 'BH', 'OM'].map(chartFor)).toEqual(['vat', 'vat', 'vat', 'vat']);
    expect(['KW', 'QA', 'IN', 'GB', 'us'].map(chartFor)).toEqual(['no-tax', 'no-tax', 'india', 'base', 'base']);
  });

  it('gives every account a unique code, both languages and a known type, with the accounts the platform needs', () => {
    for (const chart of Object.keys(CHARTS) as (keyof typeof CHARTS)[]) {
      const accounts = accountsOf(chart);
      expect(new Set(accounts.map((each) => each.code)).size).toBe(accounts.length);
      const roles = accounts.flatMap((each) => (each.role ? [each.role] : []));
      expect(new Set(roles).size).toBe(roles.length);
      expect(roles).toEqual(expect.arrayContaining(['retained_earnings', 'bank', 'cash', 'receivable', 'payable']));
      for (const account of accounts) {
        expect(account.name.en && account.name.ar).toBeTruthy();
        expect(ACCOUNT_TYPES).toContain(account.type);
      }
      expect(accounts.find((each) => each.role === 'retained_earnings')!.type).toBe('equity');
    }
    expect(new Set(JOURNALS.map((each) => each.kind)).size).toBe(JOURNALS.length);
  });

  it('puts assets and costs on the debit side, and the rest on the credit side', () => {
    expect(normalSide('bank_cash')).toBe('debit');
    expect(normalSide('expense')).toBe('debit');
    expect(normalSide('income')).toBe('credit');
    expect(normalSide('tax')).toBe('credit');
  });
});

describe('entry input', () => {
  const account = '0190f5d6-1a2b-7c3d-8e4f-0123456789ab';
  it('takes a debit or a credit on each line, never both or neither', () => {
    const parsed = entryInput.safeParse({
      journalId: account,
      date: '2026-02-30',
      lines: [
        { accountId: account, debit: 5, credit: 5 },
        { accountId: account, debit: 0, credit: 0 },
        { accountId: account, debit: 1.5 },
      ],
    });
    expect(parsed.success).toBe(false);
    const paths = parsed.error!.issues.map((issue) => issue.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['date', 'lines.0.credit', 'lines.1.debit', 'lines.2.debit']));
  });
});
