import { dateIn, label, parseDay, shift, stores, type StoreTx } from '@commerce/core';
import { eq } from 'drizzle-orm';
import { accountsOf, chartFor, JOURNALS } from './charts.js';
import { accounts, books, journals, type AccountType } from './tables.js';

/**
 * Makes the store's books the first time the app is switched on: the chart of accounts of its country and the five
 * journals. Switching the app off and on again keeps what is there, renamed or added accounts included.
 */
export async function setUpBooks(tx: StoreTx): Promise<void> {
  const [store] = await tx.select({ country: stores.country }).from(stores).where(eq(stores.id, tx.storeId));
  const chart = chartFor(store!.country);
  const [made] = await tx
    .insert(books)
    .values({ storeId: tx.storeId, chart })
    .onConflictDoNothing()
    .returning({ chart: books.chart });
  if (!made) return;
  await tx.insert(accounts).values(accountsOf(chart).map((each) => ({ ...each, storeId: tx.storeId })));
  await tx.insert(journals).values(JOURNALS.map((each) => ({ ...each, role: each.kind, storeId: tx.storeId })));
}

/** The side an account's balance normally sits on: assets and costs on the debit side, the rest on the credit side. */
export const normalSide = (type: AccountType): 'debit' | 'credit' =>
  ['bank_cash', 'receivable', 'current_asset', 'fixed_asset', 'cost_of_sales', 'expense'].includes(type)
    ? 'debit'
    : 'credit';

/** A financial year, by its first and last day ("2026-01-01", "2026-12-31"). */
export interface Year {
  starts: string;
  ends: string;
}

/** The financial year a day ("2026-05-14") falls in, when years start in month `yearStarts` (1 for January). */
export function yearOf(day: string, yearStarts: number): Year {
  const date = parseDay(day)!;
  const startYear = date.month >= yearStarts ? date.year : date.year - 1;
  const first = { year: startYear, month: yearStarts, day: 1 };
  const last = shift(shift(first, { months: 12 }), { days: -1 });
  return { starts: label(first, 'day'), ends: label(last, 'day') };
}

/** The year after one. */
export const yearAfter = (year: Year, yearStarts: number): Year =>
  yearOf(label(shift(parseDay(year.ends)!, { days: 1 }), 'day'), yearStarts);

/** Today in the store's time zone, as "2026-12-24". */
export const todayIn = (zone: string, at = new Date()) => label(dateIn(at, zone), 'day');

/**
 * The one year that can be closed next: the year after the last one closed, or, before any is closed, the year of the
 * oldest posted entry. Years close in order, so none is left with its income and expenses still in it. Null when
 * nothing has been posted yet.
 */
export function yearToClose(input: { yearStarts: number; lastClosed: string | null; oldestPosted: string | null }) {
  if (input.lastClosed) return yearOf(label(shift(parseDay(input.lastClosed)!, { days: 1 }), 'day'), input.yearStarts);
  return input.oldestPosted ? yearOf(input.oldestPosted, input.yearStarts) : null;
}

/** An account's posted totals over a year. */
export interface Balance {
  accountId: string;
  debit: number;
  credit: number;
}

/**
 * The lines of the closing entry: each income, cost and expense account brought back to nothing, and the difference,
 * the year's profit or loss, into retained earnings (a profit on the credit side). Empty when there is nothing to move.
 */
export function closingLines(balances: Balance[], retainedEarnings: string) {
  const result: { accountId: string; debit: number; credit: number }[] = [];
  let profit = 0;
  for (const { accountId, debit, credit } of balances) {
    const net = debit - credit;
    if (net === 0) continue;
    result.push({ accountId, debit: net < 0 ? -net : 0, credit: net > 0 ? net : 0 });
    profit -= net;
  }
  if (profit !== 0) {
    result.push({ accountId: retainedEarnings, debit: profit < 0 ? -profit : 0, credit: profit > 0 ? profit : 0 });
  }
  return result;
}
