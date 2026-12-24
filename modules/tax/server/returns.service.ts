import { randomUUID } from 'node:crypto';
import {
  audit,
  conflict,
  Database,
  invalid,
  notFound,
  stores,
  toWorkbook,
  type Sheet,
  type SheetColumn,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { aliasedTable, and, eq, gte, inArray, isNotNull, lte, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import {
  accounts,
  AccountsService,
  bookDays,
  journalEntries,
  lockTaxThrough,
  numbersOf,
  postEntry,
  reverseEntry,
  type EntryLine,
} from '../../accounting/public.js';
import { customers } from '../../customers/public.js';
import {
  documentLines,
  documents,
  KIND_INFO,
  placeName,
  registrationOf,
  suppliers,
  type Kind,
  type LineTaxPart,
  type Registration,
  type Scheme,
  type TaxKind,
} from '../../invoicing/public.js';
import { adjustable, boxNumber, buildReturn, headOf, type Adjustment, type Fact, type Section } from './boxes.js';
import { taxReturns } from './tables.js';

type Text = { en: string; ar: string };

/** What each scheme's return is called. */
export const RETURN_NAMES: Record<Scheme, Text> = {
  ae_vat: { en: 'VAT 201', ar: 'إقرار ضريبة القيمة المضافة 201' },
  sa_vat: { en: 'VAT return', ar: 'إقرار ضريبة القيمة المضافة' },
  in_gst: { en: 'GSTR-3B', ar: 'GSTR-3B' },
};

/** What the tax is called. */
export const TAX_NAMES: Record<Scheme, Text> = {
  ae_vat: { en: 'VAT', ar: 'ضريبة القيمة المضافة' },
  sa_vat: { en: 'VAT', ar: 'ضريبة القيمة المضافة' },
  in_gst: { en: 'GST', ar: 'ضريبة السلع والخدمات' },
};

const day = z.iso.date({ error: 'Choose a date' });
export const periodParam = day;

export const adjustmentInput = z.object({
  box: z.string().trim().min(1).max(20),
  column: z.string().trim().min(1).max(20),
  /** In the smallest unit; below nothing takes off. */
  amount: z
    .int({ error: 'Enter an amount' })
    .refine((value) => value !== 0, 'Enter an amount')
    .refine((value) => Math.abs(value) <= 1e13, 'This amount is too large'),
  note: z.string().trim().min(1, 'Say why: the note is kept with the return').max(300),
});

export const fileInput = z.object({
  /** The authority's reference for the filing, such as its acknowledgement number. */
  reference: z.string().trim().max(60).default(''),
  /** Where the adjustments' tax goes, when they change what is due: the other side of their line in the entry. */
  accountId: z.uuid().nullable().default(null),
});

const text = z.object({ en: z.string(), ar: z.string() });
const sectionView = z.object({
  id: z.string(),
  title: text,
  columns: z.array(z.object({ id: z.string(), label: text })),
  rows: z.array(
    z.object({
      box: z.string(),
      label: text,
      values: z.record(z.string(), z.number().nullable()),
      source: z.enum(['documents', 'authority', 'total', 'adjustments']),
      adjustable: z.array(z.string()),
      /** How many documents are behind it. */
      documents: z.number(),
      note: text.optional(),
    }),
  ),
});
const adjustmentView = z.object({
  id: z.string(),
  box: z.string(),
  column: z.string(),
  amount: z.number(),
  note: z.string(),
});
const STATES = ['filed', 'due', 'open'] as const;
export const periodView = z.object({
  startsOn: z.string(),
  endsOn: z.string(),
  /** `filed`; `due`: ended and not filed yet; `open`: still running. */
  state: z.enum(STATES),
  /** The last day to file, where the authority's rule is known (the UAE's: 28 days after the period). */
  dueOn: z.string().nullable(),
  /** What is due (above nothing) or to be refunded (below). */
  net: z.number(),
});
export const returnView = periodView.extend({
  scheme: z.enum(['ae_vat', 'sa_vat', 'in_gst']),
  name: text,
  taxName: text,
  currency: z.string(),
  seller: z.object({ taxNumber: z.string(), legalName: z.string(), placeName: text }),
  sections: z.array(sectionView),
  adjustments: z.array(adjustmentView),
  /** Lines in the period the return cannot place: no tax rate, or a tax part of no known kind. */
  unplaced: z.number(),
  /** How the adjustments change what is due. */
  adjustmentsNet: z.number(),
  filed: z
    .object({
      reference: z.string(),
      by: z.string(),
      at: z.date(),
      entry: z.object({ id: z.string(), number: z.string().nullable() }).nullable(),
    })
    .nullable(),
  /** Why it cannot be filed yet; empty when it can. */
  blockers: z.array(text),
  /** It is the latest filed return, so its filing can be undone. */
  canUndo: z.boolean(),
});
export const boxDocument = z.object({
  id: z.string(),
  kind: z.enum(['invoice', 'credit_note', 'bill', 'supplier_credit']),
  number: z.string().nullable(),
  date: z.string(),
  party: z.string(),
  /** It was cancelled in this period, so it counts the other way. */
  cancelled: z.boolean(),
  /** What this document puts into the box, by the box's columns. */
  values: z.record(z.string(), z.number().nullable()),
  path: z.string(),
});

interface Period {
  startsOn: string;
  endsOn: string;
}

/** The first day of the month `months` after `day`'s. */
const monthsAfter = (day: string, months: number) => {
  const count = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + months;
  return `${Math.floor(count / 12)}-${String((count % 12) + 1).padStart(2, '0')}-01`;
};
const dayAfter = (day: string, days: number) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

/** The periods from the registration's first day to the one today is in. */
export function periodsOf(registration: Pick<Registration, 'startsOn' | 'period'>, today: string): Period[] {
  const step = registration.period === 'monthly' ? 1 : 3;
  const periods: Period[] = [];
  for (let start = registration.startsOn; start <= today && periods.length < 600; start = monthsAfter(start, step)) {
    periods.push({ startsOn: start, endsOn: dayAfter(monthsAfter(start, step), -1) });
  }
  return periods;
}

/** The FTA wants the return, and the tax, by the 28th day after the period ends. */
export const dueOf = (scheme: Scheme, period: Period) => (scheme === 'ae_vat' ? dayAfter(period.endsOn, 28) : null);

/** A line of a posted document, read for the return. */
interface Line {
  documentId: string;
  kind: Kind;
  number: string | null;
  date: string;
  total: number;
  place: string | null;
  creditsId: string | null;
  partyId: string;
  cancelDate: string | null;
  lineKind: TaxKind | null;
  description: string;
  quantity: string;
  code: string | null;
  net: number;
  taxParts: LineTaxPart[];
}

interface Party {
  name: string;
  country: string | null;
  region: string | null;
  taxNumber: string | null;
}

/** The lines behind a range of days, each counted on its document's date and again, turned over, on its cancellation. */
export interface Counted extends Line {
  sign: 1 | -1;
  /** Counted for its cancellation. */
  cancelled: boolean;
  /** The day it counts on. */
  on: string;
  party: Party;
  /** The role of each tax part's account, in the order of the parts. */
  roles: (string | null)[];
}

@Injectable()
export class ReturnsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AccountsService) private readonly chart: AccountsService,
  ) {}

  /** Every period from the registration's first day, latest first, each with what is due. */
  periods(storeId: string) {
    return this.db.inStore(storeId, async (tx) => {
      const { registration, today } = await this.setUp(tx);
      const periods = periodsOf(registration, today);
      if (periods.length === 0) return [];
      const kept = await tx.select().from(taxReturns);
      const lines = await loadLines(tx, registration, periods[0]!.startsOn, periods.at(-1)!.endsOn);
      return periods
        .map((period) => {
          const saved = kept.find((each) => each.startsOn === period.startsOn);
          const net =
            saved?.status === 'filed'
              ? saved.net!
              : buildReturn(
                  registration,
                  factsOf(lines.filter((line) => line.on >= period.startsOn && line.on <= period.endsOn)),
                  saved?.adjustments ?? [],
                ).net;
          return {
            ...period,
            state: saved?.status === 'filed' ? 'filed' : period.endsOn < today ? 'due' : 'open',
            dueOn: dueOf(registration.scheme, period),
            net,
          } as z.output<typeof periodView>;
        })
        .reverse();
    });
  }

  read(storeId: string, startsOn: string) {
    return this.db.inStore(storeId, (tx) => this.view(tx, startsOn));
  }

  /** The documents behind one box of a period's return. */
  documents(storeId: string, startsOn: string, box: string) {
    return this.db.inStore(storeId, async (tx) => {
      const { registration, today } = await this.setUp(tx);
      const period = periodFor(registration, today, startsOn);
      const lines = await loadLines(tx, registration, period.startsOn, period.endsOn);
      const built = buildReturn(registration, factsOf(lines));
      const ids = built.sources.get(box) ?? new Set<string>();
      // Each document's share of the box: the return built from its lines alone.
      const byDocument = new Map<string, Counted[]>();
      for (const line of lines.filter((each) => ids.has(each.documentId))) {
        const key = `${line.documentId}|${line.cancelled}`;
        byDocument.set(key, [...(byDocument.get(key) ?? []), line]);
      }
      return [...byDocument.values()]
        .map((own): z.output<typeof boxDocument> => {
          const first = own[0]!;
          const row = buildReturn(registration, factsOf(own))
            .sections.flatMap((section) => section.rows)
            .find((each) => each.box === box);
          return {
            id: first.documentId,
            kind: first.kind,
            number: first.number,
            date: first.on,
            party: first.party.name,
            cancelled: first.cancelled,
            values: row?.values ?? {},
            path: `${KIND_INFO[first.kind].side === 'sales' ? '/invoices' : '/bills'}/${first.documentId}`,
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date) || (a.number ?? '').localeCompare(b.number ?? ''));
    });
  }

  adjust(by: Staff, startsOn: string, input: z.output<typeof adjustmentInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { registration, today } = await this.setUp(tx);
      const period = periodFor(registration, today, startsOn);
      if (!adjustable(registration.scheme, input.box, input.column)) {
        throw invalid({ box: 'This box of the return takes no adjustment here' });
      }
      const saved = await this.kept(tx, registration, period, true);
      if (saved.status === 'filed')
        throw conflict('RETURN_FILED', 'This return is filed. Undo the filing to change it.');
      if (saved.adjustments.length >= 100) throw invalid({ box: 'A return keeps at most 100 adjustments' });
      const adjustment: Adjustment = { id: randomUUID(), ...input };
      await tx
        .update(taxReturns)
        .set({ adjustments: [...saved.adjustments, adjustment] })
        .where(eq(taxReturns.id, saved.id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'tax.return.adjusted',
        subject: `${RETURN_NAMES[registration.scheme].en} ${period.startsOn}`,
        details: { box: input.box, column: input.column, amount: input.amount, note: input.note },
      });
      return this.view(tx, startsOn);
    });
  }

  removeAdjustment(by: Staff, startsOn: string, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { registration, today } = await this.setUp(tx);
      const period = periodFor(registration, today, startsOn);
      const saved = await this.kept(tx, registration, period, true);
      if (saved.status === 'filed')
        throw conflict('RETURN_FILED', 'This return is filed. Undo the filing to change it.');
      const gone = saved.adjustments.find((each) => each.id === id);
      if (!gone) throw notFound('adjustment');
      await tx
        .update(taxReturns)
        .set({ adjustments: saved.adjustments.filter((each) => each.id !== id) })
        .where(eq(taxReturns.id, saved.id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'tax.return.adjustment_removed',
        subject: `${RETURN_NAMES[registration.scheme].en} ${period.startsOn}`,
        details: { box: gone.box, amount: gone.amount },
      });
      return this.view(tx, startsOn);
    });
  }

  /**
   * Marks the return filed: keeps the boxes as they are now, posts the entry that moves the period's tax from the tax
   * accounts into what is due (the adjustments' share against `accountId`), and locks tax through the period's last
   * day, so nothing can change it any more. The payment is matched in Banking against what is due.
   */
  file(by: Staff, startsOn: string, input: z.output<typeof fileInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { registration, today } = await this.setUp(tx);
      const period = periodFor(registration, today, startsOn);
      const current = await this.view(tx, startsOn);
      if (current.state === 'filed') throw conflict('RETURN_FILED', 'This return is filed already.');
      if (current.blockers.length > 0) throw conflict('RETURN_NOT_READY', current.blockers[0]!.en);
      if (current.adjustmentsNet !== 0 && !input.accountId) {
        throw invalid({ accountId: 'Choose the account the adjustments go against' });
      }
      const lines = await loadLines(tx, registration, period.startsOn, period.endsOn);
      const entryLines = await this.settlement(tx, by, registration, lines, current.adjustmentsNet, input.accountId);
      const name = `${RETURN_NAMES[registration.scheme].en} ${period.startsOn} to ${period.endsOn}`;
      const entry =
        entryLines.length > 0
          ? await postEntry(tx, {
              journal: 'general',
              date: period.endsOn,
              memo: `${TAX_NAMES[registration.scheme].en} for ${period.startsOn} to ${period.endsOn}${
                input.reference ? ` · ${input.reference}` : ''
              }`,
              source: {
                label: {
                  en: name,
                  ar: `${RETURN_NAMES[registration.scheme].ar} ${period.startsOn} إلى ${period.endsOn}`,
                },
                path: `/tax-returns/${period.startsOn}`,
              },
              lines: entryLines,
            })
          : null;
      await lockTaxThrough(tx, period.endsOn);
      const saved = await this.kept(tx, registration, period, true);
      await tx
        .update(taxReturns)
        .set({
          status: 'filed',
          boxes: current.sections,
          net: current.net,
          reference: input.reference,
          filedBy: by.name,
          filedAt: new Date(),
          entryId: entry?.id ?? null,
        })
        .where(eq(taxReturns.id, saved.id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'tax.return.filed',
        subject: name,
        details: { net: current.net, currency: current.currency, reference: input.reference, entry: entry?.number },
      });
      return this.view(tx, startsOn);
    });
  }

  /** Undoes the latest filing: its entry is reversed and tax is unlocked back to the return before it. */
  undo(by: Staff, startsOn: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { registration, today } = await this.setUp(tx);
      const period = periodFor(registration, today, startsOn);
      const filed = await tx.select().from(taxReturns).where(eq(taxReturns.status, 'filed')).for('update');
      const saved = filed.find((each) => each.startsOn === period.startsOn);
      if (!saved) throw conflict('RETURN_NOT_FILED', 'This return is not filed.');
      if (filed.some((each) => each.startsOn > saved.startsOn)) {
        throw conflict('RETURN_NOT_LATEST', 'Undo the later filings first: only the latest one can be undone.');
      }
      const before = filed
        .filter((each) => each.startsOn < saved.startsOn)
        .sort((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
      await lockTaxThrough(tx, before?.endsOn ?? null);
      const name = `${RETURN_NAMES[registration.scheme].en} ${period.startsOn} to ${period.endsOn}`;
      const reversal = saved.entryId
        ? await reverseEntry(tx, saved.entryId, {
            date: period.endsOn,
            memo: `Undoes the filing of ${name}`,
            source: {
              label: {
                en: `Undone ${name}`,
                ar: `تراجع عن ${RETURN_NAMES[registration.scheme].ar} ${period.startsOn}`,
              },
              path: `/tax-returns/${period.startsOn}`,
            },
          })
        : null;
      await tx
        .update(taxReturns)
        .set({ status: 'open', boxes: null, net: null, filedBy: null, filedAt: null, entryId: null })
        .where(eq(taxReturns.id, saved.id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'tax.return.undone',
        subject: name,
        details: { reversal: reversal?.number },
      });
      return this.view(tx, startsOn);
    });
  }

  /** The return as a workbook: a sheet for each part of the form, the adjustments, the documents, and in India GSTR-1. */
  workbook(by: Staff, startsOn: string, language: 'en' | 'ar') {
    return this.db.inStore(by.storeId, async (tx) => {
      const { registration, today } = await this.setUp(tx);
      const period = periodFor(registration, today, startsOn);
      const current = await this.view(tx, startsOn);
      const lines = await loadLines(tx, registration, period.startsOn, period.endsOn);
      const digits = digitsOf(current.currency);
      const money = (label: string): SheetColumn => ({ label, kind: 'money', digits });
      const sheets: Sheet[] = current.sections.map((section) => ({
        name: section.title[language],
        rightToLeft: language === 'ar',
        columns: [
          { label: language === 'ar' ? 'الخانة' : 'Box', kind: 'text' },
          { label: language === 'ar' ? 'الوصف' : 'Description', kind: 'text' },
          ...section.columns.map((column) => money(column.label[language])),
        ],
        rows: section.rows.map((row) => [
          boxNumber(row.box),
          row.label[language],
          ...section.columns.map((column) => row.values[column.id] ?? null),
        ]),
      }));
      sheets.push({
        name: language === 'ar' ? 'التعديلات' : 'Adjustments',
        rightToLeft: language === 'ar',
        columns: [
          { label: language === 'ar' ? 'الخانة' : 'Box', kind: 'text' },
          { label: language === 'ar' ? 'العمود' : 'Column', kind: 'text' },
          money(language === 'ar' ? 'المبلغ' : 'Amount'),
          { label: language === 'ar' ? 'السبب' : 'Note', kind: 'text' },
        ],
        rows: current.adjustments.map((each) => {
          const section = current.sections.find((one) => one.rows.some((row) => row.box === each.box));
          const row = section?.rows.find((one) => one.box === each.box);
          const column = section?.columns.find((one) => one.id === each.column);
          return [
            boxNumber(each.box) || (row?.label[language] ?? each.box),
            column?.label[language] ?? each.column,
            each.amount,
            each.note,
          ];
        }),
      });
      sheets.push(documentsSheet(lines, language, money));
      if (registration.scheme === 'in_gst') sheets.push(...gstr1Sheets(registration, lines, money));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'tax.return.downloaded',
        subject: `${RETURN_NAMES[registration.scheme].en} ${period.startsOn}`,
      });
      return {
        name: `${RETURN_NAMES[registration.scheme].en.replace(/\s+/g, '-')}-${period.startsOn}`,
        body: toWorkbook(sheets),
      };
    });
  }

  // Helpers ---------------------------------------------------------------------------------------------------------

  private async setUp(tx: StoreTx) {
    const registration = await registrationOf(tx);
    if (!registration) {
      throw conflict('TAX_NOT_REGISTERED', 'Save the tax registration first, in Invoicing, Taxes.');
    }
    const { today } = await bookDays(tx);
    return { registration, today };
  }

  /** The period's saved return, made when `make` and there is none yet. Locked for the change. */
  private async kept(
    tx: StoreTx,
    registration: Registration,
    period: Period,
    make: true,
  ): Promise<typeof taxReturns.$inferSelect>;
  private async kept(
    tx: StoreTx,
    registration: Registration,
    period: Period,
    make?: false,
  ): Promise<typeof taxReturns.$inferSelect | undefined>;
  private async kept(tx: StoreTx, registration: Registration, period: Period, make = false) {
    if (make) {
      await tx
        .insert(taxReturns)
        .values({ storeId: tx.storeId, scheme: registration.scheme, ...period })
        .onConflictDoNothing();
    }
    const [found] = await tx
      .select()
      .from(taxReturns)
      .where(eq(taxReturns.startsOn, period.startsOn))
      .for(make ? 'update' : 'share');
    return found;
  }

  private async view(tx: StoreTx, startsOn: string): Promise<z.output<typeof returnView>> {
    const { registration, today } = await this.setUp(tx);
    const period = periodFor(registration, today, startsOn);
    const saved = await this.kept(tx, registration, period);
    const [store] = await tx.select({ currency: stores.currency }).from(stores).where(eq(stores.id, tx.storeId));
    const adjustments = saved?.adjustments ?? [];
    const filed = saved?.status === 'filed';
    let sections: Section[];
    let net: number;
    let unplaced = 0;
    let adjustmentsNet = 0;
    const counts = new Map<string, number>();
    if (filed) {
      sections = saved.boxes!;
      net = saved.net!;
    } else {
      const lines = await loadLines(tx, registration, period.startsOn, period.endsOn);
      const facts = factsOf(lines);
      const built = buildReturn(registration, facts, adjustments);
      sections = built.sections;
      net = built.net;
      unplaced = built.unplaced;
      adjustmentsNet = net - buildReturn(registration, facts).net;
      for (const [box, ids] of built.sources) counts.set(box, ids.size);
    }
    const blockers: Text[] = [];
    if (!filed) {
      if (period.endsOn >= today) {
        blockers.push({ en: 'The period has not ended yet.', ar: 'لم تنته الفترة بعد.' });
      }
      const earlier = periodsOf(registration, today).filter((each) => each.startsOn < period.startsOn);
      const filedStarts = new Set(
        (await tx.select({ startsOn: taxReturns.startsOn }).from(taxReturns).where(eq(taxReturns.status, 'filed'))).map(
          (row) => row.startsOn,
        ),
      );
      if (earlier.some((each) => !filedStarts.has(each.startsOn))) {
        blockers.push({ en: 'File the earlier returns first.', ar: 'قدّم الإقرارات السابقة أولاً.' });
      }
      if (unplaced > 0) {
        blockers.push({
          en: `${unplaced} ${unplaced === 1 ? 'line has' : 'lines have'} no tax rate, or a tax part the return cannot place.`,
          ar: `في ${unplaced} من الأسطر لا توجد نسبة ضريبة، أو جزء ضريبي لا يُعرف مكانه في الإقرار.`,
        });
      }
    }
    const later = filed
      ? await tx
          .select({ id: taxReturns.id })
          .from(taxReturns)
          .where(
            and(eq(taxReturns.status, 'filed'), ne(taxReturns.id, saved.id), gte(taxReturns.startsOn, period.startsOn)),
          )
      : [];
    const numbers = filed && saved.entryId ? await numbersOf(tx, [saved.entryId]) : new Map<string, string | null>();
    return {
      ...period,
      state: filed ? 'filed' : period.endsOn < today ? 'due' : 'open',
      dueOn: dueOf(registration.scheme, period),
      net,
      scheme: registration.scheme,
      name: RETURN_NAMES[registration.scheme],
      taxName: TAX_NAMES[registration.scheme],
      currency: store!.currency,
      seller: {
        taxNumber: registration.taxNumber,
        legalName: registration.legalName,
        placeName: {
          en: placeName(registration.scheme, registration.place, 'en'),
          ar: placeName(registration.scheme, registration.place, 'ar'),
        },
      },
      sections: sections.map((section) => ({
        ...section,
        rows: section.rows.map((row) => ({ ...row, documents: counts.get(row.box) ?? 0 })),
      })),
      adjustments,
      unplaced,
      adjustmentsNet,
      filed: filed
        ? {
            reference: saved.reference,
            by: saved.filedBy ?? '',
            at: saved.filedAt!,
            entry: saved.entryId ? { id: saved.entryId, number: numbers.get(saved.entryId) ?? null } : null,
          }
        : null,
      blockers,
      canUndo: filed && later.length === 0,
    };
  }

  /**
   * The settlement entry's lines: each tax account's movement in the period taken back out, the adjustments' share
   * against the chosen account, and the rest into what is due.
   */
  private async settlement(
    tx: StoreTx,
    by: Staff,
    registration: Registration,
    lines: Counted[],
    adjustmentsNet: number,
    adjustmentAccountId: string | null,
  ): Promise<EntryLine[]> {
    // The movement of each tax account, debit above nothing.
    const moved = new Map<string, number>();
    const move = (accountId: string, amount: number) => moved.set(accountId, (moved.get(accountId) ?? 0) + amount);
    for (const line of lines) {
      const sales = KIND_INFO[line.kind].side === 'sales';
      for (const part of line.taxParts) {
        // Tax on a sale is credited, on a bill debited; reverse charge is also credited where it is owed.
        move(part.accountId, line.sign * part.amount * (sales ? -1 : 1));
        if (part.dueAccountId) move(part.dueAccountId, -line.sign * part.amount);
      }
    }
    const result: EntryLine[] = [];
    const side = (accountId: string, amount: number, description = ''): EntryLine =>
      amount >= 0
        ? { accountId, debit: amount, credit: 0, description }
        : { accountId, debit: 0, credit: -amount, description };
    let owed = 0;
    for (const [accountId, amount] of moved) {
      if (amount === 0) continue;
      result.push(side(accountId, -amount));
      owed -= amount;
    }
    if (adjustmentsNet !== 0) {
      const [account] = await tx
        .select({ id: accounts.id, archived: accounts.archived })
        .from(accounts)
        .where(eq(accounts.id, adjustmentAccountId!));
      if (!account || account.archived) throw invalid({ accountId: 'Choose an account in use' });
      result.push(side(account.id, adjustmentsNet, 'Adjustments in the return'));
      owed += adjustmentsNet;
    }
    if (owed !== 0) result.push(side(await this.dueAccount(tx, by, registration.scheme), -owed));
    return result;
  }

  /** The account what is owed to the authority sits on, made the first time a return is filed. */
  private async dueAccount(tx: StoreTx, by: Staff, scheme: Scheme) {
    const [found] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.role, 'tax_due'));
    if (found) return found.id;
    const taken = new Set((await tx.select({ code: accounts.code }).from(accounts)).map((row) => row.code));
    let code = 2520;
    while (taken.has(String(code)) && code < 2600) code++;
    const gst = scheme === 'in_gst';
    const made = await this.chart.addAccountIn(
      tx,
      by,
      {
        code: String(code),
        name: gst
          ? { en: 'GST payable', ar: 'ضريبة السلع والخدمات المستحقة' }
          : { en: 'VAT payable', ar: 'ضريبة القيمة المضافة المستحقة' },
        type: 'tax',
      },
      'tax_due',
    );
    return made.id;
  }
}

/** Every line of posted documents counted in a range of days: on its date, and turned over on its cancellation. */
export async function loadLines(tx: StoreTx, registration: Registration, from: string, to: string): Promise<Counted[]> {
  const cancel = aliasedTable(journalEntries, 'cancel_entries');
  const rows = await tx
    .select({
      documentId: documents.id,
      kind: documents.kind,
      number: documents.number,
      date: documents.date,
      total: documents.total,
      place: documents.place,
      creditsId: documents.creditsId,
      customerId: documents.customerId,
      supplierId: documents.supplierId,
      cancelDate: cancel.date,
      lineKind: documentLines.kind,
      description: documentLines.description,
      quantity: documentLines.quantity,
      code: documentLines.code,
      net: documentLines.net,
      taxParts: documentLines.taxParts,
      position: documentLines.position,
    })
    .from(documents)
    .innerJoin(documentLines, eq(documentLines.documentId, documents.id))
    .leftJoin(cancel, eq(cancel.id, documents.cancelEntryId))
    .where(
      and(
        ne(documents.status, 'draft'),
        // Nothing from before the registration counts, not even its cancellation.
        gte(documents.date, registration.startsOn),
        or(
          and(gte(documents.date, from), lte(documents.date, to)),
          and(isNotNull(cancel.date), gte(cancel.date, from), lte(cancel.date, to)),
        ),
      ),
    )
    .orderBy(documents.date, documents.number, documentLines.position);
  const parties = await partiesOf(
    tx,
    rows.map((row) => row.customerId).filter((id): id is string => !!id),
    rows.map((row) => row.supplierId).filter((id): id is string => !!id),
  );
  const roles = new Map(
    (await tx.select({ id: accounts.id, role: accounts.role }).from(accounts)).map((row) => [row.id, row.role]),
  );
  const counted: Counted[] = [];
  for (const row of rows) {
    const { customerId, supplierId, position: _position, ...rest } = row;
    const partyId = (customerId ?? supplierId)!;
    const line: Line = { ...rest, partyId };
    const party = parties.get(partyId) ?? { name: '', country: null, region: null, taxNumber: null };
    const sign = KIND_INFO[row.kind].credit ? -1 : 1;
    const partRoles = row.taxParts.map((part) => roles.get(part.accountId) ?? null);
    const base = { ...line, party, roles: partRoles };
    if (row.date >= from && row.date <= to) counted.push({ ...base, sign, cancelled: false, on: row.date });
    if (row.cancelDate && row.cancelDate >= from && row.cancelDate <= to) {
      counted.push({ ...base, sign: sign === 1 ? -1 : 1, cancelled: true, on: row.cancelDate });
    }
  }
  return counted;
}

/** The period of the store's returns that starts on `startsOn`. */
export function periodFor(registration: Registration, today: string, startsOn: string): Period {
  const found = periodsOf(registration, today).find((each) => each.startsOn === startsOn);
  if (!found) throw notFound('tax period');
  return found;
}

async function partiesOf(tx: StoreTx, customerIds: string[], supplierIds: string[]) {
  const found = new Map<string, Party>();
  if (customerIds.length > 0) {
    for (const row of await tx
      .select({
        id: customers.id,
        name: customers.name,
        country: customers.country,
        region: customers.region,
        taxNumber: customers.taxNumber,
      })
      .from(customers)
      .where(inArray(customers.id, [...new Set(customerIds)]))) {
      found.set(row.id, row);
    }
  }
  if (supplierIds.length > 0) {
    for (const row of await tx
      .select({
        id: suppliers.id,
        name: suppliers.name,
        country: suppliers.country,
        region: suppliers.region,
        taxNumber: suppliers.taxNumber,
      })
      .from(suppliers)
      .where(inArray(suppliers.id, [...new Set(supplierIds)]))) {
      found.set(row.id, row);
    }
  }
  return found;
}

/** The lines as the return reads them. */
export function factsOf(lines: Counted[]): Fact[] {
  return lines.map((line) => ({
    documentId: line.documentId,
    side: KIND_INFO[line.kind].side,
    sign: line.sign,
    kind: line.lineKind,
    net: line.net,
    parts: line.taxParts.map((part, index) => ({
      name: part.name,
      role: line.roles[index] ?? null,
      amount: part.amount,
      due: !!part.dueAccountId,
    })),
    country: line.party.country,
    place: line.place,
    registered: !!line.party.taxNumber,
  }));
}

const digitsOf = (currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

const KIND_WORDS: Record<Kind, Text> = {
  invoice: { en: 'Invoice', ar: 'فاتورة' },
  credit_note: { en: 'Credit note', ar: 'إشعار دائن' },
  bill: { en: 'Bill', ar: 'فاتورة مورد' },
  supplier_credit: { en: 'Supplier credit', ar: 'إشعار دائن من مورد' },
};

function documentsSheet(lines: Counted[], language: 'en' | 'ar', money: (label: string) => SheetColumn): Sheet {
  const ar = language === 'ar';
  return {
    name: ar ? 'المستندات' : 'Documents',
    rightToLeft: ar,
    columns: [
      { label: ar ? 'التاريخ' : 'Date', kind: 'date' },
      { label: ar ? 'النوع' : 'Kind', kind: 'text' },
      { label: ar ? 'الرقم' : 'Number', kind: 'text' },
      { label: ar ? 'العميل أو المورد' : 'Customer or supplier', kind: 'text' },
      { label: ar ? 'الرقم الضريبي' : 'Tax number', kind: 'text' },
      { label: ar ? 'الوصف' : 'Description', kind: 'text' },
      { label: ar ? 'نوع الضريبة' : 'Tax kind', kind: 'text' },
      money(ar ? 'الصافي' : 'Net'),
      money(ar ? 'الضريبة' : 'Tax'),
    ],
    rows: lines.map((line) => [
      line.on,
      `${KIND_WORDS[line.kind][language]}${line.cancelled ? (ar ? ' (ملغاة)' : ' (cancelled)') : ''}`,
      line.number,
      line.party.name,
      line.party.taxNumber,
      line.description,
      line.lineKind,
      line.sign * line.net,
      line.sign * line.taxParts.reduce((sum, part) => sum + part.amount, 0),
    ]),
  };
}

/**
 * GSTR-1's tables from the period's documents, for the accountant to upload or key in: B2B (4A), B2C large (5), exports
 * (6A), B2C others (7), nil-rated, exempt and non-GST (8), credit notes to registered and unregistered persons (9B), the
 * HSN summary (12) and the documents issued (13). Inter-state B2C invoices above one lakh rupees are B2C large (CGST
 * Rules, rule 59(4), from 1 August 2024).
 */
function gstr1Sheets(registration: Registration, lines: Counted[], money: (label: string) => SheetColumn): Sheet[] {
  const LARGE = 100_000_00;
  const posted = lines.filter((line) => !line.cancelled);
  const head = (line: Counted, name: 'igst' | 'cgst' | 'sgst') =>
    line.taxParts
      .filter((part, index) => headOf({ role: line.roles[index] ?? null, name: part.name }) === name)
      .reduce((sum, part) => sum + part.amount, 0);
  const rateOf = (line: Counted) => line.taxParts.reduce((sum, part) => sum + part.rate, 0) / 100;
  const sales = posted.filter((line) => KIND_INFO[line.kind].side === 'sales');
  const invoices = sales.filter((line) => line.kind === 'invoice');
  const notes = sales.filter((line) => line.kind === 'credit_note');
  const interState = (line: Counted) => !!line.place && line.place !== registration.place;
  const abroad = (line: Counted) => !!line.party.country && line.party.country !== 'IN';
  const taxColumns = [
    money('Taxable value'),
    money('Integrated tax'),
    money('Central tax'),
    money('State/UT tax'),
    money('Cess'),
  ];
  const taxCells = (lines: Counted[]) => [
    lines.reduce((sum, line) => sum + line.net, 0),
    lines.reduce((sum, line) => sum + head(line, 'igst'), 0),
    lines.reduce((sum, line) => sum + head(line, 'cgst'), 0),
    lines.reduce((sum, line) => sum + head(line, 'sgst'), 0),
    0,
  ];
  /** Lines grouped by document and rate, as GSTR-1 lists invoices. */
  const byDocumentRate = (chosen: Counted[]) => {
    const groups = new Map<string, Counted[]>();
    for (const line of chosen) {
      const key = `${line.documentId}|${rateOf(line)}`;
      groups.set(key, [...(groups.get(key) ?? []), line]);
    }
    return [...groups.values()];
  };
  const taxed = (line: Counted) => line.lineKind === 'standard';
  const b2b = byDocumentRate(invoices.filter((line) => taxed(line) && line.party.taxNumber));
  const b2cl = byDocumentRate(
    invoices.filter((line) => taxed(line) && !line.party.taxNumber && interState(line) && line.total > LARGE),
  );
  const exports = byDocumentRate(invoices.filter((line) => line.lineKind === 'zero' && abroad(line)));
  const b2csLines = invoices.filter(
    (line) => taxed(line) && !line.party.taxNumber && !(interState(line) && line.total > LARGE) && !abroad(line),
  );
  const b2cs = new Map<string, Counted[]>();
  for (const line of b2csLines) {
    const key = `${line.place ?? registration.place}|${rateOf(line)}`;
    b2cs.set(key, [...(b2cs.get(key) ?? []), line]);
  }
  const state = (code: string | null) => (code ? `${code}-${placeName('in_gst', code, 'en')}` : '');
  const nil = (registered: boolean, inter: boolean) => {
    const chosen = sales.filter(
      (line) => !!line.party.taxNumber === registered && interState(line) === inter && !abroad(line),
    );
    const sum = (kind: TaxKind) =>
      chosen.filter((line) => line.lineKind === kind).reduce((total, line) => total + line.sign * line.net, 0);
    return [sum('zero'), sum('exempt'), sum('out_of_scope')];
  };
  const hsn = new Map<string, Counted[]>();
  for (const line of sales.filter((each) => each.lineKind && each.lineKind !== 'out_of_scope')) {
    const key = `${line.code ?? ''}|${rateOf(line)}`;
    hsn.set(key, [...(hsn.get(key) ?? []), line]);
  }
  const numbered = (kind: Kind) => {
    const all = [...new Set(lines.filter((line) => line.kind === kind).map((line) => line.number ?? ''))].sort();
    const cancelled = new Set(lines.filter((line) => line.kind === kind && line.cancelled).map((line) => line.number));
    return all.length === 0 ? null : [all[0]!, all.at(-1)!, all.length, cancelled.size, all.length - cancelled.size];
  };
  const docCells = (group: Counted[]) => {
    const first = group[0]!;
    return { first, value: first.total };
  };
  return [
    {
      name: 'GSTR-1 4A B2B',
      columns: [
        { label: 'GSTIN of recipient', kind: 'text' },
        { label: 'Recipient', kind: 'text' },
        { label: 'Invoice number', kind: 'text' },
        { label: 'Invoice date', kind: 'date' },
        money('Invoice value'),
        { label: 'Place of supply', kind: 'text' },
        { label: 'Reverse charge', kind: 'text' },
        { label: 'Rate', kind: 'number' },
        ...taxColumns,
      ],
      rows: b2b.map((group) => {
        const { first, value } = docCells(group);
        return [
          first.party.taxNumber,
          first.party.name,
          first.number,
          first.date,
          value,
          state(first.place),
          'N',
          rateOf(first),
          ...taxCells(group),
        ];
      }),
    },
    {
      name: 'GSTR-1 5 B2C large',
      columns: [
        { label: 'Place of supply', kind: 'text' },
        { label: 'Invoice number', kind: 'text' },
        { label: 'Invoice date', kind: 'date' },
        money('Invoice value'),
        { label: 'Rate', kind: 'number' },
        money('Taxable value'),
        money('Integrated tax'),
        money('Cess'),
      ],
      rows: b2cl.map((group) => {
        const { first, value } = docCells(group);
        const [taxable, igst] = taxCells(group);
        return [state(first.place), first.number, first.date, value, rateOf(first), taxable!, igst!, 0];
      }),
    },
    {
      name: 'GSTR-1 6A Exports',
      columns: [
        { label: 'Invoice number', kind: 'text' },
        { label: 'Invoice date', kind: 'date' },
        money('Invoice value'),
        { label: 'Country', kind: 'text' },
        { label: 'Shipping bill number', kind: 'text' },
        { label: 'Shipping bill date', kind: 'text' },
        { label: 'Rate', kind: 'number' },
        money('Taxable value'),
        money('Integrated tax'),
      ],
      rows: exports.map((group) => {
        const { first, value } = docCells(group);
        const [taxable, igst] = taxCells(group);
        return [first.number, first.date, value, first.party.country, '', '', rateOf(first), taxable!, igst!];
      }),
    },
    {
      name: 'GSTR-1 7 B2C others',
      columns: [{ label: 'Place of supply', kind: 'text' }, { label: 'Rate', kind: 'number' }, ...taxColumns],
      rows: [...b2cs.entries()].map(([key, group]) => [
        state(key.split('|')[0]!),
        Number(key.split('|')[1]),
        ...taxCells(group),
      ]),
    },
    {
      name: 'GSTR-1 8 Nil exempt non-GST',
      columns: [
        { label: 'Description', kind: 'text' },
        money('Nil rated supplies'),
        money('Exempted (other than nil rated/non-GST supply)'),
        money('Non-GST supplies'),
      ],
      rows: [
        ['8A Inter-State supplies to registered persons', ...nil(true, true)],
        ['8B Intra-State supplies to registered persons', ...nil(true, false)],
        ['8C Inter-State supplies to unregistered persons', ...nil(false, true)],
        ['8D Intra-State supplies to unregistered persons', ...nil(false, false)],
      ],
    },
    ...[true, false].map((registered): Sheet => ({
      name: registered ? 'GSTR-1 9B Credit notes reg' : 'GSTR-1 9B Credit notes unreg',
      columns: [
        ...(registered ? [{ label: 'GSTIN of recipient', kind: 'text' as const }] : []),
        { label: 'Note number', kind: 'text' },
        { label: 'Note date', kind: 'date' },
        { label: 'Original invoice', kind: 'text' },
        { label: 'Place of supply', kind: 'text' },
        money('Note value'),
        { label: 'Rate', kind: 'number' },
        ...taxColumns,
      ],
      rows: byDocumentRate(notes.filter((line) => !!line.party.taxNumber === registered)).map((group) => {
        const { first, value } = docCells(group);
        const original = lines.find((line) => line.documentId === first.creditsId)?.number ?? '';
        return [
          ...(registered ? [first.party.taxNumber] : []),
          first.number,
          first.date,
          original,
          state(first.place),
          value,
          rateOf(first),
          ...taxCells(group),
        ];
      }),
    })),
    {
      name: 'GSTR-1 12 HSN summary',
      columns: [
        { label: 'HSN', kind: 'text' },
        { label: 'Description', kind: 'text' },
        { label: 'UQC', kind: 'text' },
        { label: 'Total quantity', kind: 'number' },
        { label: 'Rate', kind: 'number' },
        ...taxColumns,
      ],
      rows: [...hsn.entries()].map(([key, group]) => {
        const signedTax = (name: 'igst' | 'cgst' | 'sgst') =>
          group.reduce((sum, line) => sum + line.sign * head(line, name), 0);
        return [
          key.split('|')[0] || '',
          group[0]!.description,
          '',
          group.reduce((sum, line) => sum + line.sign * Number(line.quantity), 0),
          Number(key.split('|')[1]),
          group.reduce((sum, line) => sum + line.sign * line.net, 0),
          signedTax('igst'),
          signedTax('cgst'),
          signedTax('sgst'),
          0,
        ];
      }),
    },
    {
      name: 'GSTR-1 13 Documents issued',
      columns: [
        { label: 'Nature of document', kind: 'text' },
        { label: 'From', kind: 'text' },
        { label: 'To', kind: 'text' },
        { label: 'Total number', kind: 'number' },
        { label: 'Cancelled', kind: 'number' },
        { label: 'Net issued', kind: 'number' },
      ],
      rows: (
        [
          ['Invoices for outward supply', numbered('invoice')],
          ['Credit note', numbered('credit_note')],
        ] as const
      )
        .filter(([, cells]) => cells)
        .map(([label, cells]) => [label, ...cells!]),
    },
  ];
}
