import {
  dateIn,
  defineFigure,
  defineReport,
  invalid,
  label,
  timeKeyOf,
  type ReportGroup,
  type ReportRecord,
  type ReportRow,
  type StoreTx,
  type Window,
} from '@commerce/core';
import { and, desc, eq, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { customers } from '../../customers/public.js';
import { documentLines, documents, KIND_INFO, registrationOf, suppliers, taxes } from '../../invoicing/public.js';
import { buildReturn } from './boxes.js';
import { factsOf, loadLines, periodsOf } from './returns.service.js';
import { taxReturns } from './tables.js';

const VIEW = 'tax.view';

/** The day a figure asked "now" stands on, on the store's clock. */
const todayOf = (window: Window) => label(dateIn(new Date(window.to.getTime() - 1), window.zone), 'day');

export const figures = [
  defineFigure({
    id: 'due-this-period',
    label: { en: 'Tax due this period', ar: 'الضريبة المستحقة لهذه الفترة' },
    about: {
      en: 'What the return for the tax period today is in comes to so far, with its adjustments: tax on sales less the tax the store can take back. Below nothing, it is to be refunded',
      ar: 'ما يبلغه إقرار الفترة الضريبية الحالية حتى الآن مع تعديلاته: ضريبة المبيعات مطروحاً منها الضريبة القابلة للاسترداد. وإن كان أقل من الصفر فهو مبلغ مسترد',
    },
    measure: 'money',
    goodWhen: 'either',
    kind: 'now',
    permission: VIEW,
    value: async (tx, window) => {
      const registration = await registrationOf(tx);
      if (!registration) return 0;
      const period = periodsOf(registration, todayOf(window)).at(-1);
      if (!period) return 0;
      const [saved] = await tx
        .select({ status: taxReturns.status, net: taxReturns.net, adjustments: taxReturns.adjustments })
        .from(taxReturns)
        .where(eq(taxReturns.startsOn, period.startsOn));
      if (saved?.status === 'filed') return saved.net ?? 0;
      const lines = await loadLines(tx, registration, period.startsOn, period.endsOn);
      return buildReturn(registration, factsOf(lines), saved?.adjustments ?? []).net;
    },
  }),
];

// Reports -----------------------------------------------------------------------------------------------------------

const daysOf = (window: Window) => ({
  from: label(dateIn(window.from, window.zone), 'day'),
  to: label(dateIn(window.to, window.zone), 'day'),
});

/** Lines of posted documents dated in the window; cancelled ones count for nothing. */
const inWindow = (window: Window): SQL => {
  const { from, to } = daysOf(window);
  return and(
    ne(documents.status, 'draft'),
    ne(documents.status, 'cancelled'),
    sql`${documents.date} >= ${from}::date`,
    lt(documents.date, to),
  )!;
};

const credit = sql`${documents.kind} in ('credit_note', 'supplier_credit')`;
const sales = sql`${documents.kind} in ('invoice', 'credit_note')`;
/** A sum over the lines of one side, a credit counting the other way. */
const sideSum = (side: SQL, column: AnyPgColumn) =>
  sql<string>`coalesce(sum(case when ${side} then (case when ${credit} then -${column} else ${column} end) else 0 end), 0)`;

const RATE: ReportGroup = { id: 'rate', label: { en: 'Tax rate', ar: 'نسبة الضريبة' } };
const NO_RATE = 'none';

function keyOf(group: ReportGroup, window: Window): SQL<string> {
  if (group.time) {
    return timeKeyOf(sql`(${documents.date}::timestamp at time zone ${window.zone})`, window.zone, group.time);
  }
  return sql<string>`coalesce(${documentLines.taxId}::text, ${NO_RATE})`;
}

async function sums(tx: StoreTx, window: Window, group?: ReportGroup) {
  const rows = await tx
    .select({
      key: group ? keyOf(group, window) : sql<string>`'all'`,
      sales: sideSum(sales, documentLines.net),
      salesTax: sideSum(sales, documentLines.tax),
      purchases: sideSum(sql`not ${sales}`, documentLines.net),
      purchasesTax: sideSum(sql`not ${sales}`, documentLines.tax),
    })
    .from(documentLines)
    .innerJoin(documents, eq(documents.id, documentLines.documentId))
    .where(inWindow(window))
    .groupBy(...(group ? [sql`1`] : []));
  return rows.map((row) => ({
    key: row.key,
    values: {
      sales: Number(row.sales),
      salesTax: Number(row.salesTax),
      purchases: Number(row.purchases),
      purchasesTax: Number(row.purchasesTax),
      net: Number(row.salesTax) - Number(row.purchasesTax),
    },
  }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function records(
  tx: StoreTx,
  window: Window,
  row: { group: ReportGroup; key: string } | undefined,
  page: { limit: number; after?: string | undefined },
): Promise<{ items: ReportRecord[]; next: string | null }> {
  let after: SQL | undefined;
  if (page.after) {
    const [date, id] = page.after.split('|');
    if (!date || !id || !UUID.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw invalid({ after: 'This is no page' });
    after = sql`(${documents.date}, ${documents.id}) < (${date}::date, ${id}::uuid)`;
  }
  const found = await tx
    .select({
      id: documents.id,
      kind: documents.kind,
      number: documents.number,
      date: documents.date,
      customerId: documents.customerId,
      supplierId: documents.supplierId,
      net: sql<string>`sum(${documentLines.net})`,
      tax: sql<string>`sum(${documentLines.tax})`,
    })
    .from(documentLines)
    .innerJoin(documents, eq(documents.id, documentLines.documentId))
    .where(and(inWindow(window), row ? sql`${keyOf(row.group, window)} = ${row.key}` : undefined, after))
    .groupBy(documents.id)
    .orderBy(desc(documents.date), desc(documents.id))
    .limit(page.limit + 1);
  const items = found.slice(0, page.limit);
  const customerIds = items.map((each) => each.customerId).filter((id): id is string => !!id);
  const supplierIds = items.map((each) => each.supplierId).filter((id): id is string => !!id);
  const names = new Map<string, string>();
  if (customerIds.length > 0) {
    for (const each of await tx
      .select({ id: customers.id, name: customers.name })
      .from(customers)
      .where(inArray(customers.id, customerIds))) {
      names.set(each.id, each.name);
    }
  }
  if (supplierIds.length > 0) {
    for (const each of await tx
      .select({ id: suppliers.id, name: suppliers.name })
      .from(suppliers)
      .where(inArray(suppliers.id, supplierIds))) {
      names.set(each.id, each.name);
    }
  }
  const last = items.at(-1);
  return {
    items: items.map((each) => {
      const info = KIND_INFO[each.kind];
      const sign = info.credit ? -1 : 1;
      return {
        id: each.id,
        link: `${info.side === 'sales' ? '/invoices' : '/bills'}/${each.id}`,
        values: {
          date: each.date,
          number: each.number,
          party: names.get((each.customerId ?? each.supplierId)!) ?? '',
          kind: info.label,
          net: sign * Number(each.net),
          tax: sign * Number(each.tax),
        },
      };
    }),
    next: found.length > page.limit && last ? `${last.date}|${last.id}` : null,
  };
}

export const reports = [
  defineReport({
    id: 'by-rate',
    label: { en: 'Tax by rate', ar: 'الضريبة حسب النسبة' },
    about: {
      en: 'Sales and purchases on posted documents dated in the period, less credits, with their tax, by tax rate or by date',
      ar: 'المبيعات والمشتريات في المستندات المرحّلة المؤرخة في الفترة، مطروحاً منها الإشعارات الدائنة، مع ضريبتها، حسب نسبة الضريبة أو التاريخ',
    },
    permission: VIEW,
    groups: [
      RATE,
      { id: 'month', label: { en: 'Month', ar: 'الشهر' }, time: 'month' },
      { id: 'week', label: { en: 'Week', ar: 'الأسبوع' }, time: 'week' },
      { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' },
    ],
    measures: [
      { id: 'sales', label: { en: 'Sales', ar: 'المبيعات' }, measure: 'money', goodWhen: 'up' },
      { id: 'salesTax', label: { en: 'Tax on sales', ar: 'ضريبة المبيعات' }, measure: 'money', goodWhen: 'either' },
      { id: 'purchases', label: { en: 'Purchases', ar: 'المشتريات' }, measure: 'money', goodWhen: 'either' },
      {
        id: 'purchasesTax',
        label: { en: 'Tax on purchases', ar: 'ضريبة المشتريات' },
        measure: 'money',
        goodWhen: 'either',
      },
      { id: 'net', label: { en: 'Net tax', ar: 'صافي الضريبة' }, measure: 'money', goodWhen: 'either' },
    ],
    rows: async (tx, window, group): Promise<ReportRow[]> => {
      const found = await sums(tx, window, group);
      if (group.time) return found;
      const ids = found.map((row) => row.key).filter((key) => key !== NO_RATE);
      const names = new Map(
        ids.length > 0
          ? (await tx.select({ id: taxes.id, name: taxes.name }).from(taxes).where(inArray(taxes.id, ids))).map(
              (row) => [row.id, row.name] as const,
            )
          : [],
      );
      return found.map((row) => ({
        key: row.key,
        name:
          row.key === NO_RATE
            ? { en: 'No tax rate', ar: 'بلا نسبة ضريبة' }
            : { en: names.get(row.key)?.['en'] ?? '', ar: names.get(row.key)?.['ar'] ?? '' },
        values: row.values,
      }));
    },
    total: async (tx, window) =>
      (await sums(tx, window))[0]?.values ?? { sales: 0, salesTax: 0, purchases: 0, purchasesTax: 0, net: 0 },
    records: {
      label: { en: 'Invoices and bills', ar: 'الفواتير' },
      columns: [
        { id: 'date', label: { en: 'Date', ar: 'التاريخ' }, kind: 'date' },
        { id: 'number', label: { en: 'Number', ar: 'الرقم' }, kind: 'text' },
        { id: 'party', label: { en: 'Customer or supplier', ar: 'العميل أو المورد' }, kind: 'text' },
        { id: 'kind', label: { en: 'Kind', ar: 'النوع' }, kind: 'text' },
        { id: 'net', label: { en: 'Before tax', ar: 'قبل الضريبة' }, kind: 'money' },
        { id: 'tax', label: { en: 'Tax', ar: 'الضريبة' }, kind: 'money' },
      ],
      list: records,
    },
  }),
];
