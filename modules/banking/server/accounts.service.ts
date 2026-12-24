import { audit, conflict, Database, invalid, notFound, stores, type Staff, type StoreTx } from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { accountInput, accounts, AccountsService, journalEntries, journalLines } from '../../accounting/public.js';
import {
  decode,
  fingerprints,
  guessEncoding,
  guessMapping,
  headingOf,
  mappingInput,
  MOST_BYTES,
  MOST_LINES,
  readLines,
  rowsOf,
  type Mapping,
} from './csv.js';
import { bankAccounts, bankLines, bankMatches, bankStatements, bankUploads } from './tables.js';

/** A store's bank accounts, and their statements: sent as CSV files, read as the person says, and imported once. */

export const bankAccountInput = z.object({
  name: z.string().trim().min(1, 'Name the account').max(80),
  bank: z.string().trim().max(80).default(''),
  /** The end of the account number, to tell accounts apart. The rest is not kept. */
  numberEnd: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z]{0,4}$/, 'Enter at most the last four letters or digits')
    .default(''),
  /** A bank or cash account of the chart it is. Left out, a new one is added to the chart for it. */
  accountId: z.uuid().nullable().default(null),
  /** The code of the new account; the next free one after the Bank account's when left out. */
  code: accountInput.shape.code.optional(),
});
export const bankAccountChange = z
  .object({
    name: bankAccountInput.shape.name,
    bank: z.string().trim().max(80),
    numberEnd: z
      .string()
      .trim()
      .regex(/^[0-9A-Za-z]{0,4}$/, 'Enter at most the last four letters or digits'),
    archived: z.boolean(),
  })
  .partial();

const accountRef = z.object({ id: z.string(), code: z.string(), name: z.record(z.string(), z.string()) });
export const bankAccountView = z.object({
  id: z.string(),
  name: z.string(),
  bank: z.string(),
  numberEnd: z.string(),
  archived: z.boolean(),
  /** Its account in the chart. */
  account: accountRef,
  currency: z.string(),
  /** What the books say it holds: its account's posted balance. */
  bookBalance: z.number(),
  /** The balance the bank gave on the latest line that had one, and that line's day. */
  statementBalance: z.number().nullable(),
  statementDate: z.string().nullable(),
  /** Statement lines not matched yet, and the money in and out on them. */
  toMatch: z.number(),
  toMatchIn: z.number(),
  toMatchOut: z.number(),
  matched: z.number(),
  /** Lines in the books on its account, since its first statement line, that no statement line is matched to yet. */
  notOnStatement: z.number(),
  lastImport: z.date().nullable(),
});
export type BankAccountView = z.output<typeof bankAccountView>;

export const uploadText = z.object({
  fileName: z.string().trim().max(200).default(''),
  /** The CSV file's text. Larger files are sent as the file itself. */
  text: z.string().min(1, 'The file is empty').max(250_000),
});
export const uploadQuery = z.object({ name: z.string().trim().max(200).default('') });
export const previewInput = z.object({ mapping: mappingInput.optional() });
export const importInput = z.object({
  mapping: mappingInput,
  /** Import the lines that can be read and leave out the rows that cannot. */
  skipProblems: z.boolean().default(false),
});

const lineShown = z.object({
  row: z.number(),
  date: z.string(),
  description: z.string(),
  reference: z.string(),
  amount: z.number(),
  balance: z.number().nullable(),
  /** Imported before: it will be skipped. */
  duplicate: z.boolean(),
});
export const previewView = z.object({
  uploadId: z.string(),
  bankAccountId: z.string(),
  fileName: z.string(),
  currency: z.string(),
  /** The column names in the heading row (or Column 1, 2… when it has none), to choose from. */
  columns: z.array(z.string()),
  /** The first rows of the file as they are, to see what each column holds. */
  rows: z.array(z.array(z.string())),
  mapping: z.custom<Mapping>(),
  /** Whether the mapping is the one kept from this account's last import. */
  saved: z.boolean(),
  lines: z.array(lineShown),
  count: z.number(),
  duplicates: z.number(),
  problems: z.array(z.object({ row: z.number(), message: z.string() })),
  problemCount: z.number(),
  from: z.string().nullable(),
  to: z.string().nullable(),
});
export type Preview = z.output<typeof previewView>;

export const statementView = z.object({
  id: z.string(),
  fileName: z.string(),
  firstDate: z.string(),
  lastDate: z.string(),
  lines: z.number(),
  skipped: z.number(),
  matched: z.number(),
  importedAt: z.date(),
});

/** Whether a file's column names are the ones kept with the mapping. */
const sameHeading = (heading: string[], kept: unknown) =>
  Array.isArray(kept) && kept.length === heading.length && kept.every((name, i) => name === heading[i]);

/** More would be a mistake, not a business. */
const MOST_ACCOUNTS = 50;

/** Digits after the point of a currency: 2 for AED, 3 for KWD. */
export const digitsOf = (currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

@Injectable()
export class BankAccountsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AccountsService) private readonly chart: AccountsService,
  ) {}

  list(storeId: string) {
    return this.db.inStore(storeId, async (tx) => {
      const rows = await tx
        .select({ id: bankAccounts.id })
        .from(bankAccounts)
        .orderBy(asc(bankAccounts.archived), asc(bankAccounts.createdAt));
      return this.views(
        tx,
        rows.map((row) => row.id),
      );
    });
  }

  one(storeId: string, id: string) {
    return this.db.inStore(storeId, async (tx) => {
      const [found] = await this.views(tx, [id]);
      if (!found) throw notFound('bank account');
      return found;
    });
  }

  add(by: Staff, input: z.output<typeof bankAccountInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(bankAccounts);
      if (n >= MOST_ACCOUNTS) {
        throw conflict('TOO_MANY_BANK_ACCOUNTS', `A store can have at most ${MOST_ACCOUNTS} bank accounts.`);
      }
      let accountId = input.accountId;
      if (accountId) {
        const [account] = await tx
          .select({ type: accounts.type, archived: accounts.archived })
          .from(accounts)
          .where(eq(accounts.id, accountId));
        if (!account || account.type !== 'bank_cash') throw invalid({ accountId: 'Choose a bank or cash account' });
        if (account.archived) throw invalid({ accountId: 'This account is archived' });
        const [taken] = await tx
          .select({ name: bankAccounts.name })
          .from(bankAccounts)
          .where(eq(bankAccounts.accountId, accountId));
        if (taken) throw invalid({ accountId: `This account is the bank account "${taken.name}" already` });
      } else {
        const name = Object.fromEntries((await languagesOf(tx)).map((language) => [language, input.name]));
        const made = await this.chart.addAccountIn(tx, by, {
          code: input.code ?? (await nextCode(tx)),
          name,
          type: 'bank_cash',
        });
        accountId = made.id;
      }
      const [made] = await tx
        .insert(bankAccounts)
        .values({ storeId: by.storeId, accountId, name: input.name, bank: input.bank, numberEnd: input.numberEnd })
        .returning({ id: bankAccounts.id });
      await audit(tx, by, { storeId: by.storeId, action: 'bank-account.added', subject: input.name });
      return (await this.views(tx, [made!.id]))[0]!;
    });
  }

  change(by: Staff, id: string, input: z.output<typeof bankAccountChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [current] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, id)).for('update');
      if (!current) throw notFound('bank account');
      await tx.update(bankAccounts).set(input).where(eq(bankAccounts.id, id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: input.archived === true ? 'bank-account.archived' : 'bank-account.changed',
        subject: input.name ?? current.name,
      });
      return (await this.views(tx, [id]))[0]!;
    });
  }

  /** Keeps a file to import and gives its preview. Files sent more than a day ago and never imported are let go. */
  upload(by: Staff, bankAccountId: string, fileName: string, body: Uint8Array) {
    if (body.byteLength === 0) throw invalid({ file: 'The file is empty' });
    if (body.byteLength > MOST_BYTES)
      throw invalid({ file: 'A file can be at most 2 MB. Import a few months at a time' });
    return this.db.inStore(by.storeId, async (tx) => {
      await openAccount(tx, bankAccountId);
      await tx.delete(bankUploads).where(lt(bankUploads.createdAt, sql`now() - interval '1 day'`));
      const [made] = await tx
        .insert(bankUploads)
        .values({
          storeId: by.storeId,
          bankAccountId,
          fileName: fileName.slice(0, 200),
          body: Buffer.from(body),
        })
        .returning({ id: bankUploads.id });
      return this.read(tx, made!.id);
    });
  }

  /** The file read with `mapping`, or with the account's kept one, or with a guess. */
  preview(storeId: string, uploadId: string, mapping?: Mapping) {
    return this.db.inStore(storeId, (tx) => this.read(tx, uploadId, mapping));
  }

  /** Imports the lines of the file new to the account, keeps how it was read for the next file, and lets the file go. */
  import(by: Staff, uploadId: string, input: z.output<typeof importInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const upload = await uploadOf(tx, uploadId);
      // One import at a time on an account, so a line is never imported twice.
      await tx
        .select({ id: bankAccounts.id })
        .from(bankAccounts)
        .where(eq(bankAccounts.id, upload.bankAccountId))
        .for('update');
      const { lines, problems } = await this.linesOf(tx, upload, input.mapping);
      if (problems.length > 0 && !input.skipProblems) {
        throw conflict(
          'STATEMENT_UNREADABLE',
          `${problems.length === 1 ? 'A row' : `${problems.length} rows`} cannot be read (row ${problems
            .slice(0, 3)
            .map((each) => each.row)
            .join(', ')}). Change how the file is read, or leave ${problems.length === 1 ? 'it' : 'them'} out.`,
        );
      }
      if (lines.length === 0) throw conflict('STATEMENT_EMPTY', 'No lines with a date and an amount were found.');
      const prints = fingerprints(lines);
      const seen = await knownPrints(tx, upload.bankAccountId, prints);
      const fresh = lines
        .map((line, i) => ({ ...line, fingerprint: prints[i]! }))
        .filter((line) => !seen.has(line.fingerprint));
      if (fresh.length === 0) {
        throw conflict('STATEMENT_NOTHING_NEW', 'Every line in this file has been imported already.');
      }
      const days = fresh.map((line) => line.date).sort();
      const [statement] = await tx
        .insert(bankStatements)
        .values({
          storeId: by.storeId,
          bankAccountId: upload.bankAccountId,
          fileName: upload.fileName,
          firstDate: days[0]!,
          lastDate: days.at(-1)!,
          lines: fresh.length,
          skipped: lines.length - fresh.length,
        })
        .returning();
      for (let start = 0; start < fresh.length; start += 500) {
        await tx.insert(bankLines).values(
          fresh.slice(start, start + 500).map((line, i) => ({
            storeId: by.storeId,
            bankAccountId: upload.bankAccountId,
            statementId: statement!.id,
            position: start + i,
            date: line.date,
            description: line.description,
            reference: line.reference,
            amount: line.amount,
            balance: line.balance,
            fingerprint: line.fingerprint,
          })),
        );
      }
      // Kept with the file's column names, to be used again only for a file that has the same ones.
      const heading = headingOf(
        rowsOf(decode(upload.body, input.mapping.encoding), input.mapping.delimiter),
        input.mapping,
      );
      await tx
        .update(bankAccounts)
        .set({ mapping: { ...input.mapping, heading } })
        .where(eq(bankAccounts.id, upload.bankAccountId));
      await tx.delete(bankUploads).where(eq(bankUploads.id, uploadId));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'statement.imported',
        subject: upload.fileName || 'Statement',
        details: { lines: fresh.length, skipped: lines.length - fresh.length },
      });
      return { ...statement!, matched: 0 };
    });
  }

  statements(storeId: string, bankAccountId: string) {
    return this.db.inStore(storeId, async (tx) => {
      await openAccount(tx, bankAccountId, true);
      return tx
        .select({
          id: bankStatements.id,
          fileName: bankStatements.fileName,
          firstDate: bankStatements.firstDate,
          lastDate: bankStatements.lastDate,
          lines: bankStatements.lines,
          skipped: bankStatements.skipped,
          importedAt: bankStatements.importedAt,
          // Named in full: inside the subquery a bare "id" would be the line's own.
          matched: sql<number>`(select count(*)::int from bank_lines l
            where l.statement_id = "bank_statements"."id" and l.matched_at is not null)`,
        })
        .from(bankStatements)
        .where(eq(bankStatements.bankAccountId, bankAccountId))
        .orderBy(desc(bankStatements.importedAt))
        .limit(200);
    });
  }

  /** Takes back an import, so it can be imported again read another way. Only while none of its lines is matched. */
  removeStatement(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [statement] = await tx.select().from(bankStatements).where(eq(bankStatements.id, id)).for('update');
      if (!statement) throw notFound('statement');
      const [matched] = await tx
        .select({ id: bankLines.id })
        .from(bankLines)
        .where(and(eq(bankLines.statementId, id), sql`${bankLines.matchedAt} is not null`))
        .limit(1);
      if (matched) {
        throw conflict('STATEMENT_MATCHED', 'Some of its lines are matched. Unmatch them first, then take it back.');
      }
      await tx.delete(bankStatements).where(eq(bankStatements.id, id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'statement.removed',
        subject: statement.fileName || 'Statement',
        details: { lines: statement.lines },
      });
    });
  }

  // Helpers ---------------------------------------------------------------------------------------------------------

  private async read(tx: StoreTx, uploadId: string, given?: Mapping): Promise<Preview> {
    const upload = await uploadOf(tx, uploadId);
    const store = await storeOf(tx);
    const [account] = await tx
      .select({ mapping: bankAccounts.mapping })
      .from(bankAccounts)
      .where(eq(bankAccounts.id, upload.bankAccountId));
    const kept = account?.mapping ? mappingInput.safeParse(account.mapping) : undefined;
    // The kept way of reading fits only a file with the same column names as the last one.
    const fits =
      kept?.success &&
      sameHeading(
        headingOf(rowsOf(decode(upload.body, kept.data.encoding), kept.data.delimiter), kept.data),
        account!.mapping!.heading,
      );
    let mapping: Mapping;
    let saved = false;
    if (given) mapping = given;
    else if (kept?.success && fits) {
      mapping = kept.data;
      saved = true;
    } else {
      const encoding = guessEncoding(upload.body, store.languages.includes('ar'));
      mapping = guessMapping(decode(upload.body, encoding), encoding, store.country);
    }
    const rows = rowsOf(decode(upload.body, mapping.encoding), mapping.delimiter);
    if (rows.length > MOST_LINES + 100) {
      throw invalid({ file: `A file can have at most ${MOST_LINES} lines. Import a few months at a time` });
    }
    const width = Math.max(0, ...rows.slice(0, 50).map((row) => row.length));
    const heading = rows[mapping.headerRow] ?? [];
    const columns = Array.from({ length: width }, (_, i) => heading[i] || `Column ${i + 1}`);
    const { lines, problems } = readLines(rows, mapping, digitsOf(store.currency));
    const prints = fingerprints(lines);
    const seen = await knownPrints(tx, upload.bankAccountId, prints);
    const duplicate = prints.map((print) => seen.has(print));
    return {
      uploadId,
      bankAccountId: upload.bankAccountId,
      fileName: upload.fileName,
      currency: store.currency,
      columns,
      rows: rows.slice(mapping.headerRow + 1, mapping.headerRow + 4),
      mapping,
      saved,
      lines: lines.slice(0, 100).map((line, i) => ({ ...line, duplicate: duplicate[i]! })),
      count: lines.length,
      duplicates: duplicate.filter(Boolean).length,
      problems: problems.slice(0, 20),
      problemCount: problems.length,
      from: lines[0]?.date ?? null,
      to: lines.at(-1)?.date ?? null,
    };
  }

  private async linesOf(tx: StoreTx, upload: { body: Buffer }, mapping: Mapping) {
    const store = await storeOf(tx);
    const rows = rowsOf(decode(upload.body, mapping.encoding), mapping.delimiter);
    const read = readLines(rows, mapping, digitsOf(store.currency));
    if (read.lines.length > MOST_LINES) {
      throw invalid({ file: `A file can have at most ${MOST_LINES} lines. Import a few months at a time` });
    }
    return read;
  }

  /** Bank accounts by id, with their balances and what is left to match. */
  async views(tx: StoreTx, ids: string[]): Promise<BankAccountView[]> {
    if (ids.length === 0) return [];
    const store = await storeOf(tx);
    const rows = await tx
      .select({
        bank: bankAccounts,
        account: { id: accounts.id, code: accounts.code, name: accounts.name },
      })
      .from(bankAccounts)
      .innerJoin(accounts, eq(accounts.id, bankAccounts.accountId))
      .where(inArray(bankAccounts.id, ids));
    const books = await tx
      .select({
        accountId: journalLines.accountId,
        balance: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)`,
      })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(
        and(
          eq(journalEntries.status, 'posted'),
          inArray(
            journalLines.accountId,
            rows.map((row) => row.bank.accountId),
          ),
        ),
      )
      .groupBy(journalLines.accountId);
    const lines = await tx
      .select({
        bankAccountId: bankLines.bankAccountId,
        toMatch: sql<number>`count(*) filter (where ${bankLines.matchedAt} is null)::int`,
        toMatchIn: sql<string>`coalesce(sum(${bankLines.amount}) filter (where ${bankLines.matchedAt} is null and ${bankLines.amount} > 0), 0)`,
        toMatchOut: sql<string>`coalesce(-sum(${bankLines.amount}) filter (where ${bankLines.matchedAt} is null and ${bankLines.amount} < 0), 0)`,
        matched: sql<number>`count(*) filter (where ${bankLines.matchedAt} is not null)::int`,
        first: sql<string | null>`min(${bankLines.date})::text`,
      })
      .from(bankLines)
      .where(inArray(bankLines.bankAccountId, ids))
      .groupBy(bankLines.bankAccountId);
    const views: BankAccountView[] = [];
    for (const { bank, account } of rows) {
      const counted = lines.find((each) => each.bankAccountId === bank.id);
      const [latest] = await tx
        .select({ balance: bankLines.balance, date: bankLines.date })
        .from(bankLines)
        .where(and(eq(bankLines.bankAccountId, bank.id), sql`${bankLines.balance} is not null`))
        .orderBy(desc(bankLines.date), desc(bankLines.statementId), desc(bankLines.position))
        .limit(1);
      const [lastImport] = await tx
        .select({ at: bankStatements.importedAt })
        .from(bankStatements)
        .where(eq(bankStatements.bankAccountId, bank.id))
        .orderBy(desc(bankStatements.importedAt))
        .limit(1);
      const [missing] = counted?.first
        ? await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(journalLines)
            .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
            .leftJoin(bankMatches, eq(bankMatches.ledgerLineId, journalLines.id))
            .where(
              and(
                eq(journalLines.accountId, bank.accountId),
                eq(journalEntries.status, 'posted'),
                sql`${journalEntries.date} >= ${counted.first}::date`,
                isNull(bankMatches.id),
                // A reversed entry and its reversal cancel out: neither is money that moved.
                isNull(journalEntries.reversedBy),
                isNull(journalEntries.reverses),
              ),
            )
        : [];
      views.push({
        id: bank.id,
        name: bank.name,
        bank: bank.bank,
        numberEnd: bank.numberEnd,
        archived: bank.archived,
        account,
        currency: store.currency,
        bookBalance: Number(books.find((each) => each.accountId === bank.accountId)?.balance ?? 0),
        statementBalance: latest?.balance ?? null,
        statementDate: latest?.date ?? null,
        toMatch: counted?.toMatch ?? 0,
        toMatchIn: Number(counted?.toMatchIn ?? 0),
        toMatchOut: Number(counted?.toMatchOut ?? 0),
        matched: counted?.matched ?? 0,
        notOnStatement: missing?.n ?? 0,
        lastImport: lastImport?.at ?? null,
      });
    }
    return ids.flatMap((id) => views.filter((each) => each.id === id));
  }
}

/** A bank account that can take new statements (or any, to look at). */
export async function openAccount(tx: StoreTx, id: string, archivedToo = false) {
  const [found] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, id));
  if (!found) throw notFound('bank account');
  if (found.archived && !archivedToo) throw conflict('BANK_ACCOUNT_ARCHIVED', 'This bank account is archived.');
  return found;
}

async function uploadOf(tx: StoreTx, id: string) {
  const [found] = await tx.select().from(bankUploads).where(eq(bankUploads.id, id));
  if (!found) throw notFound('file');
  return found;
}

export async function storeOf(tx: StoreTx) {
  const [store] = await tx
    .select({ currency: stores.currency, country: stores.country, languages: stores.languages })
    .from(stores)
    .where(eq(stores.id, tx.storeId));
  return store!;
}

async function languagesOf(tx: StoreTx) {
  const { languages } = await storeOf(tx);
  return languages.length ? languages : ['en'];
}

/** The fingerprints of these lines already imported on the account. */
async function knownPrints(tx: StoreTx, bankAccountId: string, prints: string[]) {
  const seen = new Set<string>();
  for (let start = 0; start < prints.length; start += 1000) {
    const found = await tx
      .select({ fingerprint: bankLines.fingerprint })
      .from(bankLines)
      .where(
        and(
          eq(bankLines.bankAccountId, bankAccountId),
          inArray(bankLines.fingerprint, prints.slice(start, start + 1000)),
        ),
      );
    for (const each of found) seen.add(each.fingerprint);
  }
  return seen;
}

/** The next free code after the Bank account's: 1011, 1012… */
async function nextCode(tx: StoreTx) {
  const [bank] = await tx.select({ code: accounts.code }).from(accounts).where(eq(accounts.role, 'bank'));
  const taken = new Set((await tx.select({ code: accounts.code }).from(accounts)).map((each) => each.code));
  const start = bank && /^\d+$/.test(bank.code) ? Number(bank.code) + 1 : 1011;
  for (let code = start; code < start + 1000; code++) if (!taken.has(String(code))) return String(code);
  throw invalid({ code: 'Choose a code for its account' });
}
