import type { ReactNode } from 'react';
import type { ApiError } from '../api.js';
import { useDashboard } from '../context.js';
import type { Language, Text } from '../format.js';
import { BarChart } from './bars.js';
import { dateLabel, type Measure } from './maths.js';
import { TimeChart } from './time.js';

/** The most bars a report's chart shows: the biggest. */
export const MOST_BARS = 12;

export interface ReportGroupInfo {
  id: string;
  label: Text;
  time?: 'day' | 'week' | 'month';
}
export interface ReportMeasureInfo {
  id: string;
  label: Text;
  measure: 'money' | 'number' | 'percent';
  goodWhen: 'up' | 'down' | 'either';
}
type Values = Record<string, number | null>;
export interface ReportRowData {
  key: string;
  name?: Partial<Text>;
  values: Values;
  earlier: Values | null;
}

const words = {
  weekOf: { en: 'Week of', ar: 'أسبوع' },
  nothing: { en: 'Nothing in this period', ar: 'لا شيء في هذه الفترة' },
  nothingNote: { en: 'Choose a longer period, or clear a filter.', ar: 'اختر فترة أطول، أو أزل أحد عوامل التصفية.' },
} satisfies Record<string, Text>;

/** How a report's number is written: money in the report's currency. */
export const reportMeasure = (kind: ReportMeasureInfo['measure'], currency: string): Measure =>
  kind === 'money' ? { kind: 'money', currency } : { kind };

/** A row's name: its date as people read it, or the name the report gave, or its key. */
export function reportRowName(
  row: Pick<ReportRowData, 'key' | 'name'>,
  group: ReportGroupInfo,
  language: Language,
  say: (text: Text) => string,
) {
  if (group.time === 'week') return `${say(words.weekOf)} ${dateLabel(row.key, 'day', language, 'full')}`;
  if (group.time) return dateLabel(row.key, group.time, language, 'full');
  return row.name?.[language] || row.name?.en || row.name?.ar || row.key;
}

/**
 * One number of a report, drawn: over time for a date group, with the earlier period beside it; otherwise its biggest
 * rows as bars. Its table view lists the same numbers.
 */
export function ReportChart({
  data,
  measure,
  title,
  note,
  loading = false,
  error,
  retry,
  more,
  top,
}: {
  data: { currency: string; compare: string; group: ReportGroupInfo; rows: ReportRowData[] } | undefined;
  measure: ReportMeasureInfo;
  /** Left out: the number's name. */
  title?: string;
  note?: string;
  loading?: boolean;
  error?: ApiError;
  retry?: () => void;
  more?: { to: string; label: string };
  top?: ReactNode;
}) {
  const { say, language } = useDashboard();
  const base = {
    title: title ?? say(measure.label),
    ...(note ? { note } : {}),
    measure: data ? reportMeasure(measure.measure, data.currency) : ({ kind: 'number' } as Measure),
    loading,
    ...(error ? { error, ...(retry ? { retry } : {}) } : {}),
    empty: { title: say(words.nothing), note: say(words.nothingNote) },
    ...(more ? { more } : {}),
    ...(top ? { top } : {}),
  };
  const rows = data?.rows ?? [];
  if (data?.group.time) {
    return (
      <TimeChart
        {...base}
        dates={rows.map((row) => row.key)}
        step={data.group.time}
        area
        series={
          rows.length > 0
            ? [
                {
                  id: measure.id,
                  name: say(measure.label),
                  values: rows.map((row) => row.values[measure.id] ?? null),
                  ...(data.compare === 'none' ? {} : { earlier: rows.map((row) => row.earlier?.[measure.id] ?? null) }),
                },
              ]
            : []
        }
      />
    );
  }
  const biggest = [...rows]
    .sort((a, b) => (b.values[measure.id] ?? 0) - (a.values[measure.id] ?? 0))
    .slice(0, MOST_BARS);
  return (
    <BarChart
      {...base}
      layout="horizontal"
      {...(data ? { categoryName: say(data.group.label) } : {})}
      categories={data ? biggest.map((row) => reportRowName(row, data.group, language, say)) : []}
      series={
        biggest.length > 0
          ? [{ id: measure.id, name: say(measure.label), values: biggest.map((row) => row.values[measure.id] ?? 0) }]
          : []
      }
    />
  );
}
