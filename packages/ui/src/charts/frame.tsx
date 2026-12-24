import { ArrowUpRight, Table2, ChartColumn } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { ApiError } from '../api.js';
import { Button, Link, Problem } from '../components.js';
import { useDashboard } from '../context.js';
import type { Text } from '../format.js';
import { formatValue, slotClass, type Length, type Measure } from './maths.js';

export const words = {
  table: { en: 'Table', ar: 'جدول' },
  chart: { en: 'Chart', ar: 'رسم' },
  showTable: { en: 'Show as a table', ar: 'عرض كجدول' },
  showChart: { en: 'Show as a chart', ar: 'عرض كرسم' },
  other: { en: 'Other', ar: 'أخرى' },
  total: { en: 'Total', ar: 'المجموع' },
  earlier: { en: 'Earlier', ar: 'سابقًا' },
  earlierPeriod: { en: 'Earlier period', ar: 'الفترة السابقة' },
  share: { en: 'Share', ar: 'الحصة' },
  nothing: { en: 'Nothing to show yet', ar: 'لا شيء لعرضه بعد' },
  nothingNote: { en: 'Figures appear here once there are some.', ar: 'تظهر الأرقام هنا عندما تتوفر.' },
  loading: { en: 'Loading', ar: 'جارٍ التحميل' },
  keys: {
    en: 'Use the arrow keys to read each value.',
    ar: 'استخدم مفاتيح الأسهم لقراءة كل قيمة.',
  },
  hide: { en: 'Hide', ar: 'إخفاء' },
  show: { en: 'Show', ar: 'إظهار' },
} satisfies Record<string, Text>;

/** What every chart takes besides its data. */
export interface ChartBase {
  title: string;
  /** One line under the title, such as the period shown. */
  note?: string;
  measure: Measure;
  /** Height of the drawing, axes included. */
  height?: number;
  /** While true and there is data, the chart stays and fades; with no data yet, a calm block holds its place. */
  loading?: boolean;
  error?: ApiError;
  retry?: () => void;
  /** What to say when there is nothing to draw. */
  empty?: { title: string; note?: string };
  /** Opens as its table, such as a dashboard part set to show one. The switch still turns it into the chart. */
  startAsTable?: boolean;
  /** A screen with the detail behind it, such as its report, linked from the chart's head. */
  more?: { to: string; label: string };
  /** Above the drawing, inside the same panel: such as the totals of a pinned report. */
  top?: ReactNode;
}

/** The dashboard's language, and how to write a value of this chart in it. */
export function useChartWords(measure: Measure) {
  const { say, language } = useDashboard();
  return {
    say,
    language,
    rightToLeft: language === 'ar',
    value: (value: number | null | undefined, length: Length = 'full') =>
      value == null ? '–' : formatValue(value, measure, language, length),
  };
}

/** The width the chart has, kept up to date as the window or the sidebar changes. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * A chart's card: its title, the switch to the table, the legend, and the drawing or the table. It shows loading,
 * nothing yet and errors in the same space, so nothing below it jumps.
 */
export function ChartFrame({
  base,
  hasData,
  legend,
  table,
  minHeight,
  children,
}: {
  base: ChartBase;
  hasData: boolean;
  legend?: ReactNode;
  table: () => ReactNode;
  minHeight: number;
  children: (width: number) => ReactNode;
}) {
  const { say } = useDashboard();
  const [asTable, setAsTable] = useState(base.startAsTable ?? false);
  const [ref, width] = useWidth<HTMLDivElement>();
  const titleId = useId();
  // The space keeps the chart's height while it loads, is empty or fails, so nothing below moves. Set through the DOM:
  // the security policy blocks style attributes.
  useLayoutEffect(() => {
    if (ref.current) ref.current.style.minHeight = asTable && hasData && !base.error ? '' : `${minHeight}px`;
  });
  const firstLoad = base.loading && !hasData;
  const state = base.error ? 'error' : firstLoad ? 'loading' : !hasData ? 'empty' : asTable ? 'table' : 'chart';
  return (
    <section className="panel chart" aria-labelledby={titleId}>
      <header className="panel-head">
        <div className="chart-title">
          <h2 id={titleId}>{base.title}</h2>
          {base.note ? <p>{base.note}</p> : null}
        </div>
        {base.more ? (
          <Link to={base.more.to} className="chart-more" title={base.more.label}>
            <ArrowUpRight aria-hidden size={16} className="flip" />
            <span>{base.more.label}</span>
          </Link>
        ) : null}
        {hasData && !base.error ? (
          <Button
            look="quiet"
            className="chart-switch"
            aria-pressed={asTable}
            title={say(asTable ? words.showChart : words.showTable)}
            onClick={() => setAsTable(!asTable)}
          >
            {asTable ? <ChartColumn aria-hidden size={15} /> : <Table2 aria-hidden size={15} />}
            {say(asTable ? words.chart : words.table)}
          </Button>
        ) : null}
      </header>
      <div className="chart-body">
        {base.top}
        {state === 'chart' && legend ? legend : null}
        <div
          ref={ref}
          className={state === 'chart' && base.loading ? 'chart-space chart-refreshing' : 'chart-space'}
          aria-busy={base.loading || undefined}
        >
          {state === 'error' && base.error ? (
            <Problem error={base.error} {...(base.retry ? { retry: base.retry } : {})} />
          ) : null}
          {state === 'loading' ? <div className="chart-waiting" role="status" aria-label={say(words.loading)} /> : null}
          {state === 'empty' ? (
            <div className="empty chart-empty">
              <h2>{base.empty?.title ?? say(words.nothing)}</h2>
              <p>{base.empty?.note ?? say(words.nothingNote)}</p>
            </div>
          ) : null}
          {state === 'table' ? table() : null}
          {state === 'chart' && width > 0 ? children(width) : null}
        </div>
      </div>
    </section>
  );
}

/** A series anyone can hide and show again. Its colour stays with it, whichever others are hidden. */
export interface Keyed {
  id: string;
  name: string;
  slot: number | 'other';
}

/** The legend: one switch per series, with a mark in its colour shaped like the chart's (a line or a block). */
export function Legend({
  items,
  hidden,
  toggle,
  mark,
  earlier,
}: {
  items: Keyed[];
  hidden: Set<string>;
  toggle?: (id: string) => void;
  mark: 'line' | 'block';
  /** The name of the dashed earlier line, when the chart has one. */
  earlier?: string;
}) {
  const { say } = useDashboard();
  if (items.length < 2 && !earlier) return null;
  // One series alone cannot be hidden, so it is named without a switch.
  const switches = items.length < 2 ? undefined : toggle;
  const shown = items.filter((item) => !hidden.has(item.id)).length;
  return (
    <ul className="chart-legend">
      {items.map((item) => {
        const off = hidden.has(item.id);
        const key = <i className={`chart-key chart-key-${mark} ${slotClass(item.slot)}`} aria-hidden />;
        return (
          <li key={item.id}>
            {switches ? (
              <button
                type="button"
                aria-pressed={!off}
                // The last one shown stays: a chart with every series hidden says nothing.
                disabled={!off && shown === 1}
                title={`${say(off ? words.show : words.hide)}: ${item.name}`}
                onClick={() => switches(item.id)}
              >
                {key}
                <bdi>{item.name}</bdi>
              </button>
            ) : (
              <span>
                {key}
                <bdi>{item.name}</bdi>
              </span>
            )}
          </li>
        );
      })}
      {earlier ? (
        <li>
          <span>
            <i className="chart-key chart-key-earlier" aria-hidden />
            {earlier}
          </span>
        </li>
      ) : null}
    </ul>
  );
}

/** Which series are hidden, and the switch for the legend. */
export function useHidden() {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setHidden((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return { hidden, toggle };
}

/** One row of a tooltip: the value first, then whose it is, keyed by a short stroke of its colour. */
export interface TipRow {
  key: string;
  slot: number | 'other' | null;
  value: string;
  name: string;
  /** A quieter second line, such as the earlier period. */
  under?: string;
}

/**
 * The tooltip. It sits beside the point it reads, turns to the other side near an edge, and never leaves the chart.
 * Every value in it is also in the table.
 */
export function Tooltip({
  x,
  y,
  width,
  height,
  title,
  rows,
}: {
  x: number;
  /** Where the tip starts down the chart, for bars lying down. Otherwise it sits at the top. */
  y?: number;
  width: number;
  height?: number;
  title: string;
  rows: TipRow[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const own = element.offsetWidth;
    let left = x + 14;
    if (left + own > width) left = x - 14 - own;
    element.style.left = `${Math.max(0, Math.min(left, width - own))}px`;
    if (y !== undefined) {
      const tall = element.offsetHeight;
      element.style.top = `${Math.max(0, Math.min(y, (height ?? y + tall) - tall))}px`;
    }
  });
  return (
    <div ref={ref} className="chart-tip" aria-hidden>
      <p className="chart-tip-title">
        <bdi>{title}</bdi>
      </p>
      {rows.map((row) => (
        <div key={row.key} className="chart-tip-row">
          {row.slot ? <i className={slotClass(row.slot)} /> : <i className="chart-tip-blank" />}
          <strong>
            <bdi>{row.value}</bdi>
          </strong>
          <span>
            <bdi>{row.name}</bdi>
          </span>
          {row.under ? <small>{row.under}</small> : null}
        </div>
      ))}
    </div>
  );
}

/**
 * Reading a chart point by point: with the pointer, a finger, or the arrow keys. Returns the point being read and the
 * props for the element that takes the focus. The arrow keys follow the screen, so in Arabic right goes back in time.
 */
export function useReader(count: number, rightToLeft: boolean, vertical = false) {
  const [active, setActive] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const step = (by: number) =>
    setActive((now) => Math.max(0, Math.min(count - 1, (now ?? (by > 0 ? -1 : count)) + by)));
  const onKeyDown = (event: KeyboardEvent) => {
    const forward = vertical ? 'ArrowDown' : rightToLeft ? 'ArrowLeft' : 'ArrowRight';
    const back = vertical ? 'ArrowUp' : rightToLeft ? 'ArrowRight' : 'ArrowLeft';
    const moves: Record<string, () => void> = {
      [forward]: () => step(1),
      [back]: () => step(-1),
      Home: () => setActive(0),
      End: () => setActive(count - 1),
      Escape: () => setActive(null),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };
  return {
    // A point past the end, after the data shrank, reads the last one.
    active: active === null || count === 0 ? null : Math.min(active, count - 1),
    setActive,
    focused,
    focusProps: {
      tabIndex: 0,
      onKeyDown,
      onFocus: () => {
        setFocused(true);
        setActive((now) => now ?? count - 1);
      },
      onBlur: () => {
        setFocused(false);
        setActive(null);
      },
    },
  };
}

/** Says the point being read aloud for screen readers, as the tooltip shows it on screen. */
export function Spoken({ text }: { text: string }) {
  return (
    <p className="chart-spoken" aria-live="polite">
      {text}
    </p>
  );
}

/** The table view: every value of the chart, the way a screen reader or a careful reader wants them. */
export function ChartTable({
  label,
  head,
  rows,
}: {
  label: string;
  head: string[];
  rows: { key: string; cells: string[] }[];
}) {
  return (
    <div className="table-scroll chart-table">
      <table className="table" aria-label={label}>
        <thead>
          <tr>
            {head.map((cell, index) => (
              <th key={index} scope="col" className={index > 0 ? 'end' : undefined}>
                <bdi>{cell}</bdi>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, index) =>
                index === 0 ? (
                  <th key={index} scope="row">
                    <bdi>{cell}</bdi>
                  </th>
                ) : (
                  <td key={index} className="end">
                    <bdi>{cell}</bdi>
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
