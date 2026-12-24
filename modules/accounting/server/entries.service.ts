import {
  audit,
  conflict,
  contains,
  Database,
  invalid,
  listQuery,
  notFound,
  page,
  stores,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { aliasedTable, and, asc, desc, eq, gte, ilike, inArray, lte, max, min, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CHARTS, type ChartId } from './charts.js';
import { closingLines, todayIn, yearOf, yearToClose } from './books.js';
import {
  ACCOUNT_TYPES,
  accounts,
  books,
  ENTRY_KINDS,
  ENTRY_STATUSES,
  entries,
  entryNumbers,
  journals,
  lines,
  PROFIT_AND_LOSS,
  yearClosings,
} from './tables.js';

/** More lines than this is an import, not an entry. */
export const MOST_LINES = 200;
/** A hundred billion in a currency with two decimals: two hundred of them still add up exactly. */
const MOST_AMOUNT = 10_000_000_000_000;

const day = z.iso
  .date({ error: 'Choose a date' })
  .refine((value) => value >= '1900-01-01' && value <= '2999-12-31', 'Choose a date between 1900 and 2999');
const amount = z.int().min(0).max(MOST_AMOUNT);

const lineInput = z
  .object({
    accountId: z.uuid({ error: 'Choose an account' }),
    debit: amount.default(0),
    credit: amount.default(0),
    description: z.string().trim().max(200).default(''),
  })
  .superRefine((line, context) => {
    if (line.debit > 0 && line.credit > 0) {
      context.addIssue({ code: 'custom', path: ['credit'], message: 'A line has a debit or a credit, not both' });
    } else if (line.debit === 0 && line.credit === 0) {
      context.addIssue({ code: 'custom', path: ['debit'], message: 'Enter a debit or a credit' });
    }
  });

export const entryInput = z.object({
  journalId: z.uuid({ error: 'Choose a journal' }),
  date: day,
  memo: z.string().trim().max(500).default(''),
  lines: z.array(lineInput).min(1, 'Add at least one line').max(MOST_LINES, `At most ${MOST_LINES} lines`),
});
export const entryChange = entryInput.partial();
export const entryQuery = listQuery.extend({
  status: z.enum(ENTRY_STATUSES).optional(),
  journal: z.uuid().optional(),
});
export const reversal = z.object({
  /** The day the reversal is posted on; today when left out. */
  date: day.optional(),
});

const name = z.record(z.string(), z.string());
const numbered = z.object({ id: z.string(), number: z.string().nullable() });
export const entryRow = z.object({
  id: z.string(),
  number: z.string().nullable(),
  status: z.enum(ENTRY_STATUSES),
  kind: z.enum(ENTRY_KINDS),
  date: z.string(),
  memo: z.string(),
  currency: z.string(),
  journal: z.object({ id: z.string(), code: z.string(), name }),
  /** The debits, which a posted entry's credits equal. */
  total: z.number(),
  reversed: z.boolean(),
});
export const entryView = entryRow.extend({
  credits: z.number(),
  lines: z.array(
    z.object({
      id: z.string(),
      account: z.object({ id: z.string(), code: z.string(), name, type: z.enum(ACCOUNT_TYPES), archived: z.boolean() }),
      debit: z.number(),
      credit: z.number(),
      description: z.string(),
    }),
  ),
  reverses: numbered.nullable(),
  reversedBy: numbered.nullable(),
  createdAt: z.date(),
  postedAt: z.date().nullable(),
  /** On or before the lock date: it can no longer be posted or reversed. */
  locked: z.boolean(),
});

export const booksChange = z.object({ yearStarts: z.int().min(1).max(12) });
export const lockInput = z.object({ through: day });
export const closeInput = z.object({ yearEnds: day });
const yearView = z.object({ starts: z.string(), ends: z.string() });
export const booksView = z.object({
  chart: z.string(),
  chartLabel: z.object({ en: z.string(), ar: z.string() }),
  currency: z.string(),
  today: z.string(),
  yearStarts: z.number(),
  lockedThrough: z.string().nullable(),
  /** The financial year today is in. */
  thisYear: yearView,
  closings: z.array(z.object({ yearEnds: z.string(), entry: numbered.nullable(), closedAt: z.date() })),
  /** The one year that can be closed next, and what stands in the way. Null before anything is posted. */
  nextClose: yearView.extend({ ended: z.boolean(), drafts: z.number() }).nullable(),
});

type Line = z.output<typeof lineInput>;
type EntryRow = z.output<typeof entryRow>;

@Injectable()
export class EntriesService {
  constructor(@Inject(Database) private readonly db: Database) {}

  list(storeId: string, query: z.output<typeof entryQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const like = query.search ? contains(query.search) : undefined;
      const after = query.after
        ? await tx.select({ date: entries.date }).from(entries).where(eq(entries.id, query.after))
        : [];
      const rows = await this.rows(tx)
        .where(
          and(
            query.status ? eq(entries.status, query.status) : undefined,
            query.journal ? eq(entries.journalId, query.journal) : undefined,
            like ? or(ilike(entries.number, like), ilike(entries.memo, like)) : undefined,
            after[0]
              ? sql`(${entries.date}, ${entries.id}) < (${after[0].date}::date, ${query.after}::uuid)`
              : undefined,
          ),
        )
        .orderBy(desc(entries.date), desc(entries.id))
        .limit(query.limit + 1);
      return page(rows.map(rowOf), query.limit);
    });
  }

  read(storeId: string, id: string) {
    return this.db.inStore(storeId, (tx) => this.find(tx, id));
  }

  draft(by: Staff, input: z.output<typeof entryInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const store = await storeOf(tx);
      await this.check(tx, input);
      const [entry] = await tx
        .insert(entries)
        .values({
          storeId: by.storeId,
          journalId: input.journalId,
          date: input.date,
          memo: input.memo,
          currency: store.currency,
        })
        .returning({ id: entries.id });
      await this.writeLines(tx, entry!.id, input.lines);
      await audit(tx, by, { storeId: by.storeId, action: 'entry.drafted', subject: draftName(input.memo) });
      return this.find(tx, entry!.id);
    });
  }

  change(by: Staff, id: string, input: z.output<typeof entryChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const entry = await this.draftFor(tx, id);
      const current = await tx.select().from(lines).where(eq(lines.entryId, id)).orderBy(asc(lines.position));
      const next = {
        journalId: input.journalId ?? entry.journalId,
        date: input.date ?? entry.date,
        memo: input.memo ?? entry.memo,
        lines: input.lines ?? current,
      };
      await this.check(tx, next);
      await tx
        .update(entries)
        .set({ journalId: next.journalId, date: next.date, memo: next.memo })
        .where(eq(entries.id, id));
      if (input.lines) {
        await tx.delete(lines).where(eq(lines.entryId, id));
        await this.writeLines(tx, id, input.lines);
      }
      await audit(tx, by, { storeId: by.storeId, action: 'entry.changed', subject: draftName(next.memo) });
      return this.find(tx, id);
    });
  }

  /** Only a draft: a posted entry is corrected by reversing it. */
  remove(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const entry = await this.draftFor(tx, id);
      await tx.delete(entries).where(eq(entries.id, id));
      await audit(tx, by, { storeId: by.storeId, action: 'entry.deleted', subject: draftName(entry.memo) });
    });
  }

  /** Gives the draft the next number of its journal and year. From then on it never changes. */
  post(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const entry = await this.draftFor(tx, id);
      const current = await tx.select().from(lines).where(eq(lines.entryId, id));
      await this.check(tx, { ...entry, lines: current });
      const debits = current.reduce((sum, line) => sum + line.debit, 0);
      const credits = current.reduce((sum, line) => sum + line.credit, 0);
      if (current.length < 2) throw invalid({ lines: 'An entry needs at least two lines' });
      if (debits !== credits) {
        throw invalid({ lines: 'The debits and credits must be equal' });
      }
      const number = await this.publish(tx, id);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'entry.posted',
        subject: number,
        details: { total: debits, currency: entry.currency },
      });
      return this.find(tx, id);
    });
  }

  /** Posts a new entry with every line on the other side, and links the two. Each entry is reversed at most once. */
  reverse(by: Staff, id: string, input: z.output<typeof reversal>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [entry] = await tx.select().from(entries).where(eq(entries.id, id)).for('update');
      if (!entry) throw notFound('entry');
      if (entry.status !== 'posted') throw conflict('ENTRY_NOT_POSTED', 'Only a posted entry can be reversed.');
      if (entry.kind !== 'manual') {
        throw conflict('ENTRY_CANNOT_REVERSE', `A ${entry.kind} entry cannot be reversed.`);
      }
      if (entry.reversedBy) throw conflict('ENTRY_REVERSED', 'This entry has been reversed already.');
      const store = await storeOf(tx);
      const date = input.date ?? todayIn(store.timeZone);
      if (date < entry.date) throw invalid({ date: 'A reversal is dated on or after the entry it reverses' });
      await this.afterLock(tx, date);
      const original = await tx.select().from(lines).where(eq(lines.entryId, id)).orderBy(asc(lines.position));
      const [made] = await tx
        .insert(entries)
        .values({
          storeId: by.storeId,
          journalId: entry.journalId,
          kind: 'reversal',
          date,
          memo: `Reverses ${entry.number}`,
          currency: entry.currency,
          reverses: entry.id,
        })
        .returning({ id: entries.id });
      await this.writeLines(
        tx,
        made!.id,
        original.map((line) => ({ ...line, debit: line.credit, credit: line.debit })),
      );
      const number = await this.publish(tx, made!.id);
      await tx.update(entries).set({ reversedBy: made!.id }).where(eq(entries.id, id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'entry.reversed',
        subject: entry.number!,
        details: { reversal: number },
      });
      return this.find(tx, made!.id);
    });
  }

  books(storeId: string) {
    return this.db.inStore(storeId, (tx) => this.booksOf(tx));
  }

  /** The month the financial year starts. Fixed once a year has been closed. */
  changeBooks(by: Staff, input: z.output<typeof booksChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await booksFor(tx, 'update');
      const [closed] = await tx.select({ yearEnds: yearClosings.yearEnds }).from(yearClosings).limit(1);
      if (closed && input.yearStarts !== current.yearStarts) {
        throw invalid({ yearStarts: 'A year has been closed, so the financial year keeps its start' });
      }
      await tx.update(books).set(input).where(eq(books.storeId, by.storeId));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'books.changed',
        subject: 'Financial year',
        details: { yearStarts: { from: current.yearStarts, to: input.yearStarts } },
      });
      return this.booksOf(tx);
    });
  }

  /** Nothing dated on or before `through` can be posted or reversed from now on. It only ever moves forward. */
  lock(by: Staff, input: z.output<typeof lockInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await booksFor(tx, 'update');
      const store = await storeOf(tx);
      if (input.through > todayIn(store.timeZone)) throw invalid({ through: 'Choose today or a day before it' });
      if (current.lockedThrough && input.through <= current.lockedThrough) {
        throw invalid({ through: `The books are locked through ${current.lockedThrough} already. Choose a later day` });
      }
      await tx.update(books).set({ lockedThrough: input.through }).where(eq(books.storeId, by.storeId));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'books.locked',
        subject: input.through,
        details: { lockedThrough: { from: current.lockedThrough, to: input.through } },
      });
      return this.booksOf(tx);
    });
  }

  /**
   * Closes the next financial year: one entry, dated its last day in the General journal, brings every income, cost
   * and expense account to nothing and puts the year's profit or loss in retained earnings. The books are then locked
   * through that day. The closing entry is the one entry posted on a locked day, as the lock may have moved on before
   * the year was closed.
   */
  close(by: Staff, input: z.output<typeof closeInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await booksFor(tx, 'update');
      const store = await storeOf(tx);
      const year = await this.nextYear(tx, current.yearStarts);
      if (!year) throw invalid({ yearEnds: 'Nothing has been posted yet' });
      if (input.yearEnds !== year.ends) throw invalid({ yearEnds: `The next year to close ends on ${year.ends}` });
      if (year.ends >= todayIn(store.timeZone)) throw invalid({ yearEnds: 'This year has not ended yet' });
      const drafts = await this.draftsIn(tx, year);
      if (drafts > 0) {
        throw conflict('DRAFTS_IN_YEAR', `Post or delete the ${drafts} draft entries dated in this year first.`);
      }
      const balances = await tx
        .select({
          accountId: lines.accountId,
          debit: sql<string>`sum(${lines.debit})`,
          credit: sql<string>`sum(${lines.credit})`,
        })
        .from(lines)
        .innerJoin(entries, eq(entries.id, lines.entryId))
        .innerJoin(accounts, eq(accounts.id, lines.accountId))
        .where(
          and(
            eq(entries.status, 'posted'),
            gte(entries.date, year.starts),
            lte(entries.date, year.ends),
            inArray(accounts.type, [...PROFIT_AND_LOSS]),
          ),
        )
        .groupBy(lines.accountId, accounts.code)
        .orderBy(asc(accounts.code));
      const [retained] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.role, 'retained_earnings'));
      const [general] = await tx.select({ id: journals.id }).from(journals).where(eq(journals.role, 'general'));
      const closing = closingLines(
        balances.map((row) => ({ accountId: row.accountId, debit: Number(row.debit), credit: Number(row.credit) })),
        retained!.id,
      );
      let entryId: string | null = null;
      let number: string | null = null;
      if (closing.length > 0) {
        const [made] = await tx
          .insert(entries)
          .values({
            storeId: by.storeId,
            journalId: general!.id,
            kind: 'closing',
            date: year.ends,
            memo: `Year-end close, ${year.starts} to ${year.ends}`,
            currency: store.currency,
          })
          .returning({ id: entries.id });
        entryId = made!.id;
        await this.writeLines(
          tx,
          entryId,
          closing.map((line) => ({ ...line, description: '' })),
        );
        number = await this.publish(tx, entryId);
      }
      await tx.insert(yearClosings).values({ storeId: by.storeId, yearEnds: year.ends, entryId });
      if (!current.lockedThrough || current.lockedThrough < year.ends) {
        await tx.update(books).set({ lockedThrough: year.ends }).where(eq(books.storeId, by.storeId));
      }
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'year.closed',
        subject: `${year.starts} to ${year.ends}`,
        details: { entry: number },
      });
      return this.booksOf(tx);
    });
  }

  private async booksOf(tx: StoreTx) {
    const current = await booksFor(tx);
    const store = await storeOf(tx);
    const today = todayIn(store.timeZone);
    const closingEntries = aliasedTable(entries, 'closing_entries');
    const closings = await tx
      .select({
        yearEnds: yearClosings.yearEnds,
        entryId: yearClosings.entryId,
        number: closingEntries.number,
        closedAt: yearClosings.closedAt,
      })
      .from(yearClosings)
      .leftJoin(closingEntries, eq(closingEntries.id, yearClosings.entryId))
      .orderBy(desc(yearClosings.yearEnds));
    const next = await this.nextYear(tx, current.yearStarts);
    return {
      chart: current.chart,
      chartLabel: CHARTS[current.chart as ChartId]?.label ?? { en: current.chart, ar: current.chart },
      currency: store.currency,
      today,
      yearStarts: current.yearStarts,
      lockedThrough: current.lockedThrough,
      thisYear: yearOf(today, current.yearStarts),
      closings: closings.map((row) => ({
        yearEnds: row.yearEnds,
        entry: row.entryId ? { id: row.entryId, number: row.number } : null,
        closedAt: row.closedAt,
      })),
      nextClose: next ? { ...next, ended: next.ends < today, drafts: await this.draftsIn(tx, next) } : null,
    };
  }

  private async nextYear(tx: StoreTx, yearStarts: number) {
    const [closed] = await tx.select({ last: max(yearClosings.yearEnds) }).from(yearClosings);
    const [posted] = await tx
      .select({ oldest: min(entries.date) })
      .from(entries)
      .where(eq(entries.status, 'posted'));
    return yearToClose({ yearStarts, lastClosed: closed?.last ?? null, oldestPosted: posted?.oldest ?? null });
  }

  private async draftsIn(tx: StoreTx, year: { starts: string; ends: string }) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(entries)
      .where(and(eq(entries.status, 'draft'), gte(entries.date, year.starts), lte(entries.date, year.ends)));
    return row?.n ?? 0;
  }

  /** The journal and accounts are the store's and in use, and the day is after the lock date. */
  private async check(
    tx: StoreTx,
    entry: { journalId: string; date: string; lines: Pick<Line, 'accountId'>[] },
  ): Promise<void> {
    const [journal] = await tx
      .select({ archived: journals.archived })
      .from(journals)
      .where(eq(journals.id, entry.journalId));
    if (!journal) throw invalid({ journalId: 'Choose a journal' });
    if (journal.archived) throw invalid({ journalId: 'This journal is archived' });
    const ids = [...new Set(entry.lines.map((line) => line.accountId))];
    const found = ids.length
      ? await tx
          .select({ id: accounts.id, archived: accounts.archived })
          .from(accounts)
          .where(inArray(accounts.id, ids))
      : [];
    const byId = new Map(found.map((each) => [each.id, each]));
    const wrong: Record<string, string> = {};
    entry.lines.forEach((line, i) => {
      const account = byId.get(line.accountId);
      if (!account) wrong[`lines.${i}.accountId`] = 'Choose an account';
      else if (account.archived) wrong[`lines.${i}.accountId`] = 'This account is archived';
    });
    if (Object.keys(wrong).length > 0) throw invalid(wrong);
    await this.afterLock(tx, entry.date);
  }

  private async afterLock(tx: StoreTx, date: string) {
    const { lockedThrough } = await booksFor(tx, 'share');
    if (lockedThrough && date <= lockedThrough) {
      throw invalid({ date: `The books are locked through ${lockedThrough}. Choose a later day` });
    }
  }

  private async draftFor(tx: StoreTx, id: string) {
    const [entry] = await tx.select().from(entries).where(eq(entries.id, id)).for('update');
    if (!entry) throw notFound('entry');
    if (entry.status !== 'draft') {
      throw conflict('ENTRY_POSTED', 'A posted entry cannot be changed. Reverse it instead.');
    }
    return entry;
  }

  private async writeLines(
    tx: StoreTx,
    entryId: string,
    input: Pick<Line, 'accountId' | 'debit' | 'credit' | 'description'>[],
  ) {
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
  private async publish(tx: StoreTx, id: string): Promise<string> {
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
    await tx.update(entries).set({ status: 'posted', number, postedAt: new Date() }).where(eq(entries.id, id));
    return number;
  }

  private rows(tx: StoreTx) {
    return tx
      .select({
        id: entries.id,
        number: entries.number,
        status: entries.status,
        kind: entries.kind,
        date: entries.date,
        memo: entries.memo,
        currency: entries.currency,
        journalId: journals.id,
        journalCode: journals.code,
        journalName: journals.name,
        total: sql<string>`(select coalesce(sum(${lines.debit}), 0) from ${lines} where ${lines.entryId} = ${entries.id})`,
        reversed: sql<boolean>`${entries.reversedBy} is not null`,
      })
      .from(entries)
      .innerJoin(journals, eq(journals.id, entries.journalId))
      .$dynamic();
  }

  private async find(tx: StoreTx, id: string) {
    const [row] = await this.rows(tx).where(eq(entries.id, id));
    if (!row) throw notFound('entry');
    const [entry] = await tx.select().from(entries).where(eq(entries.id, id));
    const shown = await tx
      .select({
        id: lines.id,
        debit: lines.debit,
        credit: lines.credit,
        description: lines.description,
        account: {
          id: accounts.id,
          code: accounts.code,
          name: accounts.name,
          type: accounts.type,
          archived: accounts.archived,
        },
      })
      .from(lines)
      .innerJoin(accounts, eq(accounts.id, lines.accountId))
      .where(eq(lines.entryId, id))
      .orderBy(asc(lines.position));
    const linked = [entry!.reverses, entry!.reversedBy].filter((each): each is string => !!each);
    const numbers = linked.length
      ? await tx.select({ id: entries.id, number: entries.number }).from(entries).where(inArray(entries.id, linked))
      : [];
    const numberOf = (other: string | null) => (other ? (numbers.find((each) => each.id === other) ?? null) : null);
    const { lockedThrough } = await booksFor(tx);
    return {
      ...rowOf(row),
      credits: shown.reduce((sum, line) => sum + line.credit, 0),
      lines: shown,
      reverses: numberOf(entry!.reverses),
      reversedBy: numberOf(entry!.reversedBy),
      createdAt: entry!.createdAt,
      postedAt: entry!.postedAt,
      locked: !!lockedThrough && entry!.date <= lockedThrough,
    };
  }
}

function rowOf(row: {
  id: string;
  number: string | null;
  status: EntryRow['status'];
  kind: EntryRow['kind'];
  date: string;
  memo: string;
  currency: string;
  journalId: string;
  journalCode: string;
  journalName: Record<string, string>;
  total: string;
  reversed: boolean;
}): EntryRow {
  const { journalId, journalCode, journalName, total, ...rest } = row;
  return { ...rest, journal: { id: journalId, code: journalCode, name: journalName }, total: Number(total) };
}

const draftName = (memo: string) => (memo ? `Draft: ${memo.slice(0, 80)}` : 'Draft entry');

async function storeOf(tx: StoreTx) {
  const [store] = await tx
    .select({ currency: stores.currency, timeZone: stores.timeZone })
    .from(stores)
    .where(eq(stores.id, tx.storeId));
  return store!;
}

/**
 * The store's books, which exist once the app has been switched on. Posting holds them `share`, so the lock date
 * cannot move under it; moving the lock date and closing a year hold them for `update`.
 */
export async function booksFor(tx: StoreTx, hold?: 'share' | 'update') {
  const query = tx.select().from(books).where(eq(books.storeId, tx.storeId));
  const [found] = await (hold ? query.for(hold) : query);
  if (!found) throw conflict('BOOKS_NOT_READY', 'Switch the Accounting app on first.');
  return found;
}
