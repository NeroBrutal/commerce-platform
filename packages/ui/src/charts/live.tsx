/*
 * Charts of a store's own figures, read from the API: the period row, headline figures, a figure over time and a
 * breakdown. A module names the figures it declared (`sales.sales`); the rest is the same on every screen.
 */
import { useApi, type Loaded } from '../api.js';
import { Choices, Problem } from '../components.js';
import { useDashboard } from '../context.js';
import { inLanguage, type Text } from '../format.js';
import { BarChart } from './bars.js';
import { DonutChart } from './donut.js';
import { Figures } from './figures.js';
import type { Measure, Step } from './maths.js';
import { TimeChart } from './time.js';

export const PERIODS = ['7d', '30d', '90d', 'month', '12m'] as const;
export type Period = (typeof PERIODS)[number];

const words = {
  period: { en: 'Period', ar: 'الفترة' },
  '7d': { en: '7 days', ar: '7 أيام' },
  '30d': { en: '30 days', ar: '30 يومًا' },
  '90d': { en: '90 days', ar: '90 يومًا' },
  month: { en: 'This month', ar: 'هذا الشهر' },
  '12m': { en: '12 months', ar: '12 شهرًا' },
  vs: {
    '7d': { en: 'vs the 7 days before', ar: 'مقابل الأيام السبعة السابقة' },
    '30d': { en: 'vs the 30 days before', ar: 'مقابل الثلاثين يومًا السابقة' },
    '90d': { en: 'vs the 90 days before', ar: 'مقابل التسعين يومًا السابقة' },
    month: { en: 'vs the same days last month', ar: 'مقابل الأيام نفسها من الشهر الماضي' },
    '12m': { en: 'vs the 12 months before', ar: 'مقابل الاثني عشر شهرًا السابقة' },
  },
  now: { en: 'Right now', ar: 'الآن' },
  rest: { en: 'Everything else', ar: 'كل ما عدا ذلك' },
} satisfies Record<string, Text | Record<Period, Text>>;

/** The answer of `GET /figures`. */
export interface FiguresAnswer {
  period: Period;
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
  }[];
}

/** The answer of `GET /breakdowns`. */
export interface BreakdownAnswer {
  currency: string;
  label: Text;
  measure: 'money' | 'number' | 'percent';
  parts: { key: string; name: Partial<Text>; value: number }[];
  total: number;
}

const measureOf = (measure: FiguresAnswer['figures'][number]['measure'], currency: string): Measure =>
  measure === 'money' ? { kind: 'money', currency } : { kind: measure };

/** The period every figure on the screen follows. It is in the address, so a reload or a shared link keeps it. */
export function usePeriod(): [Period, (period: Period) => void] {
  const { query, path, go } = useDashboard();
  const asked = query.get('period');
  const period = (PERIODS as readonly string[]).includes(asked ?? '') ? (asked as Period) : '30d';
  const choose = (next: Period) => {
    const after = new URLSearchParams(query);
    if (next === '30d') after.delete('period');
    else after.set('period', next);
    const rest = after.toString();
    go(rest ? `${path}?${rest}` : path, { replace: true });
  };
  return [period, choose];
}

/** One row above the figures it scopes: every figure and chart below it follows the period chosen here. */
export function PeriodPicker() {
  const { say } = useDashboard();
  const [period, choose] = usePeriod();
  return (
    <div className="period-row">
      <Choices
        label={say(words.period)}
        value={period}
        options={PERIODS.map((each) => ({ value: each, label: say(words[each]) }))}
        onChange={choose}
      />
    </div>
  );
}

/** Reads some of the store's figures over the chosen period, and the points of those to draw. */
export function useFigures(ids: string[], points: string[] = []): Loaded<FiguresAnswer> {
  const { at } = useDashboard();
  const [period] = usePeriod();
  const query = new URLSearchParams({ period, ids: ids.join(',') });
  if (points.length > 0) query.set('points', points.join(','));
  return useApi<FiguresAnswer>(at(`/figures?${query}`));
}

/** Headline figures, each with the earlier period beside it. `to` makes a figure open a screen. */
export function FigureTiles({ ids, to = {} }: { ids: string[]; to?: Record<string, string> }) {
  const { say } = useDashboard();
  const [period] = usePeriod();
  const answer = useFigures(ids);
  const data = answer.data;
  if (answer.error && !data) return <Problem error={answer.error} retry={answer.reload} />;
  return (
    <Figures
      loading={answer.loading}
      earlierLabel={say(words.vs[period])}
      items={
        data
          ? data.figures.map((figure) => ({
              id: figure.id,
              label: say(figure.label),
              value: figure.value,
              measure: measureOf(figure.measure, data.currency),
              goodWhen: figure.goodWhen,
              ...(figure.kind === 'period' ? { earlier: figure.earlier } : {}),
              ...(to[figure.id] ? { to: to[figure.id] } : {}),
            }))
          : ids.map((id) => ({ id, label: '', value: null, measure: { kind: 'number' } as Measure }))
      }
    />
  );
}

/** One figure over time, against the earlier period. */
export function FigureChart({ id, title, area = true }: { id: string; title?: string; area?: boolean }) {
  const { say } = useDashboard();
  const [period] = usePeriod();
  const answer = useFigures([id], [id]);
  const data = answer.data;
  const figure = data?.figures[0];
  const points = figure?.points;
  const name = figure ? say(figure.label) : '';
  return (
    <TimeChart
      title={title ?? name}
      note={say(words.vs[period])}
      measure={figure && data ? measureOf(figure.measure, data.currency) : { kind: 'number' }}
      dates={data?.dates ?? []}
      earlierDates={data?.earlierDates ?? []}
      step={data?.step ?? 'day'}
      area={area}
      loading={answer.loading}
      {...(answer.error ? { error: answer.error, retry: answer.reload } : {})}
      series={
        points && data
          ? [
              {
                id,
                name,
                values: points.values,
                earlier: data.dates.map((_, index) => points.earlier[index] ?? null),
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
}: {
  id: string;
  as?: 'bars' | 'donut';
  limit?: number;
  categoryName?: string;
}) {
  const { at, say, language } = useDashboard();
  const [period] = usePeriod();
  const answer = useApi<BreakdownAnswer>(at(`/breakdowns?${new URLSearchParams({ id, period, limit: `${limit}` })}`));
  const data = answer.data;
  const base = {
    title: data ? say(data.label) : '',
    note: say(words[period]),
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
