import type { EntryLine } from '../../accounting/public.js';
import type { Kind, Side, TaxPart } from './tables.js';

/** What each kind of document is: its side, its number's start, and which way it moves what is owed. */
export const KIND_INFO: Record<
  Kind,
  { side: Side; prefix: string; label: { en: string; ar: string }; credit: boolean; of?: Kind }
> = {
  invoice: { side: 'sales', prefix: 'INV', label: { en: 'Invoice', ar: 'فاتورة' }, credit: false },
  credit_note: {
    side: 'sales',
    prefix: 'CN',
    label: { en: 'Credit note', ar: 'إشعار دائن' },
    credit: true,
    of: 'invoice',
  },
  bill: { side: 'purchases', prefix: 'BILL', label: { en: 'Bill', ar: 'فاتورة مورد' }, credit: false },
  supplier_credit: {
    side: 'purchases',
    prefix: 'SCN',
    label: { en: 'Supplier credit', ar: 'إشعار دائن من مورد' },
    credit: true,
    of: 'bill',
  },
};

export const SIDE_INFO: Record<
  Side,
  { kinds: [Kind, Kind]; journal: 'sales' | 'purchases'; role: 'receivable' | 'payable'; path: string }
> = {
  sales: { kinds: ['invoice', 'credit_note'], journal: 'sales', role: 'receivable', path: '/invoices' },
  purchases: { kinds: ['bill', 'supplier_credit'], journal: 'purchases', role: 'payable', path: '/bills' },
};

/** The most a quantity can be, and a unit price. */
export const MOST_QUANTITY = 1_000_000;
export const MOST_PRICE = 100_000_000_000;
/**
 * The most one line can come to, as a ledger line may: a hundred billion in a currency with two decimals. Two hundred
 * such lines with their tax still add up exactly.
 */
export const MOST_LINE = 10_000_000_000_000;

/** Halves away from zero, for amounts that are never below zero. */
const divide = (top: bigint, bottom: bigint) => Number((top * 2n + bottom) / (bottom * 2n));

/** A quantity as thousandths: "1.5" is 1500. Null when it is not a quantity with at most three decimals. */
export function thousandthsOf(quantity: string | number): number | null {
  const typed = String(quantity).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(typed)) return null;
  const [whole, part = ''] = typed.split('.');
  const value = Number(whole) * 1000 + Number(part.padEnd(3, '0'));
  return value > 0 && value <= MOST_QUANTITY * 1000 ? value : null;
}

/** Quantity times price, rounded to the smallest unit. */
export const netOf = (thousandths: number, unitPrice: number) => divide(BigInt(thousandths) * BigInt(unitPrice), 1000n);

/** Each part's tax on a line's net, rounded on each line. */
export const partsOf = (net: number, parts: Pick<TaxPart, 'rate'>[]) =>
  parts.map((part) => divide(BigInt(net) * BigInt(part.rate), 10_000n));

/** A rate as people read it: 500 is "5%", 250 is "2.5%". */
export const rateText = (rate: number) => `${(rate / 100).toLocaleString('en', { maximumFractionDigits: 2 })}%`;

export interface PostedLine {
  accountId: string;
  description: string;
  net: number;
  /**
   * The tax by the account it goes to. With `dueAccountId` it is reverse charge: the store owes it there and recovers
   * it on `accountId`, and what the supplier is owed does not change.
   */
  taxes: { accountId: string; amount: number; dueAccountId?: string | undefined }[];
}

/**
 * The ledger lines of a document: what is owed on one side, each line's net and its tax on the other. An invoice puts
 * what the customer owes on the debit side and the sale and its tax on the credit side; a bill the other way round; a
 * credit turns its document's sides over.
 */
export function documentLines(kind: Kind, partyAccountId: string, total: number, lines: PostedLine[]): EntryLine[] {
  const info = KIND_INFO[kind];
  // What is owed sits on the debit side for an invoice and for a supplier's credit.
  const owedOnDebit = (info.side === 'sales') !== info.credit;
  const side = (amount: number, debit: boolean) =>
    debit ? { debit: amount, credit: 0 } : { debit: 0, credit: amount };
  const taxes = new Map<string, number>();
  const due = new Map<string, number>();
  const add = (into: Map<string, number>, accountId: string, amount: number) =>
    into.set(accountId, (into.get(accountId) ?? 0) + amount);
  for (const line of lines) {
    for (const each of line.taxes) {
      add(taxes, each.accountId, each.amount);
      // Reverse charge: recovered with the lines, owed on the other side.
      if (each.dueAccountId) add(due, each.dueAccountId, each.amount);
    }
  }
  return [
    { accountId: partyAccountId, description: '', ...side(total, owedOnDebit) },
    ...lines.map((line) => ({
      accountId: line.accountId,
      description: line.description,
      ...side(line.net, !owedOnDebit),
    })),
    ...[...taxes].map(([accountId, amount]) => ({ accountId, description: '', ...side(amount, !owedOnDebit) })),
    ...[...due].map(([accountId, amount]) => ({ accountId, description: '', ...side(amount, owedOnDebit) })),
  ].filter((line) => line.debit > 0 || line.credit > 0);
}

/** The ledger lines of money paid against a document: it takes off what is owed, through the bank or cash account. */
export function paymentLines(kind: Kind, partyAccountId: string, moneyAccountId: string, amount: number): EntryLine[] {
  const info = KIND_INFO[kind];
  const owedOnDebit = (info.side === 'sales') !== info.credit;
  return [
    { accountId: moneyAccountId, description: '', debit: owedOnDebit ? amount : 0, credit: owedOnDebit ? 0 : amount },
    { accountId: partyAccountId, description: '', debit: owedOnDebit ? 0 : amount, credit: owedOnDebit ? amount : 0 },
  ];
}

export const PAYMENT_STATES = ['draft', 'unpaid', 'partly_paid', 'paid', 'overdue', 'cancelled'] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

/** Where a document stands: a draft, cancelled, or how much of it is still owed and whether it is late. */
export function stateOf(
  document: { kind: Kind; status: string; total: number; settled: number; dueDate: string },
  today: string,
): PaymentState {
  if (document.status === 'draft') return 'draft';
  if (document.status === 'cancelled') return 'cancelled';
  if (document.settled >= document.total) return 'paid';
  // A credit has no day to be paid by, so it is never late.
  if (document.dueDate < today && !KIND_INFO[document.kind].credit) return 'overdue';
  return document.settled > 0 ? 'partly_paid' : 'unpaid';
}

/** The day `days` after `date` ("2026-12-24"). */
export function dayAfter(date: string, days: number) {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}
