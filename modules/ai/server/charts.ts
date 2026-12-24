import { randomUUID } from 'node:crypto';
import { COMPARES, PERIODS, reportPath } from '@commerce/core';
import { z } from 'zod';

/** The assistant's own tool for drawing: it names a report view, and the platform works the numbers out. */
export const CHART_TOOL = 'show_chart';
/** The look-ups a chart is made with: the report, and the names of the filters' choices. */
export const REPORT_READ = 'get_reports_by_id';
export const CATALOG_READ = 'get_figures_catalog';
/** The most charts one answer may show. */
export const CHARTS = 3;
/** The most bars a chart of something other than dates shows: the biggest ones. */
export const MOST_BARS = 12;
/** The most dates a chart over time shows: a year of days, and a little. */
const MOST_DATES = 400;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Write a day as 2026-12-01');

export const chartInput = z
  .object({
    report: z.string().min(1).max(80).describe('The report id, from get_reports: such as sales.sales'),
    measures: z
      .array(z.string().min(1).max(40))
      .min(1)
      .max(4)
      .describe('The numbers to show, by id, from the report: the first is the one drawn'),
    group: z
      .string()
      .max(40)
      .optional()
      .describe('How to group it, by id, from the report: a date group draws a line, any other the biggest as bars'),
    show: z
      .enum(['chart', 'numbers'])
      .default('chart')
      .describe('chart: the numbers and a chart. numbers: only the totals, for a question about one number'),
    period: z.enum(PERIODS).default('30d'),
    from: day.optional().describe('For a custom period: its first day, in the store’s time zone'),
    to: day.optional().describe('For a custom period: its last day, included'),
    compare: z.enum(COMPARES).default('earlier'),
    filters: z
      .record(z.string().max(60), z.array(z.string().min(1).max(200)).min(1).max(50))
      .optional()
      .describe(
        'Filters by id, each with the keys of its choices, from get_figures_catalog: { "customers.city": ["dubai"] }',
      ),
  })
  .strict();
export type ChartInput = z.output<typeof chartInput>;

export const chartTool = {
  name: CHART_TOOL,
  description:
    'Show the person a chart of a report, worked out by the store from its own data: the totals of the numbers ' +
    'chosen, set beside the period before, and the first number over time (a date group) or its biggest rows (any ' +
    'other group). Use it for any question about how much, how many, best or worst over a period. It answers with ' +
    'the same numbers, for you to describe in a sentence or two.',
  input: z.toJSONSchema(chartInput, { io: 'input', target: 'draft-2020-12' }) as Record<string, unknown>,
};

type Text = { en: string; ar: string };
type Values = Record<string, number | null>;
interface Measure {
  id: string;
  label: Text;
  measure: 'money' | 'number' | 'percent';
  goodWhen: 'up' | 'down' | 'either';
}
/** What `GET reports/:id` answers, as read from its JSON. */
export interface ReportReply {
  report: { id: string; label: Text; measures: Measure[] };
  period: string;
  compare: 'earlier' | 'last-year' | 'none';
  timeZone: string;
  currency: string;
  from: string;
  to: string;
  earlierFrom: string | null;
  earlierTo: string | null;
  filters: Record<string, string[]>;
  group: { id: string; label: Text; time?: 'day' | 'week' | 'month' };
  rows: { key: string; name?: Partial<Text>; values: Values; earlier: Values | null }[];
  more: number;
  total: { values: Values; earlier: Values | null };
  unfiltered: string[];
}
/** A filter's label and its choices' names, from the figures catalog. */
export type FilterNames = Record<string, { label: Text; choices: Record<string, Text> }>;

/** A chart as the dashboard is sent it: every number in it comes from the report, never from the AI. */
export interface Chart {
  id: string;
  report: { id: string; label: Text };
  measures: Measure[];
  show: 'chart' | 'numbers';
  group: ReportReply['group'];
  currency: string;
  timeZone: string;
  from: string;
  to: string;
  compare: ReportReply['compare'];
  earlierFrom: string | null;
  earlierTo: string | null;
  /** The filters used, named, in the order they were given, with the keys they were given as (to pin the chart). */
  filters: { id: string; label: Text; keys: string[]; values: Text[] }[];
  rows: ReportReply['rows'];
  /** Rows not drawn: past the biggest bars, or past the most dates. */
  more: number;
  total: ReportReply['total'];
  /** The report page showing the same: its dates fixed, so it shows the same later. */
  link: string;
}

/**
 * The chart of a report's answer: the numbers asked for, in the order asked, and the rows to draw (every date, or the
 * biggest rows by the first number). A number the report does not have is refused with the ones it has.
 */
export function chartOf(asked: ChartInput, reply: ReportReply, names: FilterNames): Chart | { wrong: string } {
  const measures: Measure[] = [];
  for (const id of new Set(asked.measures)) {
    const measure = reply.report.measures.find((each) => each.id === id);
    if (!measure) {
      const ids = reply.report.measures.map((each) => each.id).join(', ');
      return { wrong: `The report ${reply.report.id} has no number "${id}". Its numbers are: ${ids}.` };
    }
    measures.push(measure);
  }
  const first = measures[0]!.id;
  const drawn = reply.group.time
    ? reply.rows.slice(-MOST_DATES)
    : [...reply.rows].sort((a, b) => (b.values[first] ?? 0) - (a.values[first] ?? 0)).slice(0, MOST_BARS);
  const only = <T>(values: Record<string, T>) =>
    Object.fromEntries(measures.map((measure) => [measure.id, values[measure.id] ?? null])) as Record<string, T | null>;
  const filters = Object.entries(reply.filters)
    .filter(([id]) => !reply.unfiltered.includes(id))
    .map(([id, keys]) => {
      const named = names[id];
      return {
        id,
        label: named?.label ?? { en: id, ar: id },
        keys,
        values: keys.map((key) => named?.choices[key.toLowerCase()] ?? named?.choices[key] ?? { en: key, ar: key }),
      };
    });
  return {
    id: randomUUID(),
    report: { id: reply.report.id, label: reply.report.label },
    measures,
    show: asked.show,
    group: reply.group,
    currency: reply.currency,
    timeZone: reply.timeZone,
    from: reply.from,
    to: reply.to,
    compare: reply.compare,
    earlierFrom: reply.earlierFrom,
    earlierTo: reply.earlierTo,
    filters,
    rows: drawn.map((row) => ({
      key: row.key,
      ...(row.name ? { name: row.name } : {}),
      values: only(row.values),
      earlier: row.earlier ? only(row.earlier) : null,
    })),
    more: reply.more + reply.rows.length - drawn.length,
    total: { values: only(reply.total.values), earlier: reply.total.earlier ? only(reply.total.earlier) : null },
    link: reportPath(
      reply.report.id,
      {
        group: reply.group.id,
        show: measures.map((measure) => measure.id),
        filters: Object.fromEntries(filters.map((filter) => [filter.id, reply.filters[filter.id]!])),
      },
      { from: reply.from, to: reply.to, compare: reply.compare },
      reply.timeZone,
    ),
  };
}

/** What the AI is told the chart shows, so its words match it: the same numbers, by name. */
export function chartForAi(chart: Chart, reply: ReportReply): string {
  const nameOf = (row: Chart['rows'][number]) => row.name?.en ?? row.name?.ar ?? row.key;
  return JSON.stringify({
    shown:
      'The person now sees this chart, with a link to the report. Describe it in a sentence or two; do not write its numbers out as a table.',
    report: chart.report.label.en,
    period: { from: chart.from, to: chart.to, timeZone: chart.timeZone },
    comparedWith: chart.compare === 'none' ? null : { from: chart.earlierFrom, to: chart.earlierTo },
    currency: chart.currency,
    numbers: chart.measures.map((measure) => ({ id: measure.id, name: measure.label.en, kind: measure.measure })),
    filters: chart.filters.map((filter) => ({
      filter: filter.label.en,
      values: filter.values.map((value) => value.en),
    })),
    notNarrowedBy: reply.unfiltered,
    total: chart.total,
    groupedBy: chart.group.label.en,
    rows: chart.rows.map((row) => ({ name: nameOf(row), values: row.values, earlier: row.earlier })),
    rowsNotShown: chart.more,
  });
}

/** The figures catalog's filters, named, to name a chart's filters. */
export function filterNamesOf(catalog: unknown): FilterNames {
  const filters = (
    catalog as { filters?: { id: string; label: Text; choices: { key: string; name: Partial<Text> }[] }[] } | null
  )?.filters;
  if (!Array.isArray(filters)) return {};
  return Object.fromEntries(
    filters.map((filter) => [
      filter.id,
      {
        label: filter.label,
        choices: Object.fromEntries(
          filter.choices.map((choice) => {
            const en = choice.name.en || choice.name.ar || choice.key;
            return [choice.key, { en, ar: choice.name.ar || en }];
          }),
        ),
      },
    ]),
  );
}

/** The query `GET reports/:id` is given for a chart. */
export function chartQuery(asked: ChartInput): Record<string, unknown> {
  return {
    period: asked.period,
    ...(asked.from ? { from: asked.from } : {}),
    ...(asked.to ? { to: asked.to } : {}),
    compare: asked.compare,
    ...(asked.group ? { group: asked.group } : {}),
    ...(asked.filters
      ? { filter: Object.entries(asked.filters).map(([id, values]) => `${id}:${values.join(',')}`) }
      : {}),
  };
}
