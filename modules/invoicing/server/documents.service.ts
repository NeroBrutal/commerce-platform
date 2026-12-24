import {
  audit,
  conflict,
  contains,
  Database,
  invalid,
  listQuery,
  MediaLibrary,
  notFound,
  page,
  storeLogo,
  stores,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { documentPdf } from './document-pdf.js';
import { aliasedTable, and, asc, desc, eq, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  accountFor,
  accounts,
  accountsById,
  bookDays,
  numbersOf,
  postEntry,
  reverseEntry,
} from '../../accounting/public.js';
import { customers } from '../../customers/public.js';
import {
  documentLines,
  KIND_INFO,
  MOST_LINE,
  MOST_PRICE,
  netOf,
  partsOf,
  PAYMENT_STATES,
  paymentLines,
  rateText,
  SIDE_INFO,
  stateOf,
  thousandthsOf,
} from './amounts.js';
import { registeredOn, registrationOf, type Registration } from './registration.js';
import {
  advances,
  advanceUses,
  creditUses,
  documentLines as lines,
  documentNumbers,
  documents,
  KINDS,
  payments,
  suppliers,
  TAX_KINDS,
  TAXED_KINDS,
  taxes,
  type Kind,
  type LineTaxPart,
  type Side,
} from './tables.js';
import { placeName, SCHEMES } from '../common/places.js';

/** More lines than this is an import, not an invoice. */
export const MOST_LINES = 200;

const day = z.iso
  .date({ error: 'Choose a date' })
  .refine((value) => value >= '1900-01-01' && value <= '2999-12-31', 'Choose a date between 1900 and 2999');
const amount = z
  .int()
  .min(1, 'Enter an amount')
  .max(MOST_PRICE * 1000);

const lineInput = z.object({
  description: z.string().trim().min(1, 'Describe this line').max(300),
  /** Up to three decimals, such as 1.5 hours. */
  quantity: z
    .union([z.string(), z.number()])
    .refine((value) => thousandthsOf(value) !== null, 'Enter a quantity, such as 1 or 2.5')
    .transform((value) => String(value).trim()),
  unitPrice: z.int({ error: 'Enter a price' }).min(0).max(MOST_PRICE),
  accountId: z.uuid({ error: 'Choose an account' }),
  taxId: z.uuid().nullable().default(null),
  /** India: the HSN code of the goods or SAC code of the service, 4 to 8 digits. */
  code: z
    .string()
    .trim()
    .regex(/^(\d{4,8})?$/, 'Enter the HSN or SAC code: 4 to 8 digits')
    .transform((value) => value || null)
    .nullable()
    .default(null),
});

/** What every document has. No defaults here, so a change leaves alone what it does not send. */
const fields = {
  date: day,
  /** The day it is to be paid by; the date itself when left out. */
  dueDate: day,
  reference: z.string().trim().max(60),
  notes: z.string().trim().max(2000),
  /** For a credit: the invoice or bill it is against. */
  creditsId: z.uuid().nullable(),
  lines: z.array(lineInput).min(1, 'Add at least one line').max(MOST_LINES, `At most ${MOST_LINES} lines`),
};
const common = {
  ...fields,
  dueDate: fields.dueDate.optional(),
  reference: fields.reference.default(''),
  notes: fields.notes.default(''),
  creditsId: fields.creditsId.default(null),
};

export const invoiceInput = z.object({
  kind: z.enum(['invoice', 'credit_note']).default('invoice'),
  customerId: z.uuid({ error: 'Choose a customer' }),
  ...common,
});
export const billInput = z.object({
  kind: z.enum(['bill', 'supplier_credit']).default('bill'),
  supplierId: z.uuid({ error: 'Choose a supplier' }),
  ...common,
});
export const invoiceChange = z.object({ customerId: z.uuid({ error: 'Choose a customer' }), ...fields }).partial();
export const billChange = z.object({ supplierId: z.uuid({ error: 'Choose a supplier' }), ...fields }).partial();
type Input = Omit<z.output<typeof invoiceInput>, 'kind' | 'customerId'> & { kind: Kind; partyId: string };
type Change = Partial<Omit<Input, 'kind'>>;

export const documentQuery = listQuery.extend({
  kind: z.enum(KINDS).optional(),
  /** `open`: posted and not yet settled, late or not. */
  state: z.enum([...PAYMENT_STATES, 'open']).optional(),
  /** Only this customer's or supplier's. */
  party: z.uuid().optional(),
});
export const dateInput = z.object({ date: day.optional() });
export const paymentInput = z.object({
  /** The day the money moved; today when left out. */
  date: day.optional(),
  amount,
  /** The bank or cash account it went through. */
  accountId: z.uuid({ error: 'Choose a bank or cash account' }),
});
export const creditUseInput = z
  .object({
    /** The credit note or supplier credit to take off. */
    creditId: z.uuid({ error: 'Choose a credit' }).optional(),
    /** Or the money paid in advance to take off. */
    advanceId: z.uuid({ error: 'Choose an advance' }).optional(),
    amount,
  })
  .refine((input) => !input.creditId !== !input.advanceId, {
    path: ['creditId'],
    message: 'Choose a credit or an advance',
  });

const name = z.record(z.string(), z.string());
const numbered = z.object({ id: z.string(), number: z.string().nullable() });
export const documentRow = z.object({
  id: z.string(),
  kind: z.enum(KINDS),
  number: z.string().nullable(),
  status: z.enum(['draft', 'posted', 'cancelled']),
  /** Where it stands: draft, unpaid, partly_paid, paid, overdue or cancelled. */
  state: z.enum(PAYMENT_STATES),
  party: z.object({ id: z.string(), name: z.string() }),
  date: z.string(),
  dueDate: z.string(),
  reference: z.string(),
  currency: z.string(),
  subtotal: z.number(),
  tax: z.number(),
  total: z.number(),
  settled: z.number(),
  /** What is still owed on it: nothing for a draft or a cancelled one. */
  open: z.number(),
});
const text = z.object({ en: z.string(), ar: z.string() });
export const documentView = documentRow.extend({
  party: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    city: z.string().nullable(),
    country: z.string().nullable(),
    taxNumber: z.string().nullable(),
    /** India: the state's GST code. */
    region: z.string().nullable(),
  }),
  notes: z.string(),
  /** India: where the supply is made, as its state's GST code and name; null outside India. */
  place: z.object({ code: z.string(), name: z.string() }).nullable(),
  /**
   * The store's tax registration on the document's date, for a tax invoice: its scheme, number and the name and
   * address on it. Null when the store was not registered then.
   */
  seller: z
    .object({
      scheme: z.enum(SCHEMES),
      taxNumber: z.string(),
      legalName: z.string(),
      address: z.string(),
      placeName: text,
    })
    .nullable(),
  lines: z.array(
    z.object({
      id: z.string(),
      description: z.string(),
      quantity: z.string(),
      unitPrice: z.number(),
      account: z.object({ id: z.string(), code: z.string(), name }),
      tax: z.object({ id: z.string(), name, rateText: z.string() }).nullable(),
      /** The rate's kind when the line was saved. */
      kind: z.enum(TAX_KINDS).nullable(),
      /** India: the HSN or SAC code. */
      code: z.string().nullable(),
      net: z.number(),
      /** The tax charged on it; reverse charge is not charged, so it is nothing there. */
      taxAmount: z.number(),
    }),
  ),
  /**
   * The tax by part and rate, as printed below the lines: "VAT 5%". Reverse charge is the tax the store accounts for
   * itself, not in the total.
   */
  taxes: z.array(
    z.object({
      name: z.string(),
      rate: z.number(),
      rateText: z.string(),
      amount: z.number(),
      reverseCharge: z.boolean(),
    }),
  ),
  credits: numbered.nullable(),
  entry: numbered.nullable(),
  cancelEntry: numbered.nullable(),
  payments: z.array(
    z.object({
      id: z.string(),
      date: z.string(),
      amount: z.number(),
      account: z.object({ id: z.string(), code: z.string(), name }),
      entry: numbered,
      cancelEntry: numbered.nullable(),
      cancelled: z.boolean(),
    }),
  ),
  /** Credits taken off it, or for a credit, the documents it was taken off. */
  creditUses: z.array(
    z.object({
      id: z.string(),
      amount: z.number(),
      createdAt: z.date(),
      /** For money paid in advance, its kind is `advance` and its number its entry's. */
      other: z.object({ id: z.string(), number: z.string().nullable(), kind: z.enum([...KINDS, 'advance']) }),
    }),
  ),
  createdAt: z.date(),
  postedAt: z.date().nullable(),
  cancelledAt: z.date().nullable(),
  /** Today on the store's clock, for the dates a person picks next. */
  today: z.string(),
});

type DocumentRow = typeof documents.$inferSelect;
type LineInput = z.output<typeof lineInput>;

/** The label and address another app shows for a document: "Invoice INV/2026/0001", `/invoices/<id>`. */
const sourceOf = (document: Pick<DocumentRow, 'id' | 'kind' | 'number'>, what?: { en: string; ar: string }) => {
  const info = KIND_INFO[document.kind];
  const label = what ?? info.label;
  return {
    label: { en: `${label.en} ${document.number}`, ar: `${label.ar} ${document.number}` },
    path: `${SIDE_INFO[info.side].path}/${document.id}`,
  };
};

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Optional() @Inject(MediaLibrary) private readonly library?: MediaLibrary,
  ) {}

  list(storeId: string, side: Side, query: z.output<typeof documentQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      if (query.kind && KIND_INFO[query.kind].side !== side) return { items: [], nextCursor: null };
      const { today } = await bookDays(tx);
      const like = query.search ? contains(query.search) : undefined;
      const after = query.after
        ? await tx.select({ date: documents.date }).from(documents).where(eq(documents.id, query.after))
        : [];
      const party = side === 'sales' ? customers.name : suppliers.name;
      const rows = await this.rows(tx, side)
        .where(
          and(
            inArray(documents.kind, SIDE_INFO[side].kinds),
            query.kind ? eq(documents.kind, query.kind) : undefined,
            query.party ? eq(side === 'sales' ? documents.customerId : documents.supplierId, query.party) : undefined,
            query.state ? whereState(query.state, today) : undefined,
            like ? or(ilike(documents.number, like), ilike(documents.reference, like), ilike(party, like)) : undefined,
            after[0]
              ? sql`(${documents.date}, ${documents.id}) < (${after[0].date}::date, ${query.after}::uuid)`
              : undefined,
          ),
        )
        .orderBy(desc(documents.date), desc(documents.id))
        .limit(query.limit + 1);
      return page(
        rows.map((row) => rowOf(row, today)),
        query.limit,
      );
    });
  }

  read(storeId: string, side: Side, id: string) {
    return this.db.inStore(storeId, (tx) => this.find(tx, side, id));
  }

  draft(by: Staff, side: Side, input: Input) {
    return this.db.inStore(by.storeId, async (tx) => {
      if (KIND_INFO[input.kind].side !== side) throw invalid({ kind: 'This kind of document is on the other side' });
      const [store] = await tx.select({ currency: stores.currency }).from(stores).where(eq(stores.id, tx.storeId));
      const context = await taxContext(tx, side, input.partyId, input.date);
      const checked = await this.check(tx, input.kind, input, context);
      const [made] = await tx
        .insert(documents)
        .values({
          storeId: by.storeId,
          kind: input.kind,
          ...partyColumns(side, input.partyId),
          date: input.date,
          dueDate: checked.dueDate,
          reference: input.reference,
          notes: input.notes,
          creditsId: input.creditsId,
          currency: store!.currency,
          place: context.place,
        })
        .returning({ id: documents.id });
      await this.writeLines(tx, made!.id, input.kind, input.lines, context.interState);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'document.drafted',
        subject: `Draft ${KIND_INFO[input.kind].label.en.toLowerCase()}`,
      });
      return this.find(tx, side, made!.id);
    });
  }

  change(by: Staff, side: Side, id: string, input: Change) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await this.draftFor(tx, side, id);
      const currentLines = input.lines
        ? undefined
        : await tx.select().from(lines).where(eq(lines.documentId, id)).orderBy(asc(lines.position));
      const next = {
        partyId: input.partyId ?? (current.customerId ?? current.supplierId)!,
        date: input.date ?? current.date,
        dueDate: input.dueDate ?? (input.date && current.dueDate === current.date ? input.date : current.dueDate),
        reference: input.reference ?? current.reference,
        notes: input.notes ?? current.notes,
        creditsId: input.creditsId === undefined ? current.creditsId : input.creditsId,
        lines:
          input.lines ??
          currentLines!.map((line) => ({
            description: line.description,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            accountId: line.accountId,
            taxId: line.taxId,
            code: line.code,
          })),
      };
      const context = await taxContext(tx, side, next.partyId, next.date);
      const checked = await this.check(tx, current.kind, next, context);
      await tx
        .update(documents)
        .set({
          ...partyColumns(side, next.partyId),
          date: next.date,
          dueDate: checked.dueDate,
          reference: next.reference,
          notes: next.notes,
          creditsId: next.creditsId,
          place: context.place,
        })
        .where(eq(documents.id, id));
      await tx.delete(lines).where(eq(lines.documentId, id));
      await this.writeLines(tx, id, current.kind, next.lines, context.interState);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'document.changed',
        subject: `Draft ${KIND_INFO[current.kind].label.en.toLowerCase()}`,
      });
      return this.find(tx, side, id);
    });
  }

  remove(by: Staff, side: Side, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await this.draftFor(tx, side, id);
      await tx.delete(documents).where(eq(documents.id, id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'document.deleted',
        subject: `Draft ${KIND_INFO[current.kind].label.en.toLowerCase()}`,
      });
    });
  }

  /**
   * Numbers the draft and posts its entry: what is owed on one side, the lines and their tax on the other. The tax is
   * worked out again first, from the rates as they are now. A credit against a document is taken off it at once, as
   * far as it goes.
   */
  post(by: Staff, side: Side, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await this.draftFor(tx, side, id);
      const saved = await tx.select().from(lines).where(eq(lines.documentId, id)).orderBy(asc(lines.position));
      const partyId = (current.customerId ?? current.supplierId)!;
      const context = await taxContext(tx, side, partyId, current.date);
      await this.check(
        tx,
        current.kind,
        { ...current, partyId, lines: saved.map((line) => ({ ...line, quantity: line.quantity })) },
        context,
        true,
      );
      await tx.delete(lines).where(eq(lines.documentId, id));
      await this.writeLines(
        tx,
        id,
        current.kind,
        saved.map((line) => ({ ...line, quantity: line.quantity })),
        context.interState,
      );
      await tx.update(documents).set({ place: context.place }).where(eq(documents.id, id));
      const [totals] = await tx.select().from(documents).where(eq(documents.id, id));
      if (totals!.total <= 0) throw invalid({ lines: 'The total must be more than nothing' });
      const posted = await tx.select().from(lines).where(eq(lines.documentId, id)).orderBy(asc(lines.position));
      const number = await nextNumber(tx, current.kind, current.date);
      const named = { ...current, number };
      const partyName = await this.partyName(tx, side, named);
      const entry = await postEntry(tx, {
        journal: SIDE_INFO[side].journal,
        date: current.date,
        memo: `${KIND_INFO[current.kind].label.en} ${number} · ${partyName}`,
        source: sourceOf(named),
        lines: documentLines(
          current.kind,
          await accountFor(tx, SIDE_INFO[side].role),
          totals!.total,
          posted.map((line) => ({
            accountId: line.accountId,
            description: line.description,
            net: line.net,
            taxes: line.taxParts.map((part) => ({
              accountId: part.accountId,
              amount: part.amount,
              dueAccountId: part.dueAccountId,
            })),
          })),
        ),
      });
      await tx
        .update(documents)
        .set({ status: 'posted', number, entryId: entry.id, postedAt: new Date() })
        .where(eq(documents.id, id));
      if (current.creditsId) {
        const [target] = await tx.select().from(documents).where(eq(documents.id, current.creditsId)).for('update');
        const amount = Math.min(totals!.total, target!.total - target!.settled);
        if (target!.status === 'posted' && amount > 0) {
          await tx.insert(creditUses).values({ storeId: by.storeId, creditId: id, documentId: target!.id, amount });
          await resettle(tx, [id, target!.id]);
        }
      }
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'document.posted',
        subject: number,
        details: { total: totals!.total, currency: current.currency, entry: entry.number },
      });
      return this.find(tx, side, id);
    });
  }

  /** Reverses its entry on `date` (today when left out). Only once nothing has been paid or credited against it. */
  cancel(by: Staff, side: Side, id: string, input: z.output<typeof dateInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await this.postedFor(tx, side, id);
      if (current.settled > 0) {
        throw conflict(
          'DOCUMENT_SETTLED',
          'Payments or credits are recorded against it. Cancel the payments and take off the credits first.',
        );
      }
      const date = input.date ?? (await bookDays(tx)).today;
      const reversal = await reverseEntry(tx, current.entryId!, {
        date,
        memo: `Cancels ${KIND_INFO[current.kind].label.en.toLowerCase()} ${current.number}`,
        source: sourceOf(current),
      });
      await tx
        .update(documents)
        .set({ status: 'cancelled', cancelEntryId: reversal.id, cancelledAt: new Date() })
        .where(eq(documents.id, id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'document.cancelled',
        subject: current.number!,
        details: { entry: reversal.number },
      });
      return this.find(tx, side, id);
    });
  }

  /** A draft credit against a posted invoice or bill, with the same lines, to change before posting. */
  creditFor(by: Staff, side: Side, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await this.postedFor(tx, side, id);
      if (KIND_INFO[current.kind].credit) throw conflict('DOCUMENT_IS_CREDIT', 'A credit cannot be credited.');
      const kind = SIDE_INFO[side].kinds[1];
      const { today } = await bookDays(tx);
      const date = today < current.date ? current.date : today;
      const context = await taxContext(tx, side, (current.customerId ?? current.supplierId)!, date);
      const [made] = await tx
        .insert(documents)
        .values({
          storeId: by.storeId,
          kind,
          customerId: current.customerId,
          supplierId: current.supplierId,
          date,
          dueDate: date,
          reference: current.number!,
          currency: current.currency,
          creditsId: current.id,
          place: context.place,
        })
        .returning({ id: documents.id });
      const copied = await tx.select().from(lines).where(eq(lines.documentId, id)).orderBy(asc(lines.position));
      await this.writeLines(
        tx,
        made!.id,
        kind,
        copied.map((line) => ({ ...line, quantity: line.quantity })),
        context.interState,
      );
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'document.drafted',
        subject: `Draft ${KIND_INFO[kind].label.en.toLowerCase()} for ${current.number}`,
      });
      return this.find(tx, side, made!.id);
    });
  }

  /** Money in or out against a posted document, up to what is still owed on it. Against a credit, it is a refund. */
  pay(by: Staff, side: Side, id: string, input: z.output<typeof paymentInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      await this.payIn(tx, by, side, id, input);
      return this.find(tx, side, id);
    });
  }

  /**
   * Records a payment inside a transaction another app holds, such as a bank statement line being matched. Returns the
   * payment and its entry, whose line on `input.accountId` is the money that moved.
   */
  async payIn(tx: StoreTx, by: Staff, side: Side, id: string, input: z.output<typeof paymentInput>) {
    const current = await this.postedFor(tx, side, id);
    const open = current.total - current.settled;
    if (open <= 0) throw conflict('DOCUMENT_PAID', `Nothing is owed on ${current.number} any more.`);
    if (input.amount > open) throw invalid({ amount: `This is more than is owed on ${current.number}` });
    const date = input.date ?? (await bookDays(tx)).today;
    if (date < current.date) throw invalid({ date: `Choose the day of ${current.number} or a day after it` });
    const account = await moneyAccount(tx, input.accountId);
    const refund = KIND_INFO[current.kind].credit;
    const entry = await postEntry(tx, {
      journal: account.role === 'cash' ? 'cash' : 'bank',
      date,
      memo: `${refund ? 'Refund for' : 'Payment for'} ${current.number}`,
      source: sourceOf(current, refund ? { en: 'Refund for', ar: 'استرداد عن' } : { en: 'Payment for', ar: 'دفعة عن' }),
      lines: paymentLines(current.kind, await accountFor(tx, SIDE_INFO[side].role), account.id, input.amount),
    });
    const [made] = await tx
      .insert(payments)
      .values({
        storeId: by.storeId,
        documentId: id,
        date,
        amount: input.amount,
        accountId: account.id,
        entryId: entry.id,
      })
      .returning({ id: payments.id });
    await resettle(tx, [id]);
    await audit(tx, by, {
      storeId: by.storeId,
      action: refund ? 'refund.recorded' : 'payment.recorded',
      subject: current.number!,
      details: { amount: input.amount, currency: current.currency, entry: entry.number },
    });
    return { id: made!.id, entry };
  }

  /** Undoes a payment recorded by mistake: its entry is reversed on `date`, and the document is owed again. */
  cancelPayment(by: Staff, side: Side, id: string, paymentId: string, input: z.output<typeof dateInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      await this.cancelPaymentIn(tx, by, side, id, paymentId, input);
      return this.find(tx, side, id);
    });
  }

  /** Cancels a payment inside a transaction another app holds. */
  async cancelPaymentIn(
    tx: StoreTx,
    by: Staff,
    side: Side,
    id: string,
    paymentId: string,
    input: z.output<typeof dateInput>,
  ) {
    const current = await this.postedFor(tx, side, id);
    const [payment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.documentId, id)))
      .for('update');
    if (!payment) throw notFound('payment');
    if (payment.cancelledAt) throw conflict('PAYMENT_CANCELLED', 'This payment has been cancelled already.');
    const date = input.date ?? (await bookDays(tx)).today;
    const reversal = await reverseEntry(tx, payment.entryId, {
      date,
      memo: `Cancels the payment for ${current.number}`,
      source: sourceOf(current, { en: 'Cancelled payment for', ar: 'دفعة ملغاة عن' }),
    });
    await tx
      .update(payments)
      .set({ cancelEntryId: reversal.id, cancelledAt: new Date() })
      .where(eq(payments.id, paymentId));
    await resettle(tx, [id]);
    await audit(tx, by, {
      storeId: by.storeId,
      action: 'payment.cancelled',
      subject: current.number!,
      details: { amount: payment.amount, currency: current.currency, entry: reversal.number },
    });
  }

  /** The document a payment was made against, for cancelling it from somewhere else. */
  async paymentOf(tx: StoreTx, paymentId: string) {
    const [found] = await tx
      .select({ documentId: payments.documentId, kind: documents.kind })
      .from(payments)
      .innerJoin(documents, eq(documents.id, payments.documentId))
      .where(eq(payments.id, paymentId));
    if (!found) throw notFound('payment');
    return { documentId: found.documentId, side: KIND_INFO[found.kind].side };
  }

  /**
   * Takes a credit, or money paid in advance, of the same customer or supplier off an invoice or bill. Nothing moves in
   * the ledger: both already sit on what the customer or supplier owes.
   */
  useCredit(by: Staff, side: Side, id: string, input: z.output<typeof creditUseInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      await this.useCreditIn(tx, by, side, id, input);
      return this.find(tx, side, id);
    });
  }

  async useCreditIn(tx: StoreTx, by: Staff, side: Side, id: string, input: z.output<typeof creditUseInput>) {
    const current = await this.postedFor(tx, side, id);
    if (KIND_INFO[current.kind].credit) throw conflict('DOCUMENT_IS_CREDIT', 'Take a credit off an invoice or bill.');
    const party = side === 'sales' ? 'customer' : 'supplier';
    if (input.amount > current.total - current.settled) {
      throw invalid({ amount: 'This is more than is owed on it' });
    }
    if (input.advanceId) {
      const [advance] = await tx
        .select()
        .from(advances)
        .where(and(eq(advances.id, input.advanceId), eq(advances.side, side)))
        .for('update');
      if (!advance || advance.cancelledAt) throw invalid({ creditId: 'Choose money paid in advance' });
      if (advance.customerId !== current.customerId || advance.supplierId !== current.supplierId) {
        throw invalid({ creditId: `This advance is from another ${party}` });
      }
      if (input.amount > advance.amount - advance.used) {
        throw invalid({ amount: 'This is more than is left of the advance' });
      }
      await tx
        .insert(advanceUses)
        .values({ storeId: by.storeId, advanceId: advance.id, documentId: id, amount: input.amount });
      await resettle(tx, [id], [advance.id]);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'advance.used',
        subject: current.number!,
        details: { amount: input.amount, currency: current.currency },
      });
      return;
    }
    const [credit] = await tx
      .select()
      .from(documents)
      .where(and(eq(documents.id, input.creditId!), eq(documents.kind, SIDE_INFO[side].kinds[1])))
      .for('update');
    if (!credit || credit.status !== 'posted') throw invalid({ creditId: 'Choose a posted credit' });
    if (credit.customerId !== current.customerId || credit.supplierId !== current.supplierId) {
      throw invalid({ creditId: `This credit is for another ${party}` });
    }
    if (input.amount > credit.total - credit.settled) {
      throw invalid({ amount: 'This is more than is left of the credit' });
    }
    await tx
      .insert(creditUses)
      .values({ storeId: by.storeId, creditId: credit.id, documentId: id, amount: input.amount });
    await resettle(tx, [id, credit.id]);
    await audit(tx, by, {
      storeId: by.storeId,
      action: 'credit.used',
      subject: current.number!,
      details: { credit: credit.number, amount: input.amount, currency: current.currency },
    });
  }

  /** Puts a credit or an advance back: the invoice or bill is owed again, and it can be used elsewhere. */
  removeCreditUse(by: Staff, side: Side, id: string, useId: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await this.postedFor(tx, side, id);
      const [advanceUse] = await tx
        .select()
        .from(advanceUses)
        .where(and(eq(advanceUses.id, useId), eq(advanceUses.documentId, id)));
      if (advanceUse) {
        await tx.select({ id: advances.id }).from(advances).where(eq(advances.id, advanceUse.advanceId)).for('update');
        await tx.delete(advanceUses).where(eq(advanceUses.id, useId));
        await resettle(tx, [id], [advanceUse.advanceId]);
        await audit(tx, by, {
          storeId: by.storeId,
          action: 'advance.removed',
          subject: current.number!,
          details: { amount: advanceUse.amount, currency: current.currency },
        });
        return this.find(tx, side, id);
      }
      const [use] = await tx
        .select()
        .from(creditUses)
        .where(and(eq(creditUses.id, useId), or(eq(creditUses.documentId, id), eq(creditUses.creditId, id))));
      if (!use) throw notFound('credit use');
      await tx
        .select({ id: documents.id })
        .from(documents)
        .where(inArray(documents.id, [use.documentId, use.creditId]))
        .for('update');
      await tx.delete(creditUses).where(eq(creditUses.id, useId));
      await resettle(tx, [use.documentId, use.creditId]);
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'credit.removed',
        subject: current.number!,
        details: { amount: use.amount, currency: current.currency },
      });
      return this.find(tx, side, id);
    });
  }

  /** The document as a PDF in `language`, and a line in Activity: it carries a customer's or supplier's details. */
  pdf(by: Staff, side: Side, id: string, language: 'en' | 'ar') {
    return this.db.inStore(by.storeId, async (tx) => {
      const document = await this.find(tx, side, id);
      const [store] = await tx
        .select({ name: stores.name, country: stores.country, zone: stores.timeZone })
        .from(stores)
        .where(eq(stores.id, tx.storeId));
      const body = await documentPdf({
        document,
        language,
        store: { ...store!, logo: await storeLogo(this.library, tx) },
        madeAt: new Date(),
      });
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'document.downloaded',
        subject: document.number ?? `Draft ${KIND_INFO[document.kind].label.en.toLowerCase()}`,
      });
      const name = (document.number ?? `draft-${KIND_INFO[document.kind].prefix}`).replaceAll('/', '-');
      return { name, body };
    });
  }

  // Helpers ---------------------------------------------------------------------------------------------------------

  /**
   * The customer or supplier, the lines' accounts and taxes, the credited document and the due date are right. When it
   * is being posted while the store is registered for tax, every line carries a rate, and in India the customer's or
   * supplier's state is known and every rate has its parts for a supply to another state when it needs them.
   */
  private async check(
    tx: StoreTx,
    kind: Kind,
    input: Omit<Change, 'lines'> & {
      partyId: string;
      date: string;
      lines: Pick<LineInput, 'accountId' | 'taxId' | 'quantity' | 'unitPrice'>[];
    },
    context: TaxContext,
    posting = false,
  ) {
    const side = KIND_INFO[kind].side;
    const wrong: Record<string, string> = {};
    const partyField = side === 'sales' ? 'customerId' : 'supplierId';
    if (side === 'sales') {
      const [found] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, input.partyId));
      if (!found) wrong[partyField] = 'Choose a customer';
    } else {
      const [found] = await tx
        .select({ id: suppliers.id, archived: suppliers.archived })
        .from(suppliers)
        .where(eq(suppliers.id, input.partyId));
      if (!found) wrong[partyField] = 'Choose a supplier';
      else if (found.archived) wrong[partyField] = 'This supplier is archived';
    }
    const dueDate = input.dueDate ?? input.date;
    if (dueDate < input.date) wrong['dueDate'] = 'Choose the date or a day after it';
    if (input.creditsId) {
      const [target] = await tx.select().from(documents).where(eq(documents.id, input.creditsId));
      if (!KIND_INFO[kind].credit) wrong['creditsId'] = 'Only a credit is against another document';
      else if (!target || target.kind !== KIND_INFO[kind].of || target.status !== 'posted') {
        wrong['creditsId'] = `Choose a posted ${KIND_INFO[KIND_INFO[kind].of!].label.en.toLowerCase()}`;
      } else if ((target.customerId ?? target.supplierId) !== input.partyId) {
        wrong['creditsId'] = `It is for another ${side === 'sales' ? 'customer' : 'supplier'}`;
      }
    }
    const found = await accountsById(
      tx,
      input.lines.map((line) => line.accountId),
    );
    const taxIds = [...new Set(input.lines.map((line) => line.taxId).filter((id): id is string => !!id))];
    const rates = taxIds.length ? await tx.select().from(taxes).where(inArray(taxes.id, taxIds)) : [];
    input.lines.forEach((line, i) => {
      const account = found.get(line.accountId);
      if (!account) wrong[`lines.${i}.accountId`] = 'Choose an account';
      else if (account.archived) wrong[`lines.${i}.accountId`] = 'This account is archived';
      else if (['receivable', 'payable', 'bank_cash'].includes(account.type)) {
        wrong[`lines.${i}.accountId`] = 'Choose an income, expense, cost or asset account';
      }
      const thousandths = thousandthsOf(line.quantity);
      if (thousandths === null) wrong[`lines.${i}.quantity`] = 'Enter a quantity, such as 1 or 2.5';
      else if (netOf(thousandths, line.unitPrice) > MOST_LINE) {
        wrong[`lines.${i}.unitPrice`] = 'This line comes to more than one line can hold';
      }
      if (line.taxId) {
        const rate = rates.find((each) => each.id === line.taxId);
        if (!rate) wrong[`lines.${i}.taxId`] = 'Choose a tax rate';
        else if (rate.archived) wrong[`lines.${i}.taxId`] = 'This tax rate is archived';
        else if (rate.applies !== 'both' && rate.applies !== side) {
          wrong[`lines.${i}.taxId`] = `This rate is for ${rate.applies} only`;
        } else if (context.interState && TAXED_KINDS.includes(rate.kind) && !rate.interState?.length) {
          wrong[`lines.${i}.taxId`] = 'This rate has no parts for a supply to another state (IGST)';
        }
      } else if (posting && context.registered) {
        wrong[`lines.${i}.taxId`] = `Choose a tax rate: the store is registered for ${
          context.registration!.scheme === 'in_gst' ? 'GST' : 'VAT'
        }`;
      }
    });
    if (posting && context.registration?.scheme === 'in_gst' && context.domestic && !context.place) {
      wrong[partyField] =
        `Add the ${side === 'sales' ? 'customer' : 'supplier'}'s state: it decides between CGST and SGST, or IGST`;
    }
    if (Object.keys(wrong).length > 0) throw invalid(wrong);
    return { dueDate };
  }

  /** Writes the lines with their amounts and tax worked out, and the document's totals. */
  /**
   * Writes the lines with their amounts and tax worked out, and the document's totals. Across a state border (India),
   * a rate's parts for that are used. Reverse charge is worked out but not charged: the store owes it and recovers it.
   */
  private async writeLines(
    tx: StoreTx,
    documentId: string,
    kind: Kind,
    input: (Pick<LineInput, 'description' | 'quantity' | 'unitPrice' | 'accountId' | 'taxId'> & {
      code?: string | null;
    })[],
    interState: boolean,
  ) {
    const side = KIND_INFO[kind].side;
    const taxIds = [...new Set(input.map((line) => line.taxId).filter((id): id is string => !!id))];
    const rates = new Map(
      (taxIds.length ? await tx.select().from(taxes).where(inArray(taxes.id, taxIds)) : []).map((rate) => [
        rate.id,
        rate,
      ]),
    );
    const rows = input.map((line, position) => {
      const net = netOf(thousandthsOf(line.quantity)!, line.unitPrice);
      const rate = line.taxId ? rates.get(line.taxId) : undefined;
      const parts = rate ? (interState && rate.interState?.length ? rate.interState : rate.parts) : [];
      const amounts = partsOf(net, parts);
      const reverse = rate?.kind === 'reverse_charge';
      const taxParts: LineTaxPart[] = parts.map((part, i) => ({
        name: part.name,
        rate: part.rate,
        accountId: (side === 'sales' && !reverse ? part.salesAccountId : part.purchasesAccountId)!,
        amount: amounts[i]!,
        ...(reverse ? { dueAccountId: part.salesAccountId! } : {}),
      }));
      return {
        storeId: tx.storeId,
        documentId,
        position,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        accountId: line.accountId,
        taxId: line.taxId ?? null,
        kind: rate?.kind ?? null,
        code: line.code ?? null,
        net,
        tax: reverse ? 0 : amounts.reduce((sum, each) => sum + each, 0),
        taxParts,
      };
    });
    if (rows.length > 0) await tx.insert(lines).values(rows);
    const subtotal = rows.reduce((sum, row) => sum + row.net, 0);
    const tax = rows.reduce((sum, row) => sum + row.tax, 0);
    await tx
      .update(documents)
      .set({ subtotal, tax, total: subtotal + tax })
      .where(eq(documents.id, documentId));
  }

  private async draftFor(tx: StoreTx, side: Side, id: string) {
    const current = await this.lockOn(tx, side, id);
    if (current.status !== 'draft') {
      throw conflict('DOCUMENT_POSTED', 'A posted document cannot be changed. Cancel it or make a credit instead.');
    }
    return current;
  }

  private async postedFor(tx: StoreTx, side: Side, id: string) {
    const current = await this.lockOn(tx, side, id);
    if (current.status === 'draft') throw conflict('DOCUMENT_DRAFT', 'Post the document first.');
    if (current.status === 'cancelled') throw conflict('DOCUMENT_CANCELLED', 'This document has been cancelled.');
    return current;
  }

  private async lockOn(tx: StoreTx, side: Side, id: string) {
    const [current] = await tx
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), inArray(documents.kind, SIDE_INFO[side].kinds)))
      .for('update');
    if (!current) throw notFound('document');
    return current;
  }

  private async partyName(tx: StoreTx, side: Side, document: Pick<DocumentRow, 'customerId' | 'supplierId'>) {
    if (side === 'sales') {
      const [found] = await tx
        .select({ name: customers.name })
        .from(customers)
        .where(eq(customers.id, document.customerId!));
      return found?.name ?? '';
    }
    const [found] = await tx
      .select({ name: suppliers.name })
      .from(suppliers)
      .where(eq(suppliers.id, document.supplierId!));
    return found?.name ?? '';
  }

  private rows(tx: StoreTx, side: Side) {
    const query = tx
      .select({
        id: documents.id,
        kind: documents.kind,
        number: documents.number,
        status: documents.status,
        partyId: side === 'sales' ? customers.id : suppliers.id,
        partyName: side === 'sales' ? customers.name : suppliers.name,
        date: documents.date,
        dueDate: documents.dueDate,
        reference: documents.reference,
        currency: documents.currency,
        subtotal: documents.subtotal,
        tax: documents.tax,
        total: documents.total,
        settled: documents.settled,
      })
      .from(documents);
    return (
      side === 'sales'
        ? query.innerJoin(customers, eq(customers.id, documents.customerId))
        : query.innerJoin(suppliers, eq(suppliers.id, documents.supplierId))
    ).$dynamic();
  }

  private async find(tx: StoreTx, side: Side, id: string) {
    const { today } = await bookDays(tx);
    const [row] = await this.rows(tx, side).where(
      and(eq(documents.id, id), inArray(documents.kind, SIDE_INFO[side].kinds)),
    );
    if (!row) throw notFound('document');
    const [document] = await tx.select().from(documents).where(eq(documents.id, id));
    const party =
      side === 'sales'
        ? (
            await tx
              .select({
                id: customers.id,
                name: customers.name,
                email: customers.email,
                phone: customers.phone,
                city: customers.city,
                country: customers.country,
                taxNumber: customers.taxNumber,
                region: customers.region,
              })
              .from(customers)
              .where(eq(customers.id, document!.customerId!))
          )[0]!
        : (
            await tx
              .select({
                id: suppliers.id,
                name: suppliers.name,
                email: suppliers.email,
                phone: suppliers.phone,
                city: suppliers.city,
                country: suppliers.country,
                taxNumber: suppliers.taxNumber,
                region: suppliers.region,
              })
              .from(suppliers)
              .where(eq(suppliers.id, document!.supplierId!))
          )[0]!;
    const shown = await tx
      .select({
        line: lines,
        account: { id: accounts.id, code: accounts.code, name: accounts.name },
        taxName: taxes.name,
      })
      .from(lines)
      .innerJoin(accounts, eq(accounts.id, lines.accountId))
      .leftJoin(taxes, eq(taxes.id, lines.taxId))
      .where(eq(lines.documentId, id))
      .orderBy(asc(lines.position));
    const taxTotals = new Map<string, { name: string; rate: number; amount: number; reverseCharge: boolean }>();
    for (const { line } of shown) {
      for (const part of line.taxParts) {
        const reverseCharge = !!part.dueAccountId;
        const key = `${part.name}|${part.rate}|${reverseCharge}`;
        const sum = taxTotals.get(key) ?? { name: part.name, rate: part.rate, amount: 0, reverseCharge };
        sum.amount += part.amount;
        taxTotals.set(key, sum);
      }
    }
    const registration = await registrationOf(tx);
    const entryIds = [document!.entryId, document!.cancelEntryId];
    const paid = await tx
      .select({ payment: payments, account: { id: accounts.id, code: accounts.code, name: accounts.name } })
      .from(payments)
      .innerJoin(accounts, eq(accounts.id, payments.accountId))
      .where(eq(payments.documentId, id))
      .orderBy(asc(payments.date), asc(payments.createdAt));
    for (const { payment } of paid) entryIds.push(payment.entryId, payment.cancelEntryId);
    const numbers = await numbersOf(tx, entryIds);
    const other = aliasedTable(documents, 'other_documents');
    const credit = KIND_INFO[document!.kind].credit;
    const uses = await tx
      .select({
        id: creditUses.id,
        amount: creditUses.amount,
        createdAt: creditUses.createdAt,
        otherId: other.id,
        otherNumber: other.number,
        otherKind: other.kind,
      })
      .from(creditUses)
      .innerJoin(other, eq(other.id, credit ? creditUses.documentId : creditUses.creditId))
      .where(eq(credit ? creditUses.creditId : creditUses.documentId, id))
      .orderBy(asc(creditUses.createdAt));
    const fromAdvances = credit
      ? []
      : await tx
          .select({
            id: advanceUses.id,
            amount: advanceUses.amount,
            createdAt: advanceUses.createdAt,
            otherId: advances.id,
            entryId: advances.entryId,
          })
          .from(advanceUses)
          .innerJoin(advances, eq(advances.id, advanceUses.advanceId))
          .where(eq(advanceUses.documentId, id))
          .orderBy(asc(advanceUses.createdAt));
    const advanceNumbers = await numbersOf(
      tx,
      fromAdvances.map((use) => use.entryId),
    );
    const [credits] = document!.creditsId
      ? await tx
          .select({ id: documents.id, number: documents.number })
          .from(documents)
          .where(eq(documents.id, document!.creditsId))
      : [];
    const numberOf = (entryId: string | null) =>
      entryId ? { id: entryId, number: numbers.get(entryId) ?? null } : null;
    return {
      ...rowOf(row, today),
      party,
      notes: document!.notes,
      place: document!.place ? { code: document!.place, name: placeName('in_gst', document!.place, 'en') } : null,
      seller: registeredOn(registration, document!.date)
        ? {
            scheme: registration!.scheme,
            taxNumber: registration!.taxNumber,
            legalName: registration!.legalName,
            address: registration!.address,
            placeName: {
              en: placeName(registration!.scheme, registration!.place, 'en'),
              ar: placeName(registration!.scheme, registration!.place, 'ar'),
            },
          }
        : null,
      lines: shown.map(({ line, account, taxName }) => ({
        id: line.id,
        description: line.description,
        quantity: trimQuantity(line.quantity),
        unitPrice: line.unitPrice,
        account,
        tax:
          line.taxId && taxName
            ? {
                id: line.taxId,
                name: taxName,
                rateText: rateText(line.taxParts.reduce((sum, part) => sum + part.rate, 0)),
              }
            : null,
        kind: line.kind,
        code: line.code,
        net: line.net,
        taxAmount: line.tax,
      })),
      taxes: [...taxTotals.values()].map((each) => ({ ...each, rateText: rateText(each.rate) })),
      credits: credits ?? null,
      entry: numberOf(document!.entryId),
      cancelEntry: numberOf(document!.cancelEntryId),
      payments: paid.map(({ payment, account }) => ({
        id: payment.id,
        date: payment.date,
        amount: payment.amount,
        account,
        entry: numberOf(payment.entryId)!,
        cancelEntry: numberOf(payment.cancelEntryId),
        cancelled: !!payment.cancelledAt,
      })),
      creditUses: [
        ...uses.map((use) => ({
          id: use.id,
          amount: use.amount,
          createdAt: use.createdAt,
          other: { id: use.otherId, number: use.otherNumber, kind: use.otherKind } as {
            id: string;
            number: string | null;
            kind: Kind | 'advance';
          },
        })),
        ...fromAdvances.map((use) => ({
          id: use.id,
          amount: use.amount,
          createdAt: use.createdAt,
          other: { id: use.otherId, number: advanceNumbers.get(use.entryId) ?? null, kind: 'advance' as const },
        })),
      ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      createdAt: document!.createdAt,
      postedAt: document!.postedAt,
      cancelledAt: document!.cancelledAt,
      today,
    };
  }
}

/** A quantity as it was typed, without trailing zeros: "2", "1.5". */
const trimQuantity = (quantity: string) => quantity.replace(/\.?0+$/, '') || '0';

const partyColumns = (side: Side, partyId: string) =>
  side === 'sales' ? { customerId: partyId, supplierId: null } : { customerId: null, supplierId: partyId };

function rowOf(
  row: {
    id: string;
    kind: Kind;
    number: string | null;
    status: 'draft' | 'posted' | 'cancelled';
    partyId: string;
    partyName: string;
    date: string;
    dueDate: string;
    reference: string;
    currency: string;
    subtotal: number;
    tax: number;
    total: number;
    settled: number;
  },
  today: string,
) {
  const { partyId, partyName, ...rest } = row;
  return {
    ...rest,
    party: { id: partyId, name: partyName },
    state: stateOf(row, today),
    open: row.status === 'posted' ? row.total - row.settled : 0,
  };
}

/** The documents in a state, as of `today`. */
function whereState(state: z.output<typeof documentQuery>['state'], today: string): SQL | undefined {
  const open = and(eq(documents.status, 'posted'), lt(documents.settled, documents.total));
  // A credit has no day to be paid by, so it is never late.
  const late = and(lt(documents.dueDate, today), inArray(documents.kind, ['invoice', 'bill']));
  const onTime = or(
    sql`${documents.dueDate} >= ${today}::date`,
    inArray(documents.kind, ['credit_note', 'supplier_credit']),
  );
  switch (state) {
    case 'draft':
    case 'cancelled':
      return eq(documents.status, state);
    case 'paid':
      return and(eq(documents.status, 'posted'), sql`${documents.settled} >= ${documents.total}`);
    case 'open':
      return open;
    case 'overdue':
      return and(open, late);
    case 'unpaid':
      return and(open, eq(documents.settled, 0), onTime);
    case 'partly_paid':
      return and(open, sql`${documents.settled} > 0`, onTime);
    default:
      return undefined;
  }
}

/** The next number of a kind in the year of its date, with no gaps: INV/2026/0001. */
async function nextNumber(tx: StoreTx, kind: Kind, date: string) {
  const year = Number(date.slice(0, 4));
  const [counter] = await tx
    .insert(documentNumbers)
    .values({ storeId: tx.storeId, kind, year, last: 1 })
    .onConflictDoUpdate({
      target: [documentNumbers.storeId, documentNumbers.kind, documentNumbers.year],
      set: { last: sql`${documentNumbers.last} + 1` },
    })
    .returning({ last: documentNumbers.last });
  return `${KIND_INFO[kind].prefix}/${year}/${String(counter!.last).padStart(4, '0')}`;
}

/** Works out again what payments, credits and advances have taken off each document, and how much of each advance is used. */
export async function resettle(tx: StoreTx, ids: string[], advanceIds: string[] = []) {
  for (const id of new Set(ids)) {
    await tx
      .update(documents)
      .set({
        // Named in full: the columns of a single-table update are written without their table.
        settled: sql`(
          coalesce((select sum(p.amount) from payments p where p.document_id = ${id}::uuid and p.cancelled_at is null), 0)
          + coalesce((select sum(u.amount) from credit_uses u where u.document_id = ${id}::uuid or u.credit_id = ${id}::uuid), 0)
          + coalesce((select sum(a.amount) from advance_uses a where a.document_id = ${id}::uuid), 0)
        )`,
      })
      .where(eq(documents.id, id));
  }
  for (const id of new Set(advanceIds)) {
    await tx
      .update(advances)
      .set({ used: sql`coalesce((select sum(a.amount) from advance_uses a where a.advance_id = ${id}::uuid), 0)` })
      .where(eq(advances.id, id));
  }
}

/** A bank or cash account that is open, for money to move through. */
export async function moneyAccount(tx: StoreTx, accountId: string) {
  const account = (await accountsById(tx, [accountId])).get(accountId);
  if (!account || account.type !== 'bank_cash') throw invalid({ accountId: 'Choose a bank or cash account' });
  if (account.archived) throw invalid({ accountId: 'This account is archived' });
  return account;
}

interface TaxContext {
  registration: Registration | null;
  /** Registered on the document's date. */
  registered: boolean;
  /** India: the customer or supplier is in India. */
  domestic: boolean;
  /** India: the state the supply is made in. */
  place: string | null;
  /** India: the supply crosses a state border, or comes from or goes abroad, so IGST applies. */
  interState: boolean;
}

/** What a document's tax depends on: the store's registration, and where its customer or supplier is. */
async function taxContext(tx: StoreTx, side: Side, partyId: string, date: string): Promise<TaxContext> {
  const registration = await registrationOf(tx);
  const india = registration?.scheme === 'in_gst';
  const [party] = !india
    ? []
    : side === 'sales'
      ? await tx
          .select({ country: customers.country, region: customers.region })
          .from(customers)
          .where(eq(customers.id, partyId))
      : await tx
          .select({ country: suppliers.country, region: suppliers.region })
          .from(suppliers)
          .where(eq(suppliers.id, partyId));
  // A supplier with no country is taken to be in the store's.
  const domestic = india && (!party?.country || party.country === 'IN');
  const place = domestic ? (party?.region ?? null) : null;
  return {
    registration,
    registered: registeredOn(registration, date),
    domestic,
    place,
    interState: india && (!domestic || (!!place && place !== registration!.place)),
  };
}
