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
import { and, desc, eq, inArray, isNull, lt, ne, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { customers } from '../../customers/public.js';
import { KIND_INFO, SIDE_INFO } from './amounts.js';
import { advances, documents, suppliers, type Side } from './tables.js';

const VIEW = 'invoicing.view';

/** What is still owed on a document, a credit counting the other way. */
const signedOpen = sql<string>`coalesce(sum(case when ${documents.kind} in ('credit_note', 'supplier_credit')
  then ${documents.settled} - ${documents.total} else ${documents.total} - ${documents.settled} end), 0)`;

/** The day a figure asked "now" stands on, on the store's clock. */
const todayOf = (window: Window) => label(dateIn(new Date(window.to.getTime() - 1), window.zone), 'day');

async function owed(tx: StoreTx, side: Side, overdueOn?: string) {
  const [row] = await tx
    .select({ value: signedOpen })
    .from(documents)
    .where(
      and(
        eq(documents.status, 'posted'),
        overdueOn
          ? and(eq(documents.kind, SIDE_INFO[side].kinds[0]), lt(documents.dueDate, overdueOn))
          : inArray(documents.kind, SIDE_INFO[side].kinds),
      ),
    );
  if (overdueOn) return Number(row?.value ?? 0);
  // Money paid in advance and not used yet is taken off, like a credit.
  const [ahead] = await tx
    .select({ value: sql<string>`coalesce(sum(${advances.amount} - ${advances.used}), 0)` })
    .from(advances)
    .where(and(eq(advances.side, side), isNull(advances.cancelledAt)));
  return Number(row?.value ?? 0) - Number(ahead?.value ?? 0);
}

export const figures = [
  defineFigure({
    id: 'owed-to-you',
    label: { en: 'Owed to you', ar: 'المستحق لك' },
    about: {
      en: 'What customers still owe on posted invoices, less the credit notes and advances not yet used or refunded',
      ar: 'ما يدين به العملاء على الفواتير المرحّلة، مطروحاً منه الإشعارات الدائنة والدفعات المقدمة غير المستخدمة أو المستردة',
    },
    measure: 'money',
    goodWhen: 'either',
    kind: 'now',
    permission: VIEW,
    value: (tx) => owed(tx, 'sales'),
  }),
  defineFigure({
    id: 'you-owe',
    label: { en: 'You owe', ar: 'المستحق عليك' },
    about: {
      en: 'What the store still owes suppliers on posted bills, less their credits and advances not yet used or paid back',
      ar: 'ما يدين به المتجر للموردين على الفواتير المرحّلة، مطروحاً منه إشعاراتهم الدائنة والدفعات المقدمة غير المستخدمة أو المستردة',
    },
    measure: 'money',
    goodWhen: 'either',
    kind: 'now',
    permission: VIEW,
    value: (tx) => owed(tx, 'purchases'),
  }),
  defineFigure({
    id: 'overdue',
    label: { en: 'Overdue', ar: 'المتأخر' },
    about: {
      en: 'What customers still owe on posted invoices past their due date',
      ar: 'ما يدين به العملاء على الفواتير المرحّلة التي تجاوزت تاريخ استحقاقها',
    },
    measure: 'money',
    goodWhen: 'down',
    kind: 'now',
    permission: VIEW,
    value: (tx, window) => owed(tx, 'sales', todayOf(window)),
  }),
];

// Reports -----------------------------------------------------------------------------------------------------------

/** The calendar days a window covers on the store's clock: from its first day, up to (not with) `to`. */
const daysOf = (window: Window) => ({
  from: label(dateIn(window.from, window.zone), 'day'),
  to: label(dateIn(window.to, window.zone), 'day'),
});

/** Posted documents of a side dated in the window; cancelled ones count for nothing. */
const inWindow = (side: Side, window: Window): SQL => {
  const { from, to } = daysOf(window);
  return and(
    inArray(documents.kind, SIDE_INFO[side].kinds),
    ne(documents.status, 'draft'),
    ne(documents.status, 'cancelled'),
    sql`${documents.date} >= ${from}::date`,
    lt(documents.date, to),
  )!;
};

const partyColumn = (side: Side) => (side === 'sales' ? documents.customerId : documents.supplierId);
const dayStart = (window: Window) => sql`(${documents.date}::timestamp at time zone ${window.zone})`;

function keyOf(side: Side, group: ReportGroup, window: Window): SQL<string> {
  if (group.time) return timeKeyOf(dayStart(window), window.zone, group.time);
  return sql<string>`${partyColumn(side)}::text`;
}

/** A credit counts the other way. */
const signed = (column: SQL | AnyPgColumn) =>
  sql<string>`coalesce(sum(case when ${documents.kind} in ('credit_note', 'supplier_credit') then -${column} else ${column} end), 0)`;

async function sums(tx: StoreTx, side: Side, window: Window, group?: ReportGroup) {
  const rows = await tx
    .select({
      key: group ? keyOf(side, group, window) : sql<string>`'all'`,
      total: signed(documents.total),
      tax: signed(documents.tax),
      open: signed(sql`(${documents.total} - ${documents.settled})`),
      count: sql<number>`count(*) filter (where ${documents.kind} in ('invoice', 'bill'))::int`,
    })
    .from(documents)
    .where(inWindow(side, window))
    // By the first column: the key, written once, as its parameters would not match a second time.
    .groupBy(...(group ? [sql`1`] : []));
  return rows.map((row) => ({
    key: row.key,
    values: { total: Number(row.total), tax: Number(row.tax), open: Number(row.open), count: row.count },
  }));
}

async function partyNames(tx: StoreTx, side: Side, keys: string[]) {
  if (keys.length === 0) return new Map<string, string>();
  const table = side === 'sales' ? customers : suppliers;
  const rows = await tx.select({ id: table.id, name: table.name }).from(table).where(inArray(table.id, keys));
  return new Map(rows.map((row) => [row.id, row.name]));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RECORD_COLUMNS = [
  { id: 'date', label: { en: 'Date', ar: 'التاريخ' }, kind: 'date' as const },
  { id: 'number', label: { en: 'Number', ar: 'الرقم' }, kind: 'text' as const },
  { id: 'party', label: { en: 'Customer or supplier', ar: 'العميل أو المورد' }, kind: 'text' as const },
  { id: 'kind', label: { en: 'Kind', ar: 'النوع' }, kind: 'text' as const },
  { id: 'total', label: { en: 'Total', ar: 'الإجمالي' }, kind: 'money' as const },
  { id: 'open', label: { en: 'Still owed', ar: 'المتبقي' }, kind: 'money' as const },
];

function records(side: Side) {
  return async (
    tx: StoreTx,
    window: Window,
    row: { group: ReportGroup; key: string } | undefined,
    page: { limit: number; after?: string | undefined },
  ): Promise<{ items: ReportRecord[]; next: string | null }> => {
    let after: SQL | undefined;
    if (page.after) {
      const [date, id] = page.after.split('|');
      if (!date || !id || !UUID.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw invalid({ after: 'This is no page' });
      }
      after = sql`(${documents.date}, ${documents.id}) < (${date}::date, ${id}::uuid)`;
    }
    const table = side === 'sales' ? customers : suppliers;
    const found = await tx
      .select({
        id: documents.id,
        kind: documents.kind,
        number: documents.number,
        status: documents.status,
        date: documents.date,
        dueDate: documents.dueDate,
        total: documents.total,
        settled: documents.settled,
        party: table.name,
      })
      .from(documents)
      .innerJoin(table, eq(table.id, partyColumn(side)))
      .where(and(inWindow(side, window), row ? sql`${keyOf(side, row.group, window)} = ${row.key}` : undefined, after))
      .orderBy(desc(documents.date), desc(documents.id))
      .limit(page.limit + 1);
    const items = found.slice(0, page.limit);
    const last = items.at(-1);
    return {
      items: items.map((each) => {
        const credit = KIND_INFO[each.kind].credit;
        const sign = credit ? -1 : 1;
        return {
          id: each.id,
          link: `${SIDE_INFO[side].path}/${each.id}`,
          values: {
            date: each.date,
            number: each.number,
            party: each.party,
            kind: KIND_INFO[each.kind].label,
            total: sign * each.total,
            open: sign * (each.total - each.settled),
          },
        };
      }),
      next: found.length > page.limit && last ? `${last.date}|${last.id}` : null,
    };
  };
}

function report(side: Side) {
  const sales = side === 'sales';
  const PARTY: ReportGroup = sales
    ? { id: 'customer', label: { en: 'Customer', ar: 'العميل' } }
    : { id: 'supplier', label: { en: 'Supplier', ar: 'المورد' } };
  return defineReport({
    id: sales ? 'invoiced' : 'billed',
    label: sales ? { en: 'Invoiced', ar: 'المفوتر' } : { en: 'Billed', ar: 'فواتير الموردين' },
    about: sales
      ? {
          en: 'Posted invoices dated in the period, less credit notes, with their tax and what customers still owe on them',
          ar: 'الفواتير المرحّلة المؤرخة في الفترة، مطروحاً منها الإشعارات الدائنة، مع ضريبتها وما يدين به العملاء عليها',
        }
      : {
          en: 'Posted supplier bills dated in the period, less supplier credits, with their tax and what the store still owes on them',
          ar: 'فواتير الموردين المرحّلة المؤرخة في الفترة، مطروحاً منها إشعاراتهم الدائنة، مع ضريبتها وما يدين به المتجر عليها',
        },
    permission: VIEW,
    groups: [
      PARTY,
      { id: 'month', label: { en: 'Month', ar: 'الشهر' }, time: 'month' },
      { id: 'week', label: { en: 'Week', ar: 'الأسبوع' }, time: 'week' },
      { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' },
    ],
    measures: [
      {
        id: 'total',
        label: sales ? { en: 'Invoiced', ar: 'المفوتر' } : { en: 'Billed', ar: 'المفوتر' },
        measure: 'money',
        goodWhen: sales ? 'up' : 'either',
      },
      { id: 'tax', label: { en: 'Tax', ar: 'الضريبة' }, measure: 'money', goodWhen: 'either' },
      { id: 'open', label: { en: 'Still owed', ar: 'المتبقي' }, measure: 'money', goodWhen: 'down' },
      {
        id: 'count',
        label: sales ? { en: 'Invoices', ar: 'الفواتير' } : { en: 'Bills', ar: 'الفواتير' },
        measure: 'number',
        goodWhen: sales ? 'up' : 'either',
      },
    ],
    rows: async (tx, window, group): Promise<ReportRow[]> => {
      const found = await sums(tx, side, window, group);
      const names = group.time
        ? new Map<string, string>()
        : await partyNames(
            tx,
            side,
            found.map((row) => row.key),
          );
      return found.map((row) => {
        const name = names.get(row.key);
        return { key: row.key, ...(name ? { name: { en: name, ar: name } } : {}), values: row.values };
      });
    },
    total: async (tx, window) => (await sums(tx, side, window))[0]?.values ?? { total: 0, tax: 0, open: 0, count: 0 },
    records: {
      label: sales
        ? { en: 'Invoices and credit notes', ar: 'الفواتير والإشعارات الدائنة' }
        : { en: 'Bills and credits', ar: 'الفواتير والإشعارات' },
      columns: RECORD_COLUMNS,
      list: records(side),
    },
  });
}

export const reports = [report('sales'), report('purchases')];
