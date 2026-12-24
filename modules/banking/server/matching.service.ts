import {
  audit,
  can,
  conflict,
  contains,
  Database,
  forbidden,
  invalid,
  listQuery,
  notFound,
  page,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  accounts,
  accountsById,
  bookDays,
  journalEntries,
  journalLines,
  postEntry,
  reverseEntry,
} from '../../accounting/public.js';
import { customers } from '../../customers/public.js';
import {
  AdvancesService,
  documents,
  DocumentsService,
  KIND_INFO,
  suppliers,
  type Side,
} from '../../invoicing/public.js';
import { digitsOf, openAccount, storeOf } from './accounts.service.js';
import {
  moneyIn,
  suggest,
  type DocumentCandidate,
  type LedgerCandidate,
  type MatchItem,
  type RuleCandidate,
} from './suggest.js';
import { bankAccounts, bankLines, bankMatches, bankRules, DIRECTIONS, type Made } from './tables.js';

/**
 * Matching statement lines to the books. A line is matched once ledger lines on the bank's account add up to it:
 * lines already there (a payment recorded by hand), or ones the match makes (paying invoices or bills, an advance, an
 * entry to other accounts). Unmatching undoes what the match made. See docs/banking.md.
 */

const amount = z.int().min(1, 'Enter an amount').max(1e14);
export const matchItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ledger'), lineId: z.uuid() }),
  z.object({ kind: z.literal('document'), documentId: z.uuid(), amount }),
  z.object({ kind: z.literal('advance'), side: z.enum(['sales', 'purchases']), partyId: z.uuid(), amount }),
  z.object({
    kind: z.literal('account'),
    accountId: z.uuid({ error: 'Choose an account' }),
    /** Above zero is money in, below it money out. */
    amount: z
      .int()
      .min(-1e14)
      .max(1e14)
      .refine((value) => value !== 0, 'Enter an amount'),
    memo: z.string().trim().max(200).default(''),
  }),
]);
export const matchInput = z.object({ items: z.array(matchItem).min(1, 'Choose what it was').max(50) });
export const matchManyInput = z.object({
  lines: z
    .array(z.object({ lineId: z.uuid(), items: matchInput.shape.items }))
    .min(1)
    .max(100),
});
export const lineQuery = listQuery.extend({
  /** `open`: not matched yet, oldest first. `matched`: newest first. */
  state: z.enum(['open', 'matched']).default('open'),
});
export const ledgerQuery = z.object({
  search: z.string().trim().max(100).optional(),
  /** Only lines of this amount: above zero money in. */
  amount: z.coerce.number().int().optional(),
});
export const ruleInput = z.object({
  /** Words the line's description has, such as DEWA. */
  contains: z.string().trim().min(2, 'Enter at least two letters').max(100),
  direction: z.enum(DIRECTIONS).default('both'),
  accountId: z.uuid({ error: 'Choose an account' }),
  memo: z.string().trim().max(200).default(''),
  /** One bank account's lines, or every account's when left out. */
  bankAccountId: z.uuid().nullable().default(null),
});
export const ruleChange = ruleInput.partial();

const accountRef = z.object({ id: z.string(), code: z.string(), name: z.record(z.string(), z.string()) });
const ledgerLine = z.object({
  id: z.string(),
  entryId: z.string(),
  number: z.string().nullable(),
  date: z.string(),
  memo: z.string(),
  amount: z.number(),
});
export const ruleView = z.object({
  id: z.string(),
  contains: z.string(),
  direction: z.enum(DIRECTIONS),
  account: accountRef,
  memo: z.string(),
  bankAccount: z.object({ id: z.string(), name: z.string() }).nullable(),
});
const suggestionView = z.object({
  kind: z.enum(['ledger', 'documents', 'rule']),
  /** The only good one, with the amount exact: it can be confirmed with the others that are. */
  sure: z.boolean(),
  items: z.array(matchItem),
  ledger: ledgerLine.optional(),
  documents: z
    .array(
      z.object({
        id: z.string(),
        kind: z.string(),
        number: z.string(),
        party: z.object({ id: z.string(), name: z.string() }),
        open: z.number(),
        paid: z.number(),
      }),
    )
    .optional(),
  rule: z.object({ id: z.string(), contains: z.string(), account: accountRef, memo: z.string() }).optional(),
});
export const lineView = z.object({
  id: z.string(),
  bankAccountId: z.string(),
  date: z.string(),
  description: z.string(),
  reference: z.string(),
  amount: z.number(),
  balance: z.number().nullable(),
  matched: z.boolean(),
  suggestions: z.array(suggestionView),
  /** What it is matched to: each ledger line, the entry it is in, and what the match made. */
  matches: z.array(
    z.object({
      id: z.string(),
      made: z.enum(['ledger', 'payment', 'advance', 'entry']),
      line: ledgerLine,
      source: z.object({ label: z.record(z.string(), z.string()), path: z.string() }).nullable(),
      /** The entry has been reversed since, so the books no longer have this money: unmatch and match again. */
      reversed: z.boolean(),
    }),
  ),
});
export type LineView = z.output<typeof lineView>;
export const matchManyView = z.object({
  matched: z.number(),
  failed: z.array(z.object({ lineId: z.string(), message: z.string() })),
});

/** More open documents than this are not looked through for suggestions; the oldest come first. */
const MOST_DOCUMENTS = 2000;
const MOST_RULES = 200;

const SOURCE = { en: 'Bank statement line', ar: 'سطر كشف الحساب' };

@Injectable()
export class MatchingService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(DocumentsService) private readonly documentsService: DocumentsService,
    @Inject(AdvancesService) private readonly advancesService: AdvancesService,
  ) {}

  lines(storeId: string, bankAccountId: string, query: z.output<typeof lineQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      await openAccount(tx, bankAccountId, true);
      const open = query.state === 'open';
      const like = query.search ? contains(query.search) : undefined;
      const after = query.after
        ? await tx.select({ date: bankLines.date }).from(bankLines).where(eq(bankLines.id, query.after))
        : [];
      const found = await tx
        .select()
        .from(bankLines)
        .where(
          and(
            eq(bankLines.bankAccountId, bankAccountId),
            open ? isNull(bankLines.matchedAt) : isNotNull(bankLines.matchedAt),
            like ? or(ilike(bankLines.description, like), ilike(bankLines.reference, like)) : undefined,
            after[0]
              ? open
                ? sql`(${bankLines.date}, ${bankLines.id}) > (${after[0].date}::date, ${query.after}::uuid)`
                : sql`(${bankLines.date}, ${bankLines.id}) < (${after[0].date}::date, ${query.after}::uuid)`
              : undefined,
          ),
        )
        .orderBy(...(open ? [asc(bankLines.date), asc(bankLines.id)] : [desc(bankLines.date), desc(bankLines.id)]))
        .limit(query.limit + 1);
      return page(await this.views(tx, found), query.limit);
    });
  }

  line(storeId: string, id: string) {
    return this.db.inStore(storeId, async (tx) => {
      const [found] = await tx.select().from(bankLines).where(eq(bankLines.id, id));
      if (!found) throw notFound('statement line');
      return (await this.views(tx, [found]))[0]!;
    });
  }

  /** Lines in the books on the bank's account that no statement line is matched to: what a line can be matched to. */
  ledgerLines(storeId: string, bankAccountId: string, query: z.output<typeof ledgerQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const bank = await openAccount(tx, bankAccountId, true);
      return unmatchedLedger(tx, bank.accountId, query);
    });
  }

  match(by: Staff, lineId: string, input: z.output<typeof matchInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      await this.matchIn(tx, by, lineId, input.items);
      const [line] = await tx.select().from(bankLines).where(eq(bankLines.id, lineId));
      return (await this.views(tx, [line!]))[0]!;
    });
  }

  /** Matches many lines, each on its own: one that cannot be matched leaves the others matched. */
  async matchMany(by: Staff, input: z.output<typeof matchManyInput>) {
    let matched = 0;
    const failed: { lineId: string; message: string }[] = [];
    for (const each of input.lines) {
      try {
        await this.db.inStore(by.storeId, (tx) => this.matchIn(tx, by, each.lineId, each.items));
        matched++;
      } catch (error) {
        const fields = (error as { fields?: Record<string, string> }).fields;
        const message = fields ? Object.values(fields)[0] : (error as Error).message;
        failed.push({ lineId: each.lineId, message: message ?? 'It could not be matched.' });
      }
    }
    return { matched, failed };
  }

  /** Undoes a match: what it made is undone (payments cancelled, entries reversed, today), and the line is open again. */
  unmatch(by: Staff, lineId: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [line] = await tx.select().from(bankLines).where(eq(bankLines.id, lineId)).for('update');
      if (!line) throw notFound('statement line');
      if (!line.matchedAt) throw conflict('LINE_NOT_MATCHED', 'This line is not matched.');
      const matches = await tx.select().from(bankMatches).where(eq(bankMatches.lineId, lineId));
      const { today } = await bookDays(tx);
      const undone = new Set<string>();
      for (const match of matches) {
        if (match.made === 'ledger' || !match.madeId || undone.has(match.madeId)) continue;
        undone.add(match.madeId);
        const reversed = await entryReversed(tx, match.ledgerLineId);
        if (reversed) continue;
        if (match.made === 'payment') {
          const { documentId, side } = await this.documentsService.paymentOf(tx, match.madeId);
          mayInvoice(by, side);
          await this.documentsService.cancelPaymentIn(tx, by, side, documentId, match.madeId, {
            date: later(today, line.date),
          });
        } else if (match.made === 'advance') {
          const [advance] = await this.advancesService.views(tx, [match.madeId]);
          mayInvoice(by, advance!.side);
          await this.advancesService.cancelIn(tx, by, undefined, match.madeId, { date: later(today, line.date) });
        } else {
          await reverseEntry(tx, match.madeId, {
            date: later(today, line.date),
            memo: `Unmatched from the bank statement line of ${line.date}`,
            source: { label: SOURCE, path: linePath(line) },
          });
        }
      }
      await tx.delete(bankMatches).where(eq(bankMatches.lineId, lineId));
      await tx.update(bankLines).set({ matchedAt: null }).where(eq(bankLines.id, lineId));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'line.unmatched',
        subject: subjectOf(line),
        details: { amount: line.amount },
      });
      return (await this.views(tx, [{ ...line, matchedAt: null }]))[0]!;
    });
  }

  rules(storeId: string) {
    return this.db.inStore(storeId, (tx) => ruleViews(tx));
  }

  addRule(by: Staff, input: z.output<typeof ruleInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(bankRules);
      if (n >= MOST_RULES) throw conflict('TOO_MANY_RULES', `A store can have at most ${MOST_RULES} rules.`);
      await checkRule(tx, input);
      const [made] = await tx
        .insert(bankRules)
        .values({ ...input, storeId: by.storeId })
        .returning({ id: bankRules.id });
      await audit(tx, by, { storeId: by.storeId, action: 'rule.added', subject: input.contains });
      return (await ruleViews(tx, made!.id))[0]!;
    });
  }

  changeRule(by: Staff, id: string, input: z.output<typeof ruleChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [current] = await tx.select().from(bankRules).where(eq(bankRules.id, id)).for('update');
      if (!current) throw notFound('rule');
      await checkRule(tx, { ...current, ...input });
      await tx.update(bankRules).set(input).where(eq(bankRules.id, id));
      await audit(tx, by, { storeId: by.storeId, action: 'rule.changed', subject: input.contains ?? current.contains });
      return (await ruleViews(tx, id))[0]!;
    });
  }

  removeRule(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [current] = await tx.select().from(bankRules).where(eq(bankRules.id, id));
      if (!current) throw notFound('rule');
      await tx.delete(bankRules).where(eq(bankRules.id, id));
      await audit(tx, by, { storeId: by.storeId, action: 'rule.removed', subject: current.contains });
    });
  }

  // Matching --------------------------------------------------------------------------------------------------------

  private async matchIn(tx: StoreTx, by: Staff, lineId: string, items: MatchItem[]) {
    const [line] = await tx.select().from(bankLines).where(eq(bankLines.id, lineId)).for('update');
    if (!line) throw notFound('statement line');
    if (line.matchedAt) throw conflict('LINE_MATCHED', 'This line is matched already. Unmatch it first.');
    const bank = await openAccount(tx, line.bankAccountId);

    // What each item adds up to, checked before anything is made.
    let total = 0;
    const ledgerIds = items.flatMap((item) => (item.kind === 'ledger' ? [item.lineId] : []));
    if (new Set(ledgerIds).size !== ledgerIds.length) throw invalid({ items: 'A line in the books is chosen twice' });
    const ledger = ledgerIds.length
      ? await tx
          .select({
            id: journalLines.id,
            accountId: journalLines.accountId,
            amount: sql<string>`${journalLines.debit} - ${journalLines.credit}`,
            status: journalEntries.status,
            matched: bankMatches.id,
          })
          .from(journalLines)
          .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
          .leftJoin(bankMatches, eq(bankMatches.ledgerLineId, journalLines.id))
          .where(inArray(journalLines.id, ledgerIds))
      : [];
    const documentIds = items.flatMap((item) => (item.kind === 'document' ? [item.documentId] : []));
    if (new Set(documentIds).size !== documentIds.length)
      throw invalid({ items: 'An invoice or bill is chosen twice' });
    const found = documentIds.length
      ? await tx
          .select({ id: documents.id, kind: documents.kind, number: documents.number })
          .from(documents)
          .where(inArray(documents.id, documentIds))
      : [];
    const accountIds = items.flatMap((item) => (item.kind === 'account' ? [item.accountId] : []));
    const chart = await accountsById(tx, accountIds);
    items.forEach((item, i) => {
      const at = `items.${i}`;
      if (item.kind === 'ledger') {
        const each = ledger.find((row) => row.id === item.lineId);
        if (!each || each.accountId !== bank.accountId || each.status !== 'posted') {
          throw invalid({ [at]: 'Choose a posted line on this bank account' });
        }
        if (each.matched) throw invalid({ [at]: 'This line in the books is matched to another statement line' });
        total += Number(each.amount);
      } else if (item.kind === 'document') {
        const each = found.find((row) => row.id === item.documentId);
        if (!each) throw invalid({ [at]: 'Choose an invoice or bill' });
        mayInvoice(by, KIND_INFO[each.kind].side);
        total += moneyIn(each.kind) ? item.amount : -item.amount;
      } else if (item.kind === 'advance') {
        mayInvoice(by, item.side);
        total += item.side === 'sales' ? item.amount : -item.amount;
      } else {
        const account = chart.get(item.accountId);
        if (!account) throw invalid({ [`${at}.accountId`]: 'Choose an account' });
        if (account.archived) throw invalid({ [`${at}.accountId`]: 'This account is archived' });
        if (account.type === 'receivable' || account.type === 'payable') {
          throw invalid({
            [`${at}.accountId`]: 'Money customers or suppliers owe goes through their invoices, bills or advances',
          });
        }
        if (item.accountId === bank.accountId) throw invalid({ [`${at}.accountId`]: 'Choose another account' });
        total += item.amount;
      }
    });
    if (total !== line.amount) {
      const { currency } = await storeOf(tx);
      throw invalid({
        items: `These add up to ${moneyText(total, currency)}, not the line's ${moneyText(line.amount, currency)}`,
      });
    }

    // Then made, each through the app that owns it, on the line's day.
    const matched: { ledgerLineId: string; made: Made; madeId: string | null }[] = [];
    for (const item of items) {
      if (item.kind === 'ledger') matched.push({ ledgerLineId: item.lineId, made: 'ledger', madeId: null });
      else if (item.kind === 'document') {
        const { side } = KIND_INFO[found.find((row) => row.id === item.documentId)!.kind];
        const payment = await this.documentsService.payIn(tx, by, side, item.documentId, {
          date: line.date,
          amount: item.amount,
          accountId: bank.accountId,
        });
        for (const id of await linesOn(tx, payment.entry.id, bank.accountId)) {
          matched.push({ ledgerLineId: id, made: 'payment', madeId: payment.id });
        }
      } else if (item.kind === 'advance') {
        const advance = await this.advancesService.recordIn(tx, by, item.side, {
          partyId: item.partyId,
          date: line.date,
          amount: item.amount,
          accountId: bank.accountId,
        });
        for (const id of await linesOn(tx, advance.entry.id, bank.accountId)) {
          matched.push({ ledgerLineId: id, made: 'advance', madeId: advance.id });
        }
      }
    }
    const posted = items.filter((item): item is Extract<MatchItem, { kind: 'account' }> => item.kind === 'account');
    if (posted.length > 0) {
      const role = (await accountsById(tx, [bank.accountId])).get(bank.accountId)?.role;
      const entry = await postEntry(tx, {
        journal: role === 'cash' ? 'cash' : 'bank',
        date: line.date,
        memo: posted.find((item) => item.memo)?.memo || line.description || 'Bank statement line',
        source: { label: SOURCE, path: linePath(line) },
        lines: posted.flatMap((item) => {
          const size = Math.abs(item.amount);
          const into = item.amount > 0;
          const description = item.memo || line.description.slice(0, 200);
          return [
            { accountId: bank.accountId, debit: into ? size : 0, credit: into ? 0 : size, description },
            { accountId: item.accountId, debit: into ? 0 : size, credit: into ? size : 0, description },
          ];
        }),
      });
      for (const id of await linesOn(tx, entry.id, bank.accountId)) {
        matched.push({ ledgerLineId: id, made: 'entry', madeId: entry.id });
      }
    }
    await tx.insert(bankMatches).values(matched.map((each) => ({ ...each, storeId: by.storeId, lineId })));
    // The books now hold exactly the line's money on the bank's account.
    const [sum] = await tx
      .select({ total: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` })
      .from(bankMatches)
      .innerJoin(journalLines, eq(journalLines.id, bankMatches.ledgerLineId))
      .where(eq(bankMatches.lineId, lineId));
    if (Number(sum!.total) !== line.amount) {
      throw conflict('MATCH_UNBALANCED', 'What this was matched to does not add up to the line.');
    }
    await tx.update(bankLines).set({ matchedAt: new Date() }).where(eq(bankLines.id, lineId));
    await audit(tx, by, {
      storeId: by.storeId,
      action: 'line.matched',
      subject: subjectOf(line),
      details: { amount: line.amount, items: items.length },
    });
  }

  // Views -----------------------------------------------------------------------------------------------------------

  private async views(tx: StoreTx, lines: (typeof bankLines.$inferSelect)[]): Promise<LineView[]> {
    if (lines.length === 0) return [];
    const open = lines.filter((line) => !line.matchedAt);
    const matches = await matchesOf(
      tx,
      lines.filter((line) => line.matchedAt).map((line) => line.id),
    );
    let suggestions = new Map<string, ReturnType<typeof suggest>>();
    if (open.length > 0) suggestions = await this.suggestionsFor(tx, open);
    return lines.map((line) => ({
      id: line.id,
      bankAccountId: line.bankAccountId,
      date: line.date,
      description: line.description,
      reference: line.reference,
      amount: line.amount,
      balance: line.balance,
      matched: !!line.matchedAt,
      suggestions: (suggestions.get(line.id) ?? []).map((each) => ({
        ...each,
        ...(each.kind === 'rule'
          ? {
              rule: {
                id: each.rule.id,
                contains: each.rule.contains,
                account: each.rule.account,
                memo: each.rule.memo,
              },
            }
          : {}),
      })),
      matches: matches.get(line.id) ?? [],
    }));
  }

  private async suggestionsFor(tx: StoreTx, lines: (typeof bankLines.$inferSelect)[]) {
    const bankAccountId = lines[0]!.bankAccountId;
    const [bank] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, bankAccountId));
    const dates = lines.map((line) => line.date).sort();
    const ledger = await unmatchedLedger(tx, bank!.accountId, {
      from: shift(dates[0]!, -14),
      to: shift(dates.at(-1)!, 14),
    });
    const open = await openDocuments(tx);
    const rules = (await ruleViews(tx)).filter(
      (rule) => !rule.bankAccount || rule.bankAccount.id === bankAccountId,
    ) as RuleCandidate[];
    return new Map(lines.map((line) => [line.id, suggest(line, ledger, open, rules)]));
  }
}

// Helpers -------------------------------------------------------------------------------------------------------------

/** Paying invoices or bills from a bank line takes the right to record their payments too. */
function mayInvoice(by: Staff, side: Side) {
  const permission = side === 'sales' ? 'invoicing.sales' : 'invoicing.purchases';
  if (!can(by.permissions, permission)) {
    throw forbidden(
      side === 'sales'
        ? 'Recording customer payments takes the right to make invoices.'
        : 'Recording supplier payments takes the right to enter bills.',
    );
  }
}

const moneyText = (amount: number, currency: string) => {
  const digits = digitsOf(currency);
  return `${currency} ${(amount / 10 ** digits).toFixed(digits)}`;
};
const later = (a: string, b: string) => (a < b ? b : a);
const shift = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const subjectOf = (line: { date: string; description: string }) => `${line.date} ${line.description}`.slice(0, 120);
const linePath = (line: { bankAccountId: string; id: string }) =>
  `/bank-accounts/${line.bankAccountId}?tab=matched&line=${line.id}`;

/** The lines of an entry on an account: the bank's side of a payment. */
async function linesOn(tx: StoreTx, entryId: string, accountId: string) {
  const rows = await tx
    .select({ id: journalLines.id })
    .from(journalLines)
    .where(and(eq(journalLines.entryId, entryId), eq(journalLines.accountId, accountId)));
  return rows.map((row) => row.id);
}

async function entryReversed(tx: StoreTx, ledgerLineId: string) {
  const [row] = await tx
    .select({ reversedBy: journalEntries.reversedBy })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(eq(journalLines.id, ledgerLineId));
  return !!row?.reversedBy;
}

/** Posted lines on the bank's account no statement line is matched to, newest first. */
async function unmatchedLedger(
  tx: StoreTx,
  accountId: string,
  filter: { search?: string | undefined; amount?: number | undefined; from?: string; to?: string },
): Promise<LedgerCandidate[]> {
  const like = filter.search ? contains(filter.search) : undefined;
  const rows = await tx
    .select({
      id: journalLines.id,
      entryId: journalEntries.id,
      number: journalEntries.number,
      date: journalEntries.date,
      memo: journalEntries.memo,
      amount: sql<string>`${journalLines.debit} - ${journalLines.credit}`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .leftJoin(bankMatches, eq(bankMatches.ledgerLineId, journalLines.id))
    .where(
      and(
        eq(journalLines.accountId, accountId),
        eq(journalEntries.status, 'posted'),
        isNull(bankMatches.id),
        // A reversed entry and its reversal cancel out: neither is money that moved.
        isNull(journalEntries.reversedBy),
        isNull(journalEntries.reverses),
        filter.amount !== undefined
          ? sql`${journalLines.debit} - ${journalLines.credit} = ${filter.amount}`
          : undefined,
        filter.from ? sql`${journalEntries.date} >= ${filter.from}::date` : undefined,
        filter.to ? sql`${journalEntries.date} <= ${filter.to}::date` : undefined,
        like ? or(ilike(journalEntries.memo, like), ilike(journalEntries.number, like)) : undefined,
      ),
    )
    .orderBy(desc(journalEntries.date), desc(journalLines.id))
    .limit(filter.from ? 1000 : 100);
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

/** Posted invoices, bills and credits with something still owed on them, oldest first. */
async function openDocuments(tx: StoreTx): Promise<DocumentCandidate[]> {
  const rows = await tx
    .select({
      id: documents.id,
      kind: documents.kind,
      number: documents.number,
      reference: documents.reference,
      date: documents.date,
      open: sql<string>`${documents.total} - ${documents.settled}`,
      customerId: customers.id,
      customer: customers.name,
      supplierId: suppliers.id,
      supplier: suppliers.name,
    })
    .from(documents)
    .leftJoin(customers, eq(customers.id, documents.customerId))
    .leftJoin(suppliers, eq(suppliers.id, documents.supplierId))
    .where(and(eq(documents.status, 'posted'), gt(sql`${documents.total} - ${documents.settled}`, 0)))
    .orderBy(asc(documents.dueDate))
    .limit(MOST_DOCUMENTS);
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    number: row.number ?? '',
    reference: row.reference,
    date: row.date,
    open: Number(row.open),
    party: { id: (row.customerId ?? row.supplierId)!, name: (row.customer ?? row.supplier) || '' },
  }));
}

async function matchesOf(tx: StoreTx, lineIds: string[]) {
  const result = new Map<string, LineView['matches']>();
  if (lineIds.length === 0) return result;
  const rows = await tx
    .select({
      id: bankMatches.id,
      lineId: bankMatches.lineId,
      made: bankMatches.made,
      ledgerId: journalLines.id,
      entryId: journalEntries.id,
      number: journalEntries.number,
      date: journalEntries.date,
      memo: journalEntries.memo,
      amount: sql<string>`${journalLines.debit} - ${journalLines.credit}`,
      source: journalEntries.source,
      sourcePath: journalEntries.sourcePath,
      reversedBy: journalEntries.reversedBy,
    })
    .from(bankMatches)
    .innerJoin(journalLines, eq(journalLines.id, bankMatches.ledgerLineId))
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(inArray(bankMatches.lineId, lineIds))
    .orderBy(asc(bankMatches.createdAt), asc(journalLines.position));
  for (const row of rows) {
    const list = result.get(row.lineId) ?? [];
    list.push({
      id: row.id,
      made: row.made,
      line: {
        id: row.ledgerId,
        entryId: row.entryId,
        number: row.number,
        date: row.date,
        memo: row.memo,
        amount: Number(row.amount),
      },
      source: row.source && row.sourcePath ? { label: row.source, path: row.sourcePath } : null,
      reversed: !!row.reversedBy,
    });
    result.set(row.lineId, list);
  }
  return result;
}

async function ruleViews(tx: StoreTx, id?: string) {
  const rows = await tx
    .select({
      rule: bankRules,
      account: { id: accounts.id, code: accounts.code, name: accounts.name },
      bankName: bankAccounts.name,
    })
    .from(bankRules)
    .innerJoin(accounts, eq(accounts.id, bankRules.accountId))
    .leftJoin(bankAccounts, eq(bankAccounts.id, bankRules.bankAccountId))
    .where(id ? eq(bankRules.id, id) : undefined)
    .orderBy(asc(bankRules.createdAt));
  return rows.map(({ rule, account, bankName }) => ({
    id: rule.id,
    contains: rule.contains,
    direction: rule.direction,
    account,
    memo: rule.memo,
    bankAccount: rule.bankAccountId ? { id: rule.bankAccountId, name: bankName ?? '' } : null,
  }));
}

async function checkRule(tx: StoreTx, rule: { accountId: string; bankAccountId: string | null }) {
  const account = (await accountsById(tx, [rule.accountId])).get(rule.accountId);
  if (!account) throw invalid({ accountId: 'Choose an account' });
  if (account.archived) throw invalid({ accountId: 'This account is archived' });
  if (account.type === 'receivable' || account.type === 'payable') {
    throw invalid({ accountId: 'Money customers or suppliers owe goes through their invoices, bills or advances' });
  }
  if (rule.bankAccountId) await openAccount(tx, rule.bankAccountId, true);
}
