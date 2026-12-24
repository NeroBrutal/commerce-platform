import { conflict, invalid, stores, type StoreTx, type Translated } from '@commerce/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { todayIn } from './books.js';
import {
  accounts,
  books,
  entries,
  entryNumbers,
  journals,
  lines,
  type AccountType,
  type JournalKind,
} from './tables.js';

/**
 * How other apps post to the ledger, inside their own transaction: an invoice, a bill, a payment. Each posts one
 * balanced entry of kind `document` that names where it came from, and is undone with `reverseEntry`, never by hand.
 * See docs/accounting.md.
 */

export interface EntryLine {
  accountId: string;
  debit: number;
  credit: number;
  description: string;
}

export interface Posting {
  /** The journal of this kind the store's chart made: `sales`, `purchases`, `bank`, `cash` or `general`. */
  journal: JournalKind;
  date: string;
  memo: string;
  /** What it is, in each language ("Invoice INV/2026/0001"), and its dashboard address. */
  source: { label: Translated; path: string };
  /** Lines with nothing on them are left out. */
  lines: EntryLine[];
}

/** The store's books, which exist once the app has been switched on. `share` keeps the lock date still meanwhile. */
export async function booksFor(tx: StoreTx, hold?: 'share' | 'update') {
  const query = tx.select().from(books).where(eq(books.storeId, tx.storeId));
  const [found] = await (hold ? query.for(hold) : query);
  if (!found) throw conflict('BOOKS_NOT_READY', 'Switch the Accounting app on first.');
  return found;
}

/** Today on the store's clock, and the day the books are locked through. */
export async function bookDays(tx: StoreTx) {
  const [store] = await tx.select({ timeZone: stores.timeZone }).from(stores).where(eq(stores.id, tx.storeId));
  const { lockedThrough } = await booksFor(tx);
  return { today: todayIn(store!.timeZone), lockedThrough };
}

/** Refuses a day on or before the lock date, as an error on `field`. */
export async function afterLock(tx: StoreTx, date: string, field = 'date') {
  const { lockedThrough } = await booksFor(tx, 'share');
  if (lockedThrough && date <= lockedThrough) {
    throw invalid({ [field]: `The books are locked through ${lockedThrough}. Choose a later day` });
  }
}

/**
 * Refuses an entry dated on or before the tax lock that touches a tax account: the return for that day is filed, so
 * its tax cannot change any more.
 */
export async function afterTaxLock(tx: StoreTx, date: string, accountIds: string[]) {
  const { taxLockedThrough } = await booksFor(tx, 'share');
  if (!taxLockedThrough || date > taxLockedThrough) return;
  const found = await accountsById(tx, accountIds);
  if ([...found.values()].some((account) => account.type === 'tax')) {
    throw invalid({
      date: `The tax return is filed through ${taxLockedThrough}, so tax cannot change on or before it. Choose a later day`,
    });
  }
}

/**
 * Moves the tax lock: nothing dated on or before `through` may touch a tax account. Null takes it away. For the tax app,
 * when it files a return or undoes one.
 */
export async function lockTaxThrough(tx: StoreTx, through: string | null) {
  await booksFor(tx, 'update');
  await tx.update(books).set({ taxLockedThrough: through }).where(eq(books.storeId, tx.storeId));
}

/** The day tax is locked through, if any. Null too while the books are not set up. */
export async function taxLockOf(tx: StoreTx) {
  const [found] = await tx.select({ through: books.taxLockedThrough }).from(books).where(eq(books.storeId, tx.storeId));
  return found?.through ?? null;
}

/** The account the platform uses for `role` (such as `receivable`), whatever staff have called it. */
export async function accountFor(tx: StoreTx, role: string) {
  const [found] = await tx
    .select({ id: accounts.id, archived: accounts.archived })
    .from(accounts)
    .where(eq(accounts.role, role));
  if (!found) throw conflict('ACCOUNT_MISSING', `The chart of accounts has no ${role.replace('_', ' ')} account.`);
  return found.id;
}

/** The accounts with these ids, by id, for checking what a person chose. */
export async function accountsById(tx: StoreTx, ids: string[]) {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) {
    return new Map<string, { id: string; type: AccountType; role: string | null; archived: boolean }>();
  }
  const found = await tx
    .select({ id: accounts.id, type: accounts.type, role: accounts.role, archived: accounts.archived })
    .from(accounts)
    .where(inArray(accounts.id, wanted));
  return new Map(found.map((each) => [each.id, each]));
}

/** Posts a balanced entry for a document, numbered in its journal. */
export async function postEntry(tx: StoreTx, posting: Posting): Promise<{ id: string; number: string }> {
  const kept = posting.lines.filter((line) => line.debit > 0 || line.credit > 0);
  const debits = kept.reduce((sum, line) => sum + line.debit, 0);
  const credits = kept.reduce((sum, line) => sum + line.credit, 0);
  if (kept.length < 2 || debits !== credits) {
    throw conflict('ENTRY_UNBALANCED', 'The entry for this document does not balance.');
  }
  await afterLock(tx, posting.date);
  await afterTaxLock(
    tx,
    posting.date,
    kept.map((line) => line.accountId),
  );
  const found = await accountsById(
    tx,
    kept.map((line) => line.accountId),
  );
  for (const line of kept) {
    const account = found.get(line.accountId);
    if (!account) throw conflict('ACCOUNT_MISSING', 'An account this document uses no longer exists.');
    if (account.archived) throw conflict('ACCOUNT_ARCHIVED', 'An account this document uses is archived.');
  }
  const [journal] = await tx.select({ id: journals.id }).from(journals).where(eq(journals.role, posting.journal));
  if (!journal) throw conflict('JOURNAL_MISSING', `The books have no ${posting.journal} journal.`);
  const [store] = await tx.select({ currency: stores.currency }).from(stores).where(eq(stores.id, tx.storeId));
  const [made] = await tx
    .insert(entries)
    .values({
      storeId: tx.storeId,
      journalId: journal.id,
      kind: 'document',
      date: posting.date,
      memo: posting.memo.slice(0, 500),
      currency: store!.currency,
      source: posting.source.label,
      sourcePath: posting.source.path,
    })
    .returning({ id: entries.id });
  await writeLines(tx, made!.id, kept);
  return { id: made!.id, number: await publish(tx, made!.id) };
}

/** Undoes a document's entry: a reversal on `date`, linked both ways. */
export async function reverseEntry(
  tx: StoreTx,
  entryId: string,
  undo: { date: string; memo: string; source: Posting['source'] },
): Promise<{ id: string; number: string }> {
  const [entry] = await tx.select().from(entries).where(eq(entries.id, entryId)).for('update');
  if (!entry || entry.status !== 'posted') throw conflict('ENTRY_NOT_POSTED', 'Only a posted entry can be reversed.');
  if (entry.reversedBy) throw conflict('ENTRY_REVERSED', 'This entry has been reversed already.');
  if (undo.date < entry.date) throw invalid({ date: 'Choose the day of the document or a day after it' });
  await afterLock(tx, undo.date);
  const original = await tx.select().from(lines).where(eq(lines.entryId, entryId)).orderBy(asc(lines.position));
  await afterTaxLock(
    tx,
    undo.date,
    original.map((line) => line.accountId),
  );
  const [made] = await tx
    .insert(entries)
    .values({
      storeId: tx.storeId,
      journalId: entry.journalId,
      kind: 'reversal',
      date: undo.date,
      memo: undo.memo.slice(0, 500),
      currency: entry.currency,
      reverses: entry.id,
      source: undo.source.label,
      sourcePath: undo.source.path,
    })
    .returning({ id: entries.id });
  await writeLines(
    tx,
    made!.id,
    original.map((line) => ({ ...line, debit: line.credit, credit: line.debit })),
  );
  const number = await publish(tx, made!.id);
  await tx.update(entries).set({ reversedBy: made!.id }).where(eq(entries.id, entryId));
  return { id: made!.id, number };
}

export async function writeLines(
  tx: StoreTx,
  entryId: string,
  input: Pick<EntryLine, 'accountId' | 'debit' | 'credit' | 'description'>[],
) {
  if (input.length === 0) return;
  await tx.insert(lines).values(
    input.map((line, position) => ({
      storeId: tx.storeId,
      entryId,
      position,
      accountId: line.accountId,
      debit: line.debit,
      credit: line.credit,
      description: line.description,
    })),
  );
}

/** Numbers a draft and posts it: the next number of its journal in its year, with no gaps. */
export async function publish(tx: StoreTx, id: string): Promise<string> {
  const [entry] = await tx
    .select({ date: entries.date, journalId: entries.journalId, code: journals.code })
    .from(entries)
    .innerJoin(journals, eq(journals.id, entries.journalId))
    .where(eq(entries.id, id));
  const year = Number(entry!.date.slice(0, 4));
  const [counter] = await tx
    .insert(entryNumbers)
    .values({ storeId: tx.storeId, journalId: entry!.journalId, year, last: 1 })
    .onConflictDoUpdate({
      target: [entryNumbers.storeId, entryNumbers.journalId, entryNumbers.year],
      set: { last: sql`${entryNumbers.last} + 1` },
    })
    .returning({ last: entryNumbers.last });
  const number = `${entry!.code}/${year}/${String(counter!.last).padStart(4, '0')}`;
  await tx
    .update(entries)
    .set({ status: 'posted', number, postedAt: new Date() })
    .where(and(eq(entries.id, id), eq(entries.status, 'draft')));
  return number;
}

/** The numbers of these entries, by id, for showing the entries behind a document. */
export async function numbersOf(tx: StoreTx, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (wanted.length === 0) return new Map<string, string | null>();
  const rows = await tx
    .select({ id: entries.id, number: entries.number })
    .from(entries)
    .where(inArray(entries.id, wanted));
  return new Map(rows.map((row) => [row.id, row.number]));
}
