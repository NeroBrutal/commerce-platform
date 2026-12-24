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
import { and, desc, eq, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { accounts, journalEntries, journalLines } from '../../accounting/public.js';
import { bankLines } from './tables.js';

const VIEW = 'banking.view';

/** Lines on the store's bank and cash accounts, in posted entries. */
const onMoneyAccounts = sql`${journalLines.accountId} in (select a.id from accounts a where a.type = 'bank_cash')`;

export const figures = [
  defineFigure({
    id: 'cash-in-bank',
    label: { en: 'Cash in bank', ar: 'النقد في البنك' },
    about: {
      en: 'What the bank and cash accounts hold, as the books say',
      ar: 'ما تحتويه حسابات البنك والنقد حسب الدفاتر',
    },
    measure: 'money',
    goodWhen: 'up',
    kind: 'now',
    permission: VIEW,
    value: async (tx) => {
      const [row] = await tx
        .select({ value: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
        .where(and(eq(journalEntries.status, 'posted'), onMoneyAccounts));
      return Number(row?.value ?? 0);
    },
  }),
  defineFigure({
    id: 'to-match',
    label: { en: 'Bank lines to match', ar: 'أسطر بنكية للمطابقة' },
    about: {
      en: 'Lines of imported bank statements not matched to the books yet',
      ar: 'أسطر كشوف الحساب المستوردة التي لم تُطابق مع الدفاتر بعد',
    },
    measure: 'number',
    goodWhen: 'down',
    kind: 'now',
    permission: VIEW,
    value: async (tx) => {
      const [row] = await tx
        .select({ value: sql<number>`count(*)::int` })
        .from(bankLines)
        .where(isNull(bankLines.matchedAt));
      return row?.value ?? 0;
    },
  }),
];

const daysOf = (window: Window) => ({
  from: label(dateIn(window.from, window.zone), 'day'),
  to: label(dateIn(window.to, window.zone), 'day'),
});

const inWindow = (window: Window): SQL => {
  const { from, to } = daysOf(window);
  return and(
    eq(journalEntries.status, 'posted'),
    onMoneyAccounts,
    sql`${journalEntries.date} >= ${from}::date`,
    lt(journalEntries.date, to),
  )!;
};

const dayStart = (window: Window) => sql`(${journalEntries.date}::timestamp at time zone ${window.zone})`;

function keyOf(group: ReportGroup, window: Window): SQL<string> {
  if (group.time) return timeKeyOf(dayStart(window), window.zone, group.time);
  return sql<string>`${journalLines.accountId}::text`;
}

async function sums(tx: StoreTx, window: Window, group?: ReportGroup) {
  const rows = await tx
    .select({
      key: group ? keyOf(group, window) : sql<string>`'all'`,
      in: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
      out: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
      count: sql<number>`count(*)::int`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(inWindow(window))
    // By the first column: the key, written once, as its parameters would not match a second time.
    .groupBy(...(group ? [sql`1`] : []));
  return rows.map((row) => ({
    key: row.key,
    values: {
      in: Number(row.in),
      out: Number(row.out),
      net: Number(row.in) - Number(row.out),
      count: row.count,
    },
  }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const reports = [
  defineReport({
    id: 'cash-movements',
    label: { en: 'Cash movements', ar: 'حركة النقد' },
    about: {
      en: 'Money in and out of the bank and cash accounts in the period, as the books have it',
      ar: 'الأموال الداخلة والخارجة من حسابات البنك والنقد في الفترة حسب الدفاتر',
    },
    permission: VIEW,
    groups: [
      { id: 'account', label: { en: 'Account', ar: 'الحساب' } },
      { id: 'month', label: { en: 'Month', ar: 'الشهر' }, time: 'month' },
      { id: 'week', label: { en: 'Week', ar: 'الأسبوع' }, time: 'week' },
      { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' },
    ],
    measures: [
      { id: 'in', label: { en: 'Money in', ar: 'الداخل' }, measure: 'money', goodWhen: 'up' },
      { id: 'out', label: { en: 'Money out', ar: 'الخارج' }, measure: 'money', goodWhen: 'down' },
      { id: 'net', label: { en: 'Net', ar: 'الصافي' }, measure: 'money', goodWhen: 'up' },
      { id: 'count', label: { en: 'Movements', ar: 'الحركات' }, measure: 'number', goodWhen: 'either' },
    ],
    rows: async (tx, window, group): Promise<ReportRow[]> => {
      const found = await sums(tx, window, group);
      if (group.time) return found;
      const names = found.length
        ? await tx
            .select({ id: accounts.id, code: accounts.code, name: accounts.name })
            .from(accounts)
            .where(
              inArray(
                accounts.id,
                found.map((row) => row.key),
              ),
            )
        : [];
      return found.map((row) => {
        const account = names.find((each) => each.id === row.key);
        return account
          ? {
              key: row.key,
              name: Object.fromEntries(
                Object.entries(account.name).map(([language, name]) => [language, `${account.code} ${name}`]),
              ) as ReportRow['name'],
              values: row.values,
            }
          : row;
      });
    },
    total: async (tx, window) => (await sums(tx, window))[0]?.values ?? { in: 0, out: 0, net: 0, count: 0 },
    records: {
      label: { en: 'Movements', ar: 'الحركات' },
      columns: [
        { id: 'date', label: { en: 'Date', ar: 'التاريخ' }, kind: 'date' },
        { id: 'number', label: { en: 'Entry', ar: 'القيد' }, kind: 'text' },
        { id: 'memo', label: { en: 'Memo', ar: 'البيان' }, kind: 'text' },
        { id: 'in', label: { en: 'Money in', ar: 'الداخل' }, kind: 'money' },
        { id: 'out', label: { en: 'Money out', ar: 'الخارج' }, kind: 'money' },
      ],
      list: async (tx, window, row, page): Promise<{ items: ReportRecord[]; next: string | null }> => {
        let after: SQL | undefined;
        if (page.after) {
          const [date, id] = page.after.split('|');
          if (!date || !id || !UUID.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            throw invalid({ after: 'This is no page' });
          }
          after = sql`(${journalEntries.date}, ${journalLines.id}) < (${date}::date, ${id}::uuid)`;
        }
        const found = await tx
          .select({
            id: journalLines.id,
            entryId: journalEntries.id,
            date: journalEntries.date,
            number: journalEntries.number,
            memo: journalEntries.memo,
            debit: journalLines.debit,
            credit: journalLines.credit,
          })
          .from(journalLines)
          .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
          .where(and(inWindow(window), row ? sql`${keyOf(row.group, window)} = ${row.key}` : undefined, after))
          .orderBy(desc(journalEntries.date), desc(journalLines.id))
          .limit(page.limit + 1);
        const items = found.slice(0, page.limit);
        const last = items.at(-1);
        return {
          items: items.map((each) => ({
            id: each.id,
            link: `/journal-entries/${each.entryId}`,
            values: { date: each.date, number: each.number, memo: each.memo, in: each.debit, out: each.credit },
          })),
          next: found.length > page.limit && last ? `${last.date}|${last.id}` : null,
        };
      },
    },
  }),
];
