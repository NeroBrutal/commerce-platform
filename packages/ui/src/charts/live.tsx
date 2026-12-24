/*
 * Charts of a store's own figures, read from the API: the period row, headline figures, a figure over time and a
 * breakdown. A module names the figures it declared (`sales.sales`); the rest is the same on every screen.
 */
import { ArrowUpRight } from 'lucide-react';
import { createContext, useContext } from 'react';
import { useApi, type Loaded } from '../api.js';
import { Choices, Field, Link, Problem, Select } from '../components.js';
import { useDashboard } from '../context.js';
import { inLanguage, type Text } from '../format.js';
import { BarChart } from './bars.js';
import { DonutChart } from './donut.js';
import { Figures } from './figures.js';
import {
  ReportChart,
  reportMeasure,
  type ReportGroupInfo,
  type ReportMeasureInfo,
  type ReportRowData,
} from './report.js';
import type { Measure, Step } from './maths.js';
import { TimeChart } from './time.js';

/** The periods Home offers in one row. Dashboards offer every one of `ALL_PERIODS`. */
export const PERIODS = ['7d', '30d', '90d', 'month', '12m'] as const;
export const ALL_PERIODS = ['7d', '30d', '90d', 'month', 'last-month', 'year', '12m', 'custom'] as const;
export type Period = (typeof ALL_PERIODS)[number];
export const COMPARES = ['earlier', 'last-year', 'none'] as const;
export type Compare = (typeof COMPARES)[number];

const words = {
  period: { en: 'Period', ar: 'الفترة' },
  compare: { en: 'Compare with', ar: 'المقارنة مع' },
  from: { en: 'From', ar: 'من' },
  to: { en: 'To', ar: 'إلى' },
  any: { en: 'Any', ar: 'الكل' },
  '7d': { en: '7 days', ar: '7 أيام' },
  '30d': { en: '30 days', ar: '30 يومًا' },
  '90d': { en: '90 days', ar: '90 يومًا' },
  month: { en: 'This month', ar: 'هذا الشهر' },
  'last-month': { en: 'Last month', ar: 'الشهر الماضي' },
  year: { en: 'This year', ar: 'هذه السنة' },
  '12m': { en: '12 months', ar: '12 شهرًا' },
  custom: { en: 'Custom dates', ar: 'تواريخ مخصصة' },
  earlier: { en: 'The period before', ar: 'الفترة السابقة' },
  'last-year': { en: 'The same dates last year', ar: 'التواريخ نفسها من السنة الماضية' },
  none: { en: 'Nothing', ar: 'لا شيء' },
  vs: {
    '7d': { en: 'vs the 7 days before', ar: 'مقابل الأيام السبعة السابقة' },
    '30d': { en: 'vs the 30 days before', ar: 'مقابل الثلاثين يومًا السابقة' },
    '90d': { en: 'vs the 90 days before', ar: 'مقابل التسعين يومًا السابقة' },
    month: { en: 'vs the same days last month', ar: 'مقابل الأيام نفسها من الشهر الماضي' },
    'last-month': { en: 'vs the month before', ar: 'مقابل الشهر الذي قبله' },
    year: { en: 'vs the same days last year', ar: 'مقابل الأيام نفسها من السنة الماضية' },
    '12m': { en: 'vs the 12 months before', ar: 'مقابل الاثني عشر شهرًا السابقة' },
    custom: { en: 'vs the days before', ar: 'مقابل الأيام السابقة' },
  },
  lastYear: { en: 'vs the same dates last year', ar: 'مقابل التواريخ نفسها من السنة الماضية' },
  unfiltered: { en: 'Not narrowed by', ar: 'غير مقيّد بـ' },
  now: { en: 'Right now', ar: 'الآن' },
  rest: { en: 'Everything else', ar: 'كل ما عدا ذلك' },
  by: { en: 'by', ar: 'حسب' },
} satisfies Record<string, Text | Record<Exclude<Period, never>, Text>>;

/** The answer of `GET /figures`. */
export interface FiguresAnswer {
  period: Period;
  compare: Compare;
  timeZone: string;
  currency: string;
  step: Step;
  dates: string[];
  earlierDates: string[];
  figures: {
    id: string;
    label: Text;
    about: Text;
    measure: 'money' | 'number' | 'percent';
    goodWhen: 'up' | 'down' | 'either';
    kind: 'period' | 'now';
    value: number | null;
    earlier: number | null;
    points?: { values: (number | null)[]; earlier: (number | null)[] };
    unfiltered: string[];
  }[];
}

/** The answer of `GET /breakdowns`. */
export interface BreakdownAnswer {
  currency: string;
  label: Text;
  measure: 'money' | 'number' | 'percent';
  parts: { key: string; name: Partial<Text>; value: number }[];
  total: number;
  unfiltered: string[];
}

/** A period with what it is set beside and the filters, as a dashboard saves it and the address carries it. */
export interface Range {
  period: Period;
  from?: string;
  to?: string;
  compare: Compare;
  /** Filter ids and the values any of which counts. */
  filters: Record<string, string[]>;
}

const HOME: Range = { period: '30d', compare: 'earlier', filters: {} };

/** What the figures on a screen open with, and the names of the filters, for saying which a figure ignores. */
export const RangeDefaults = createContext<{ range: Range; filterNames: Record<string, Text> }>({
  range: HOME,
  filterNames: {},
});

/** Reads `filter=customers.country:AE,SA` entries. One with no values clears what the screen opened with. */
function filtersIn(query: URLSearchParams, defaults: Record<string, string[]>) {
  const filters: Record<string, string[]> = { ...defaults };
  for (const entry of query.getAll('filter')) {
    const at = entry.indexOf(':');
    if (at < 1) continue;
    const values = entry
      .slice(at + 1)
      .split(',')
      .filter(Boolean);
    if (values.length > 0) filters[entry.slice(0, at)] = values;
    else delete filters[entry.slice(0, at)];
  }
  return filters;
}

const same = (a: readonly string[] = [], b: readonly string[] = []) => a.join(',') === b.join(',');

/**
 * The range every figure on the screen follows. It is in the address, so a reload or a shared link keeps it; the
 * address holds only what differs from what the screen opened with.
 */
export function useRange(): [Range, (change: Partial<Range>) => void] {
  const { query, path, go } = useDashboard();
  const { range: defaults } = useContext(RangeDefaults);
  const asked = query.get('period');
  const period = (ALL_PERIODS as readonly string[]).includes(asked ?? '') ? (asked as Period) : defaults.period;
  const comparing = query.get('compare');
  const compare = (COMPARES as readonly string[]).includes(comparing ?? '') ? (comparing as Compare) : defaults.compare;
  const from = query.get('from') ?? defaults.from;
  const to = query.get('to') ?? defaults.to;
  const range: Range = {
    period,
    compare,
    filters: filtersIn(query, defaults.filters),
    ...(period === 'custom' && from ? { from } : {}),
    ...(period === 'custom' && to ? { to } : {}),
  };
  const choose = (change: Partial<Range>) => {
    const next = { ...range, ...change };
    const after = new URLSearchParams(query);
    for (const key of ['period', 'compare', 'from', 'to', 'filter']) after.delete(key);
    if (next.period !== defaults.period) after.set('period', next.period);
    if (next.compare !== defaults.compare) after.set('compare', next.compare);
    if (next.period === 'custom') {
      if (next.from && next.from !== defaults.from) after.set('from', next.from);
      if (next.to && next.to !== defaults.to) after.set('to', next.to);
    }
    for (const id of new Set([...Object.keys(defaults.filters), ...Object.keys(next.filters)])) {
      if (!same(defaults.filters[id], next.filters[id]))
        after.append('filter', `${id}:${(next.filters[id] ?? []).join(',')}`);
    }
    const rest = after.toString();
    go(rest ? `${path}?${rest}` : path, { replace: true });
  };
  return [range, choose];
}

/** The range as the figures endpoints take it. Undefined while custom dates are not both chosen. */
export function rangeQuery(range: Range): URLSearchParams | undefined {
  if (range.period === 'custom' && (!range.from || !range.to)) return undefined;
  const query = new URLSearchParams({ period: range.period });
  if (range.period === 'custom') {
    query.set('from', range.from!);
    query.set('to', range.to!);
  }
  if (range.compare !== 'earlier') query.set('compare', range.compare);
  for (const [id, values] of Object.entries(range.filters)) query.append('filter', `${id}:${values.join(',')}`);
  return query;
}

/** What the change beside a figure is measured against, in words. */
export function vsOf(range: Range): Text | undefined {
  if (range.compare === 'none') return undefined;
  if (range.compare === 'last-year') return words.lastYear;
  return words.vs[range.period];
}

/** The same period as Home and the menu say it: "30 days", "Last month", or the dates chosen. */
function periodName(range: Range, say: (text: Text) => string, date: (iso: string) => string) {
  if (range.period === 'custom' && range.from && range.to) {
    return `${date(`${range.from}T12:00:00Z`)} – ${date(`${range.to}T12:00:00Z`)}`;
  }
  return say(words[range.period]);
}

/** "Not narrowed by Country", for a figure that cannot take a filter that is set. */
function useUnfiltered(ids: readonly string[] | undefined) {
  const { say } = useDashboard();
  const { filterNames } = useContext(RangeDefaults);
  if (!ids || ids.length === 0) return undefined;
  return `${say(words.unfiltered)} ${ids.map((id) => (filterNames[id] ? say(filterNames[id]) : id)).join(', ')}`;
}

const measureOf = (measure: FiguresAnswer['figures'][number]['measure'], currency: string): Measure =>
  measure === 'money' ? { kind: 'money', currency } : { kind: measure };

/** One row above the figures it scopes: every figure and chart below it follows the period chosen here. */
export function PeriodPicker() {
  const { say } = useDashboard();
  const [range, choose] = useRange();
  return (
    <div className="period-row">
      <Choices
        label={say(words.period)}
        value={range.period}
        options={PERIODS.map((each) => ({ value: each, label: say(words[each]) }))}
        onChange={(period) => choose({ period })}
      />
    </div>
  );
}

/**
 * The whole range, for a dashboard: every period, custom dates, what to compare with, and a choice for each filter
 * given. A filter offers only its own choices; "Any" clears it.
 */
export function RangePicker({
  filters = [],
}: {
  filters?: { id: string; label: Text; choices: { key: string; name: Partial<Text> }[] }[];
}) {
  const { say, language } = useDashboard();
  const [range, choose] = useRange();
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="range-row">
      <Field label={say(words.period)}>
        {(props) => (
          <Select
            {...props}
            value={range.period}
            onChange={(event) => {
              const period = event.target.value as Period;
              // Custom dates start as the last 30 days, so the figures never go blank.
              if (period === 'custom' && !range.from) {
                const start = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
                choose({ period, from: start, to: today });
              } else choose({ period });
            }}
          >
            {ALL_PERIODS.map((each) => (
              <option key={each} value={each}>
                {say(words[each])}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {range.period === 'custom' ? (
        <>
          <Field label={say(words.from)}>
            {(props) => (
              <input
                {...props}
                type="date"
                max={range.to ?? today}
                value={range.from ?? ''}
                onChange={(event) => event.target.value && choose({ from: event.target.value })}
              />
            )}
          </Field>
          <Field label={say(words.to)}>
            {(props) => (
              <input
                {...props}
                type="date"
                min={range.from}
                max={today}
                value={range.to ?? ''}
                onChange={(event) => event.target.value && choose({ to: event.target.value })}
              />
            )}
          </Field>
        </>
      ) : null}
      <Field label={say(words.compare)}>
        {(props) => (
          <Select
            {...props}
            value={range.compare}
            onChange={(event) => choose({ compare: event.target.value as Compare })}
          >
            {COMPARES.map((each) => (
              <option key={each} value={each}>
                {say(words[each])}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {filters.map((filter) => {
        const value = range.filters[filter.id] ?? [];
        // Several values come only from an agent or a link; they stay chosen until a person picks one.
        const shown = value.length === 1 ? value[0]! : value.length > 1 ? value.join(',') : '';
        return (
          <Field key={filter.id} label={say(filter.label)}>
            {(props) => (
              <Select
                {...props}
                value={shown}
                onChange={(event) =>
                  choose({
                    filters: {
                      ...range.filters,
                      [filter.id]: event.target.value ? event.target.value.split(',') : [],
                    },
                  })
                }
              >
                <option value="">{say(words.any)}</option>
                {value.length > 1 ? <option value={shown}>{shown}</option> : null}
                {filter.choices.map((choice) => (
                  <option key={choice.key} value={choice.key}>
                    {inLanguage(choice.name, language) || choice.key}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        );
      })}
    </div>
  );
}

/** Reads some of the store's figures over the chosen period, and the points of those to draw. */
export function useFigures(ids: string[], points: string[] = []): Loaded<FiguresAnswer> {
  const { at } = useDashboard();
  const [range] = useRange();
  const query = rangeQuery(range);
  query?.set('ids', ids.join(','));
  if (points.length > 0) query?.set('points', points.join(','));
  return useApi<FiguresAnswer>(query ? at(`/figures?${query}`) : null);
}

/** Headline figures, each with the earlier period beside it. `to` makes a figure open a screen. */
export function FigureTiles({ ids, to = {} }: { ids: string[]; to?: Record<string, string> }) {
  const { say } = useDashboard();
  const [range] = useRange();
  const answer = useFigures(ids);
  const data = answer.data;
  const vs = vsOf(range);
  const left = useUnfiltered(data ? [...new Set(data.figures.flatMap((figure) => figure.unfiltered))] : undefined);
  if (answer.error && !data) return <Problem error={answer.error} retry={answer.reload} />;
  const tiles = (
    <Figures
      loading={answer.loading}
      {...(vs ? { earlierLabel: say(vs) } : {})}
      items={
        data
          ? data.figures.map((figure) => ({
              id: figure.id,
              label: say(figure.label),
              value: figure.value,
              measure: measureOf(figure.measure, data.currency),
              goodWhen: figure.goodWhen,
              ...(figure.kind === 'period' && data.compare !== 'none' ? { earlier: figure.earlier } : {}),
              ...(to[figure.id] ? { to: to[figure.id] } : {}),
            }))
          : ids.map((id) => ({ id, label: '', value: null, measure: { kind: 'number' } as Measure }))
      }
    />
  );
  return left ? (
    <>
      {tiles}
      <p className="figures-note">{left}</p>
    </>
  ) : (
    tiles
  );
}

/** One figure over time, against the earlier period. */
export function FigureChart({
  id,
  title,
  area = true,
  more,
}: {
  id: string;
  title?: string;
  area?: boolean;
  more?: { to: string; label: string };
}) {
  const { say, date } = useDashboard();
  const [range] = useRange();
  const answer = useFigures([id], [id]);
  const data = answer.data;
  const figure = data?.figures[0];
  const points = figure?.points;
  const name = figure ? say(figure.label) : '';
  const vs = vsOf(range);
  const left = useUnfiltered(figure?.unfiltered);
  return (
    <TimeChart
      title={title ?? name}
      note={[vs ? say(vs) : periodName(range, say, date), left].filter(Boolean).join(' · ')}
      measure={figure && data ? measureOf(figure.measure, data.currency) : { kind: 'number' }}
      dates={data?.dates ?? []}
      earlierDates={data?.earlierDates ?? []}
      step={data?.step ?? 'day'}
      area={area}
      {...(more ? { more } : {})}
      loading={answer.loading}
      {...(answer.error ? { error: answer.error, retry: answer.reload } : {})}
      series={
        points && data
          ? [
              {
                id,
                name,
                values: points.values,
                ...(data.compare === 'none'
                  ? {}
                  : { earlier: data.dates.map((_, index) => points.earlier[index] ?? null) }),
              },
            ]
          : []
      }
    />
  );
}

/** A total split into its biggest parts: bars lying down (names can be long), or a ring for a few parts. */
export function BreakdownChart({
  id,
  as = 'bars',
  limit = as === 'donut' ? 10 : 8,
  categoryName,
  more,
}: {
  id: string;
  as?: 'bars' | 'donut' | 'table';
  limit?: number;
  categoryName?: string;
  more?: { to: string; label: string };
}) {
  const { at, say, language, date } = useDashboard();
  const [range] = useRange();
  const query = rangeQuery(range);
  query?.set('id', id);
  query?.set('limit', `${limit}`);
  const answer = useApi<BreakdownAnswer>(query ? at(`/breakdowns?${query}`) : null);
  const data = answer.data;
  const left = useUnfiltered(data?.unfiltered);
  const base = {
    title: data ? say(data.label) : '',
    note: [periodName(range, say, date), left].filter(Boolean).join(' · '),
    ...(as === 'table' ? { startAsTable: true } : {}),
    ...(more ? { more } : {}),
    measure: data ? measureOf(data.measure, data.currency) : ({ kind: 'number' } as Measure),
    loading: answer.loading,
    ...(answer.error ? { error: answer.error, retry: answer.reload } : {}),
  };
  const parts = (data?.parts ?? []).map((part) => ({ ...part, name: inLanguage(part.name, language) || part.key }));
  // A ring is the whole, so what was not sent is its own part; the ring folds it in with the smallest.
  const rest = data ? data.total - data.parts.reduce((sum, part) => sum + part.value, 0) : 0;
  return as === 'donut' ? (
    <DonutChart
      {...base}
      parts={[
        ...parts.map((part) => ({ id: part.key, name: part.name, value: part.value })),
        ...(rest > 0 ? [{ id: '__rest', name: say(words.rest), value: rest }] : []),
      ]}
    />
  ) : (
    <BarChart
      {...base}
      layout="horizontal"
      {...(categoryName ? { categoryName } : {})}
      categories={parts.map((part) => part.name)}
      series={parts.length > 0 ? [{ id, name: base.title, values: parts.map((part) => part.value) }] : []}
    />
  );
}

/** The answer of `GET /reports/:id`, as much as a dashboard part reads of it. */
interface ReportPartAnswer {
  report: { id: string; label: Text; measures: ReportMeasureInfo[] };
  currency: string;
  compare: Compare;
  group: ReportGroupInfo;
  rows: ReportRowData[];
  total: { values: Record<string, number | null>; earlier: Record<string, number | null> | null };
  unfiltered: string[];
}

/**
 * A report's view on a dashboard, such as a chart pinned from the assistant: the totals of its numbers, and the first
 * drawn. It follows the dashboard's period; its own filters are added to the dashboard's, and win over them.
 */
export function ReportPart({
  id,
  group,
  measures,
  filters,
  show,
  filterNote,
  more,
}: {
  id: string;
  group: string;
  measures: string[];
  filters: Record<string, string[]>;
  show: 'chart' | 'numbers';
  /** Its own filters in words, such as "City: Dubai". */
  filterNote?: string;
  more?: { to: string; label: string };
}) {
  const { at, say, date } = useDashboard();
  const [range] = useRange();
  const query = rangeQuery({ ...range, filters: { ...range.filters, ...filters } });
  query?.set('group', group);
  const answer = useApi<ReportPartAnswer>(query ? at(`/reports/${encodeURIComponent(id)}?${query}`) : null);
  const data = answer.data;
  const shown = data ? measures.flatMap((measure) => data.report.measures.filter((each) => each.id === measure)) : [];
  const left = useUnfiltered(data?.unfiltered);
  const vs = vsOf(range);
  const note = [vs ? say(vs) : periodName(range, say, date), filterNote, left].filter(Boolean).join(' · ');
  const first = shown[0];
  const title = data && first ? `${say(first.label)} ${say(words.by)} ${say(data.group.label)}` : '';
  if (answer.error && !data) return <Problem error={answer.error} retry={answer.reload} />;
  const totals = (
    <div className="report-totals">
      <Figures
        loading={answer.loading}
        {...(vs ? { earlierLabel: say(vs) } : {})}
        items={
          data
            ? shown.map((measure) => ({
                id: measure.id,
                label: say(measure.label),
                value: data.total.values[measure.id] ?? null,
                measure: reportMeasure(measure.measure, data.currency),
                goodWhen: measure.goodWhen,
                ...(data.compare === 'none' ? {} : { earlier: data.total.earlier?.[measure.id] ?? null }),
              }))
            : measures.map((measure) => ({
                id: measure,
                label: '',
                value: null,
                measure: { kind: 'number' } as Measure,
              }))
        }
      />
    </div>
  );
  if (show === 'numbers' || !first) {
    return (
      <section className="panel chart">
        <header className="panel-head">
          <div className="chart-title">
            <h2>{data ? say(data.report.label) : ''}</h2>
            {note ? <p>{note}</p> : null}
          </div>
          {more ? (
            <Link to={more.to} className="chart-more" title={more.label}>
              <ArrowUpRight aria-hidden size={16} className="flip" />
              <span>{more.label}</span>
            </Link>
          ) : null}
        </header>
        <div className="chart-body">{totals}</div>
      </section>
    );
  }
  return (
    <ReportChart
      data={data}
      measure={first}
      title={title}
      note={note}
      loading={answer.loading}
      top={totals}
      {...(more ? { more } : {})}
    />
  );
}
