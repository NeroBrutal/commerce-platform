import {
  audit,
  changes,
  conflict,
  Database,
  invalid,
  LANGUAGES,
  notFound,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { accounts, ACCOUNT_TYPES, entries, JOURNAL_KINDS, journals, lines } from './tables.js';

const nameInput = z
  .partialRecord(z.enum(LANGUAGES), z.string().trim().max(120))
  .refine((name) => Object.values(name).some(Boolean), 'Enter a name in at least one language');

export const accountInput = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,15}$/, 'Use up to 16 letters, digits, dots or dashes'),
  name: nameInput,
  type: z.enum(ACCOUNT_TYPES),
});
export const accountChange = accountInput.partial().extend({ archived: z.boolean().optional() });
export const accountView = z.object({
  id: z.string(),
  code: z.string(),
  name: z.record(z.string(), z.string()),
  type: z.enum(ACCOUNT_TYPES),
  role: z.string().nullable(),
  archived: z.boolean(),
  /** Its posted debits and credits, all time, in the store's currency. */
  debit: z.number(),
  credit: z.number(),
  /** Whether any entry, a draft included, uses it. Such an account can be archived but not deleted. */
  used: z.boolean(),
});

export const journalInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,6}$/, 'Use up to 6 letters or digits'),
  name: nameInput,
  kind: z.enum(JOURNAL_KINDS),
});
export const journalChange = journalInput.partial().extend({ archived: z.boolean().optional() });
export const journalView = z.object({
  id: z.string(),
  code: z.string(),
  name: z.record(z.string(), z.string()),
  kind: z.enum(JOURNAL_KINDS),
  role: z.string().nullable(),
  archived: z.boolean(),
  /** How many entries it has posted. A journal with posted entries keeps its code. */
  posted: z.number(),
  drafts: z.number(),
});

/** More would be a mistake, not a chart. */
const MOST_ACCOUNTS = 1000;
const MOST_JOURNALS = 50;

const nameOf = (name: Record<string, string>) => name['en'] || Object.values(name).find(Boolean) || '';

@Injectable()
export class AccountsService {
  constructor(@Inject(Database) private readonly db: Database) {}

  accounts(storeId: string) {
    return this.db.inStore(storeId, (tx) => this.allAccounts(tx));
  }

  addAccount(by: Staff, input: z.output<typeof accountInput>) {
    return this.db.inStore(by.storeId, (tx) => this.addAccountIn(tx, by, input));
  }

  /** Adds an account inside a transaction another app holds, such as a bank account's own ledger account. */
  async addAccountIn(tx: StoreTx, by: Staff, input: z.output<typeof accountInput>, role?: string) {
    const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(accounts);
    if (n >= MOST_ACCOUNTS) throw conflict('TOO_MANY_ACCOUNTS', `A store can have at most ${MOST_ACCOUNTS} accounts.`);
    await this.codeIsFree(tx, input.code);
    const [made] = await tx
      .insert(accounts)
      .values({ ...input, storeId: by.storeId, ...(role ? { role } : {}) })
      .returning();
    await audit(tx, by, {
      storeId: by.storeId,
      action: 'account.added',
      subject: `${made!.code} ${nameOf(made!.name)}`,
    });
    return (await this.allAccounts(tx, made!.id))[0]!;
  }

  changeAccount(by: Staff, id: string, input: z.output<typeof accountChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [account] = await this.allAccounts(tx, id, true);
      if (!account) throw notFound('account');
      if (input.code !== undefined && input.code !== account.code) await this.codeIsFree(tx, input.code, id);
      if (input.type !== undefined && input.type !== account.type && account.used) {
        throw invalid({ type: 'An account with entries keeps its type. Make a new account instead' });
      }
      if (input.archived && !account.archived) {
        if (account.role === 'retained_earnings') {
          throw invalid({ archived: 'The year-end close moves profit into this account, so it stays' });
        }
        if (account.debit !== account.credit) {
          throw invalid({ archived: 'Move its balance to another account first' });
        }
      }
      const change = { ...input, ...(input.name ? { name: input.name as Record<string, string> } : {}) };
      await tx.update(accounts).set(change).where(eq(accounts.id, id));
      const { debit: _debit, credit: _credit, used: _used, ...before } = account;
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'account.changed',
        subject: `${input.code ?? account.code} ${nameOf(input.name ?? account.name)}`,
        details: changes(before, change),
      });
      return (await this.allAccounts(tx, id))[0]!;
    });
  }

  /** Only an account no entry has ever used, and that the platform does not rely on. */
  removeAccount(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [account] = await this.allAccounts(tx, id, true);
      if (!account) throw notFound('account');
      if (account.used)
        throw conflict('ACCOUNT_USED', 'An account with entries cannot be deleted. Archive it instead.');
      if (account.role) throw conflict('ACCOUNT_NEEDED', 'The platform uses this account. Archive it instead.');
      await tx.delete(accounts).where(eq(accounts.id, id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'account.deleted',
        subject: `${account.code} ${nameOf(account.name)}`,
      });
    });
  }

  journals(storeId: string) {
    return this.db.inStore(storeId, (tx) => this.allJournals(tx));
  }

  addJournal(by: Staff, input: z.output<typeof journalInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(journals);
      if (n >= MOST_JOURNALS)
        throw conflict('TOO_MANY_JOURNALS', `A store can have at most ${MOST_JOURNALS} journals.`);
      await this.journalCodeIsFree(tx, input.code);
      const [made] = await tx
        .insert(journals)
        .values({ ...input, storeId: by.storeId })
        .returning();
      await audit(tx, by, { storeId: by.storeId, action: 'journal.added', subject: nameOf(made!.name) });
      return (await this.allJournals(tx, made!.id))[0]!;
    });
  }

  changeJournal(by: Staff, id: string, input: z.output<typeof journalChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [journal] = await this.allJournals(tx, id);
      if (!journal) throw notFound('journal');
      if (input.code !== undefined && input.code !== journal.code) {
        if (journal.posted > 0) throw invalid({ code: 'A journal with posted entries keeps its code' });
        await this.journalCodeIsFree(tx, input.code, id);
      }
      if (input.archived && journal.role === 'general') {
        throw invalid({ archived: 'The year-end close posts in this journal, so it stays' });
      }
      const change = { ...input, ...(input.name ? { name: input.name as Record<string, string> } : {}) };
      await tx.update(journals).set(change).where(eq(journals.id, id));
      const { posted: _posted, drafts: _drafts, ...before } = journal;
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'journal.changed',
        subject: nameOf(input.name ?? journal.name),
        details: changes(before, change),
      });
      return (await this.allJournals(tx, id))[0]!;
    });
  }

  /** Every account by code, with its posted totals; or one, locked against a change at the same time. */
  async allAccounts(tx: StoreTx, id?: string, lock = false) {
    if (id && lock) await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id)).for('update');
    const totals = tx
      .select({
        accountId: lines.accountId,
        debit: sql<string>`sum(${lines.debit}) filter (where ${entries.status} = 'posted')`.as('debit'),
        credit: sql<string>`sum(${lines.credit}) filter (where ${entries.status} = 'posted')`.as('credit'),
      })
      .from(lines)
      .innerJoin(entries, eq(entries.id, lines.entryId))
      .groupBy(lines.accountId)
      .as('totals');
    const rows = await tx
      .select({
        id: accounts.id,
        code: accounts.code,
        name: accounts.name,
        type: accounts.type,
        role: accounts.role,
        archived: accounts.archived,
        debit: totals.debit,
        credit: totals.credit,
        used: sql<boolean>`${totals.accountId} is not null`,
      })
      .from(accounts)
      .leftJoin(totals, eq(totals.accountId, accounts.id))
      .where(id ? eq(accounts.id, id) : undefined)
      .orderBy(asc(accounts.code));
    return rows.map((row) => ({ ...row, debit: Number(row.debit ?? 0), credit: Number(row.credit ?? 0) }));
  }

  async allJournals(tx: StoreTx, id?: string) {
    const rows = await tx
      .select()
      .from(journals)
      .where(id ? eq(journals.id, id) : undefined)
      .orderBy(asc(journals.id));
    const counts = await tx
      .select({
        journalId: entries.journalId,
        posted: sql<number>`(count(*) filter (where ${entries.status} = 'posted'))::int`,
        drafts: sql<number>`(count(*) filter (where ${entries.status} = 'draft'))::int`,
      })
      .from(entries)
      .where(id ? eq(entries.journalId, id) : undefined)
      .groupBy(entries.journalId);
    const byJournal = new Map(counts.map((each) => [each.journalId, each]));
    return rows.map(({ storeId: _store, createdAt: _created, ...journal }) => ({
      ...journal,
      posted: byJournal.get(journal.id)?.posted ?? 0,
      drafts: byJournal.get(journal.id)?.drafts ?? 0,
    }));
  }

  private async codeIsFree(tx: StoreTx, code: string, except?: string) {
    const [taken] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(sql`lower(${accounts.code}) = lower(${code})`, except ? ne(accounts.id, except) : undefined));
    if (taken) throw invalid({ code: 'Another account has this code' });
  }

  private async journalCodeIsFree(tx: StoreTx, code: string, except?: string) {
    const [taken] = await tx
      .select({ id: journals.id })
      .from(journals)
      .where(and(eq(journals.code, code), except ? ne(journals.id, except) : undefined));
    if (taken) throw invalid({ code: 'Another journal has this code' });
  }
}
