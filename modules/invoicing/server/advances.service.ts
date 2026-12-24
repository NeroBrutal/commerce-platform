import {
  audit,
  conflict,
  contains,
  Database,
  invalid,
  listQuery,
  notFound,
  page,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { accountFor, accounts, bookDays, numbersOf, postEntry, reverseEntry } from '../../accounting/public.js';
import { customers } from '../../customers/public.js';
import { paymentLines, SIDE_INFO } from './amounts.js';
import { moneyAccount } from './documents.service.js';
import { advances, advanceUses, documents, suppliers, type Side } from './tables.js';

/**
 * Money paid before there is an invoice or bill to put it against: a customer paying in advance, or the store paying a
 * supplier in advance. It posts like a payment, taking it off what the customer or supplier owes, and is then used on
 * their invoices or bills like a credit (DocumentsService.useCredit). See docs/invoicing.md.
 */

const day = z.iso.date({ error: 'Choose a date' });

export const advanceInput = z.object({
  /** The customer (on the invoices side) or supplier (on the bills side). */
  partyId: z.uuid({ error: 'Choose who paid' }),
  /** The day the money moved; today when left out. */
  date: day.optional(),
  amount: z.int().min(1, 'Enter an amount').max(1e14),
  /** The bank or cash account it went through. */
  accountId: z.uuid({ error: 'Choose a bank or cash account' }),
});
export const advanceQuery = listQuery.extend({
  /** Only this customer's or supplier's. */
  party: z.uuid().optional(),
  /** `open`: some of it is left to use. */
  state: z.enum(['open', 'used', 'cancelled']).optional(),
});
export const advanceCancel = z.object({ date: day.optional() });

const numbered = z.object({ id: z.string(), number: z.string().nullable() });
export const advanceView = z.object({
  id: z.string(),
  side: z.enum(['sales', 'purchases']),
  party: z.object({ id: z.string(), name: z.string() }),
  date: z.string(),
  amount: z.number(),
  used: z.number(),
  /** What is left to use: nothing once cancelled. */
  left: z.number(),
  account: z.object({ id: z.string(), code: z.string(), name: z.record(z.string(), z.string()) }),
  entry: numbered,
  cancelEntry: numbered.nullable(),
  cancelled: z.boolean(),
  /** The invoices or bills it has been used on. */
  uses: z.array(
    z.object({
      id: z.string(),
      amount: z.number(),
      document: z.object({ id: z.string(), number: z.string().nullable() }),
    }),
  ),
});
export type AdvanceView = z.output<typeof advanceView>;

const WHO = {
  sales: { from: { en: 'Advance from', ar: 'دفعة مقدمة من' }, path: '/invoices?state=advances' },
  purchases: { from: { en: 'Advance to', ar: 'دفعة مقدمة إلى' }, path: '/bills?state=advances' },
} as const;

@Injectable()
export class AdvancesService {
  constructor(@Inject(Database) private readonly db: Database) {}

  list(storeId: string, side: Side, query: z.output<typeof advanceQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const after = query.after
        ? await tx.select({ date: advances.date }).from(advances).where(eq(advances.id, query.after))
        : [];
      const found = await tx
        .select({ id: advances.id })
        .from(advances)
        .where(
          and(
            eq(advances.side, side),
            query.party ? eq(side === 'sales' ? advances.customerId : advances.supplierId, query.party) : undefined,
            // By the customer's or supplier's name.
            query.search
              ? side === 'sales'
                ? inArray(
                    advances.customerId,
                    tx
                      .select({ id: customers.id })
                      .from(customers)
                      .where(ilike(customers.name, contains(query.search))),
                  )
                : inArray(
                    advances.supplierId,
                    tx
                      .select({ id: suppliers.id })
                      .from(suppliers)
                      .where(ilike(suppliers.name, contains(query.search))),
                  )
              : undefined,
            query.state === 'open'
              ? and(isNull(advances.cancelledAt), sql`${advances.used} < ${advances.amount}`)
              : query.state === 'used'
                ? and(isNull(advances.cancelledAt), sql`${advances.used} >= ${advances.amount}`)
                : query.state === 'cancelled'
                  ? isNotNull(advances.cancelledAt)
                  : undefined,
            after[0]
              ? sql`(${advances.date}, ${advances.id}) < (${after[0].date}::date, ${query.after}::uuid)`
              : undefined,
          ),
        )
        .orderBy(desc(advances.date), desc(advances.id))
        .limit(query.limit + 1);
      const views = await this.views(
        tx,
        found.map((row) => row.id),
      );
      return page(views, query.limit);
    });
  }

  record(by: Staff, side: Side, input: z.output<typeof advanceInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const made = await this.recordIn(tx, by, side, input);
      return (await this.views(tx, [made.id]))[0]!;
    });
  }

  /** Records an advance inside a transaction another app holds, such as a bank statement line being matched. */
  async recordIn(tx: StoreTx, by: Staff, side: Side, input: z.output<typeof advanceInput>) {
    const name = await partyName(tx, side, input.partyId, true);
    const account = await moneyAccount(tx, input.accountId);
    const date = input.date ?? (await bookDays(tx)).today;
    const label = WHO[side].from;
    const entry = await postEntry(tx, {
      journal: account.role === 'cash' ? 'cash' : 'bank',
      date,
      memo: `${label.en} ${name}`,
      source: { label: { en: `${label.en} ${name}`, ar: `${label.ar} ${name}` }, path: WHO[side].path },
      lines: paymentLines(
        side === 'sales' ? 'invoice' : 'bill',
        await accountFor(tx, SIDE_INFO[side].role),
        account.id,
        input.amount,
      ),
    });
    const [made] = await tx
      .insert(advances)
      .values({
        storeId: by.storeId,
        side,
        customerId: side === 'sales' ? input.partyId : null,
        supplierId: side === 'purchases' ? input.partyId : null,
        date,
        amount: input.amount,
        accountId: account.id,
        entryId: entry.id,
      })
      .returning({ id: advances.id });
    await audit(tx, by, {
      storeId: by.storeId,
      action: 'advance.recorded',
      subject: name,
      details: { amount: input.amount, entry: entry.number },
    });
    return { id: made!.id, entry };
  }

  /** One advance of the side. */
  one(storeId: string, side: Side, id: string) {
    return this.db.inStore(storeId, async (tx) => {
      const [found] = await tx
        .select({ id: advances.id })
        .from(advances)
        .where(and(eq(advances.id, id), eq(advances.side, side)));
      if (!found) throw notFound('advance');
      return (await this.views(tx, [id]))[0]!;
    });
  }

  cancel(by: Staff, side: Side, id: string, input: z.output<typeof advanceCancel>) {
    return this.db.inStore(by.storeId, async (tx) => {
      await this.cancelIn(tx, by, side, id, input);
      return (await this.views(tx, [id]))[0]!;
    });
  }

  /** Reverses an advance's entry. One already used on invoices or bills is put back from them first. */
  async cancelIn(tx: StoreTx, by: Staff, side: Side | undefined, id: string, input: z.output<typeof advanceCancel>) {
    const [advance] = await tx
      .select()
      .from(advances)
      .where(and(eq(advances.id, id), side ? eq(advances.side, side) : undefined))
      .for('update');
    if (!advance) throw notFound('advance');
    if (advance.cancelledAt) throw conflict('ADVANCE_CANCELLED', 'This advance has been cancelled already.');
    if (advance.used > 0) {
      throw conflict(
        'ADVANCE_USED',
        'This advance has been used on invoices or bills. Put it back from them first, then cancel it.',
      );
    }
    const name = await partyName(tx, advance.side, (advance.customerId ?? advance.supplierId)!);
    const label = WHO[advance.side].from;
    const reversal = await reverseEntry(tx, advance.entryId, {
      date: input.date ?? (await bookDays(tx)).today,
      memo: `Cancels the advance ${advance.side === 'sales' ? 'from' : 'to'} ${name}`,
      source: { label: { en: `${label.en} ${name}`, ar: `${label.ar} ${name}` }, path: WHO[advance.side].path },
    });
    await tx.update(advances).set({ cancelEntryId: reversal.id, cancelledAt: new Date() }).where(eq(advances.id, id));
    await audit(tx, by, {
      storeId: by.storeId,
      action: 'advance.cancelled',
      subject: name,
      details: { amount: advance.amount, entry: reversal.number },
    });
  }

  /** Advances by id, as shown. */
  async views(tx: StoreTx, ids: string[]): Promise<AdvanceView[]> {
    if (ids.length === 0) return [];
    const rows = await tx
      .select({
        advance: advances,
        customer: customers.name,
        supplier: suppliers.name,
        account: { id: accounts.id, code: accounts.code, name: accounts.name },
      })
      .from(advances)
      .leftJoin(customers, eq(customers.id, advances.customerId))
      .leftJoin(suppliers, eq(suppliers.id, advances.supplierId))
      .innerJoin(accounts, eq(accounts.id, advances.accountId))
      .where(inArray(advances.id, ids));
    const uses = await tx
      .select({
        id: advanceUses.id,
        advanceId: advanceUses.advanceId,
        amount: advanceUses.amount,
        documentId: documents.id,
        number: documents.number,
      })
      .from(advanceUses)
      .innerJoin(documents, eq(documents.id, advanceUses.documentId))
      .where(and(inArray(advanceUses.advanceId, ids), gt(advanceUses.amount, 0)))
      .orderBy(asc(advanceUses.createdAt));
    const numbers = await numbersOf(
      tx,
      rows.flatMap((row) => [row.advance.entryId, row.advance.cancelEntryId]),
    );
    const numberOf = (entryId: string | null) =>
      entryId ? { id: entryId, number: numbers.get(entryId) ?? null } : null;
    const byId = new Map(
      rows.map(({ advance, customer, supplier, account }) => [
        advance.id,
        {
          id: advance.id,
          side: advance.side,
          party: { id: (advance.customerId ?? advance.supplierId)!, name: (customer ?? supplier) || '' },
          date: advance.date,
          amount: advance.amount,
          used: advance.used,
          left: advance.cancelledAt ? 0 : advance.amount - advance.used,
          account,
          entry: numberOf(advance.entryId)!,
          cancelEntry: numberOf(advance.cancelEntryId),
          cancelled: !!advance.cancelledAt,
          uses: uses
            .filter((use) => use.advanceId === advance.id)
            .map((use) => ({ id: use.id, amount: use.amount, document: { id: use.documentId, number: use.number } })),
        },
      ]),
    );
    return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  }
}

/** The customer or supplier who paid or was paid, checked: an archived supplier takes no new advances. */
async function partyName(tx: StoreTx, side: Side, partyId: string, forNew = false) {
  if (side === 'sales') {
    const [found] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, partyId));
    if (!found) throw invalid({ partyId: 'Choose a customer' });
    return found.name;
  }
  const [found] = await tx
    .select({ name: suppliers.name, archived: suppliers.archived })
    .from(suppliers)
    .where(eq(suppliers.id, partyId));
  if (!found) throw invalid({ partyId: 'Choose a supplier' });
  if (forNew && found.archived) throw invalid({ partyId: 'This supplier is archived' });
  return found.name;
}
