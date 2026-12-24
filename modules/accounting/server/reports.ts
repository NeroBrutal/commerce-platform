import {
  chosen,
  dateIn,
  defineFilter,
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
import { and, asc, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { accounts, ACCOUNT_TYPES, entries, journals, lines, type AccountType } from './tables.js';

export const VIEW = 'accounting.view';
const ACCOUNT = 'accounting.account';
const JOURNAL = 'accounting.journal';

export const TYPE_NAMES: Record<AccountType, { en: string; ar: string }> = {
  bank_cash: { en: 'Bank and cash', ar: 'البنك والنقدية' },
  receivable: { en: 'Receivable', ar: 'الذمم المدينة' },
  current_asset: { en: 'Current assets', ar: 'الأصول المتداولة' },
  fixed_asset: { en: 'Fixed assets', ar: 'الأصول الثابتة' },
  payable: { en: 'Payable', ar: 'الذمم الدائنة' },
  current_liability: { en: 'Current liabilities', ar: 'الالتزامات المتداولة' },
  tax: { en: 'Tax', ar: 'الضرائب' },
  equity: { en: 'Equity', ar: 'حقوق الملكية' },
  income: { en: 'Income', ar: 'الإيرادات' },
  cost_of_sales: { en: 'Cost of sales', ar: 'تكلفة المبيعات' },
  expense: { en: 'Expenses', ar: 'المصروفات' },
};

const nameIn = (name: Record<string, string>, language: 'en' | 'ar') =>
  name[language] || name['en'] || Object.values(name).find(Boolean) || '';
/** An account as people know it: its code and its name, in each language. */
const accountName = (code: string, name: Record<string, string>) => ({
  en: `${code} ${nameIn(name, 'en')}`,
  ar: `${code} ${nameIn(name, 'ar')}`,
});

export const filters = [
  defineFilter({
    id: 'account',
    label: { en: 'Account', ar: 'الحساب' },
    permission: VIEW,
    choices: async (tx, limit) => {
      const rows = await tx
        .select({ id: accounts.id, code: accounts.code, name: accounts.name })
        .from(accounts)
        .orderBy(asc(accounts.code))
        .limit(limit);
      return rows.map((row) => ({ key: row.id, name: accountName(row.code, row.name) }));
    },
  }),
  defineFilter({
    id: 'journal',
    label: { en: 'Journal', ar: 'اليومية' },
    permission: VIEW,
    choices: async (tx, limit) => {
      const rows = await tx
        .select({ id: journals.id, name: journals.name })
        .from(journals)
        .orderBy(asc(journals.id))
        .limit(limit);
      return rows.map((row) => ({ key: row.id, name: { en: nameIn(row.name, 'en'), ar: nameIn(row.name, 'ar') } }));
    },
  }),
];

/** The calendar days a window covers on the store's clock: from its first day, up to (not with) `to`. */
function daysOf(window: Window) {
  return { from: label(dateIn(window.from, window.zone), 'day'), to: label(dateIn(window.to, window.zone), 'day') };
}

/** Posted lines, narrowed by the chosen accounts and journals. */
function posted(window: Window): SQL {
  const ids = chosen(window, ACCOUNT);
  const books = chosen(window, JOURNAL);
  return and(
    eq(entries.status, 'posted'),
    ids ? inArray(lines.accountId, [...ids]) : undefined,
    books ? inArray(entries.journalId, [...books]) : undefined,
  )!;
}

/** An entry's date as the moment it starts, so dates group by day, week and month as the rest of the platform does. */
const dayStart = (window: Window) => sql`(${entries.date}::timestamp at time zone ${window.zone})`;

/** What the lines of a row are grouped by. */
function keyOf(group: ReportGroup, window: Window): SQL<string> {
  if (group.time) return timeKeyOf(dayStart(window), window.zone, group.time);
  if (group.id === 'type') return sql<string>`${accounts.type}`;
  if (group.id === 'journal') return sql<string>`${entries.journalId}::text`;
  return sql<string>`${lines.accountId}::text`;
}

async function namesOf(tx: StoreTx, group: ReportGroup, keys: string[]) {
  const names = new Map<string, { en: string; ar: string }>();
  if (keys.length === 0) return names;
  if (group.id === 'account') {
    const rows = await tx
      .select({ id: accounts.id, code: accounts.code, name: accounts.name })
      .from(accounts)
      .where(inArray(accounts.id, keys));
    for (const row of rows) names.set(row.id, accountName(row.code, row.name));
  } else if (group.id === 'journal') {
    const rows = await tx
      .select({ id: journals.id, name: journals.name })
      .from(journals)
      .where(inArray(journals.id, keys));
    for (const row of rows) names.set(row.id, { en: nameIn(row.name, 'en'), ar: nameIn(row.name, 'ar') });
  } else if (group.id === 'type') {
    for (const key of keys) if (key in TYPE_NAMES) names.set(key, TYPE_NAMES[key as AccountType]);
  }
  return names;
}

/** The order rows keep when their group says so: accounts by code, types as the chart lists them. */
async function orderOf(tx: StoreTx, group: ReportGroup, keys: string[]): Promise<Map<string, number>> {
  if (group.id === 'type') return new Map(ACCOUNT_TYPES.map((type, i) => [type, i]));
  if (group.id !== 'account' || keys.length === 0) return new Map();
  const rows = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(inArray(accounts.id, keys))
    .orderBy(asc(accounts.code));
  return new Map(rows.map((row, i) => [row.id, i]));
}

interface Sums {
  key: string;
  opening: number;
  debit: number;
  credit: number;
}

/** The debits and credits in the window by row, and with `opening`, the balance (debits less credits) before it. */
async function sums(tx: StoreTx, window: Window, group: ReportGroup | undefined, opening: boolean): Promise<Sums[]> {
  const { from, to } = daysOf(window);
  const key = group ? keyOf(group, window) : sql<string>`'all'`;
  const inWindow = sql`${entries.date} >= ${from}::date`;
  const rows = await tx
    .select({
      key,
      opening: sql<string>`coalesce(sum(${lines.debit} - ${lines.credit}) filter (where not (${inWindow})), 0)`,
      debit: sql<string>`coalesce(sum(${lines.debit}) filter (where ${inWindow}), 0)`,
      credit: sql<string>`coalesce(sum(${lines.credit}) filter (where ${inWindow}), 0)`,
    })
    .from(lines)
    .innerJoin(entries, eq(entries.id, lines.entryId))
    .innerJoin(accounts, eq(accounts.id, lines.accountId))
    .where(and(posted(window), lt(entries.date, to), opening ? undefined : inWindow))
    // By the first column: the key, written once, as its parameters would not match a second time.
    .groupBy(...(group ? [sql`1`] : []));
  return rows.map((row) => ({
    key: row.key,
    opening: Number(row.opening),
    debit: Number(row.debit),
    credit: Number(row.credit),
  }));
}

const RECORD_COLUMNS = [
  { id: 'date', label: { en: 'Date', ar: 'التاريخ' }, kind: 'text' as const },
  { id: 'number', label: { en: 'Entry', ar: 'القيد' }, kind: 'text' as const },
  { id: 'account', label: { en: 'Account', ar: 'الحساب' }, kind: 'text' as const },
  { id: 'description', label: { en: 'Description', ar: 'البيان' }, kind: 'text' as const },
  { id: 'debit', label: { en: 'Debit', ar: 'مدين' }, kind: 'money' as const },
  { id: 'credit', label: { en: 'Credit', ar: 'دائن' }, kind: 'money' as const },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The posted lines in the window behind a row, newest first. */
async function lineRecords(
  tx: StoreTx,
  window: Window,
  row: { group: ReportGroup; key: string } | undefined,
  page: { limit: number; after?: string | undefined },
): Promise<{ items: ReportRecord[]; next: string | null }> {
  const { from, to } = daysOf(window);
  let after: SQL | undefined;
  if (page.after) {
    const [date, id] = page.after.split('|');
    if (!date || !id || !UUID.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw invalid({ after: 'This is no page' });
    after = sql`(${entries.date}, ${lines.id}) < (${date}::date, ${id}::uuid)`;
  }
  const rows = await tx
    .select({
      id: lines.id,
      entryId: entries.id,
      date: entries.date,
      number: entries.number,
      memo: entries.memo,
      description: lines.description,
      code: accounts.code,
      name: accounts.name,
      debit: lines.debit,
      credit: lines.credit,
    })
    .from(lines)
    .innerJoin(entries, eq(entries.id, lines.entryId))
    .innerJoin(accounts, eq(accounts.id, lines.accountId))
    .where(
      and(
        posted(window),
        sql`${entries.date} >= ${from}::date`,
        lt(entries.date, to),
        row ? sql`${keyOf(row.group, window)} = ${row.key}` : undefined,
        after,
      ),
    )
    .orderBy(desc(entries.date), desc(lines.id))
    .limit(page.limit + 1);
  const items = rows.slice(0, page.limit);
  const last = items.at(-1);
  return {
    items: items.map((line) => ({
      id: line.id,
      link: `/journal-entries/${line.entryId}`,
      values: {
        date: line.date,
        number: line.number,
        account: accountName(line.code, line.name),
        description: line.description || line.memo || null,
        debit: line.debit || null,
        credit: line.credit || null,
      },
    })),
    next: rows.length > page.limit && last ? `${last.date}|${last.id}` : null,
  };
}

const ACCOUNT_GROUP: ReportGroup = { id: 'account', label: { en: 'Account', ar: 'الحساب' }, ordered: true };
const TYPE_GROUP: ReportGroup = { id: 'type', label: { en: 'Account type', ar: 'نوع الحساب' }, ordered: true };

async function rowsOf(tx: StoreTx, window: Window, group: ReportGroup, opening: boolean): Promise<ReportRow[]> {
  const found = await sums(tx, window, group, opening);
  const keys = found.map((row) => row.key);
  const names = await namesOf(tx, group, keys);
  const order = await orderOf(tx, group, keys);
  const place = (key: string) => order.get(key) ?? Number.MAX_SAFE_INTEGER;
  return found
    .filter((row) => row.opening !== 0 || row.debit !== 0 || row.credit !== 0)
    .sort((a, b) => place(a.key) - place(b.key))
    .map((row) => {
      const name = names.get(row.key);
      const values: Record<string, number> = opening
        ? {
            opening: row.opening,
            debit: row.debit,
            credit: row.credit,
            closing: row.opening + row.debit - row.credit,
          }
        : { debit: row.debit, credit: row.credit, net: row.debit - row.credit };
      return { key: row.key, ...(name ? { name } : {}), values };
    });
}

export const reports = [
  defineReport({
    id: 'trial-balance',
    label: { en: 'Trial balance', ar: 'ميزان المراجعة' },
    about: {
      en: 'Every account with its balance before the period, its debits and credits in it, and its balance at the end. A balance is debits less credits, so a credit balance shows below zero. Only posted entries count, year-end closes included',
      ar: 'كل حساب برصيده قبل الفترة، ومدينه ودائنه خلالها، ورصيده في نهايتها. الرصيد هو المدين ناقص الدائن، فيظهر الرصيد الدائن بالسالب. تُحتسب القيود المرحّلة فقط، ومنها قيود إقفال السنة',
    },
    permission: VIEW,
    filters: [ACCOUNT, JOURNAL],
    groups: [ACCOUNT_GROUP, TYPE_GROUP],
    measures: [
      { id: 'opening', label: { en: 'Opening balance', ar: 'الرصيد الافتتاحي' }, measure: 'money', goodWhen: 'either' },
      { id: 'debit', label: { en: 'Debit', ar: 'مدين' }, measure: 'money', goodWhen: 'either' },
      { id: 'credit', label: { en: 'Credit', ar: 'دائن' }, measure: 'money', goodWhen: 'either' },
      { id: 'closing', label: { en: 'Closing balance', ar: 'الرصيد الختامي' }, measure: 'money', goodWhen: 'either' },
    ],
    rows: (tx, window, group) => rowsOf(tx, window, group, true),
    total: async (tx, window) => {
      const [all] = await sums(tx, window, undefined, true);
      const opening = all?.opening ?? 0;
      const debit = all?.debit ?? 0;
      const credit = all?.credit ?? 0;
      return { opening, debit, credit, closing: opening + debit - credit };
    },
    records: { label: { en: 'Entry lines', ar: 'بنود القيود' }, columns: RECORD_COLUMNS, list: lineRecords },
  }),
  defineReport({
    id: 'general-ledger',
    label: { en: 'General ledger', ar: 'دفتر الأستاذ العام' },
    about: {
      en: 'The debits and credits posted in the period, by account, journal or date, with every entry line behind them. Net is debits less credits. Choose an account to see its ledger',
      ar: 'المدين والدائن المرحّلان في الفترة، حسب الحساب أو اليومية أو التاريخ، مع كل بند قيد خلفها. الصافي هو المدين ناقص الدائن. اختر حساباً لعرض دفتره',
    },
    permission: VIEW,
    filters: [ACCOUNT, JOURNAL],
    groups: [
      ACCOUNT_GROUP,
      { id: 'journal', label: { en: 'Journal', ar: 'اليومية' } },
      { id: 'month', label: { en: 'Month', ar: 'الشهر' }, time: 'month' },
      { id: 'week', label: { en: 'Week', ar: 'الأسبوع' }, time: 'week' },
      { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' },
    ],
    measures: [
      { id: 'debit', label: { en: 'Debit', ar: 'مدين' }, measure: 'money', goodWhen: 'either' },
      { id: 'credit', label: { en: 'Credit', ar: 'دائن' }, measure: 'money', goodWhen: 'either' },
      { id: 'net', label: { en: 'Net', ar: 'الصافي' }, measure: 'money', goodWhen: 'either' },
    ],
    rows: (tx, window, group) => rowsOf(tx, window, group, false),
    total: async (tx, window) => {
      const [all] = await sums(tx, window, undefined, false);
      const debit = all?.debit ?? 0;
      const credit = all?.credit ?? 0;
      return { debit, credit, net: debit - credit };
    },
    records: { label: { en: 'Entry lines', ar: 'بنود القيود' }, columns: RECORD_COLUMNS, list: lineRecords },
  }),
];
