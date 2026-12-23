/*
 * The sums behind the charts, kept apart from drawing so they can be tested: scales and ticks, short numbers, the
 * change against an earlier period, folding small parts into "Other", and laying a chart out right to left.
 */
import { scaleLinear } from 'd3-scale';
import { currencyDigits, formatMoney, localeFor, type Language } from '../format.js';

/** What the numbers are. Money is in the currency's smallest unit (8900 is AED 89.00); a percent is a share (0.25). */
export type Measure = { kind: 'number' } | { kind: 'money'; currency: string } | { kind: 'percent' };

/** How long a number is written: in full, short ("AED 12.4k"), or short only from 10,000 on. */
export type Length = 'full' | 'short' | 'auto';

/** How many categorical colours there are. A chart never makes a ninth: the rest folds into "Other". */
export const SERIES_COLOURS = 8;

/** The value in whole units: money from its smallest unit to the amount people read. */
export const inUnits = (value: number, measure: Measure) =>
  measure.kind === 'money' ? value / 10 ** currencyDigits(measure.currency) : value;

/** A value as people read it, in the store's currency and the dashboard's language. */
export function formatValue(value: number, measure: Measure, language: Language, length: Length = 'full'): string {
  const units = inUnits(value, measure);
  const short = length === 'short' || (length === 'auto' && Math.abs(units) >= 10_000);
  const locale = localeFor(language);
  if (measure.kind === 'percent')
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value);
  if (measure.kind === 'money') {
    if (!short) return formatMoney(value, measure.currency, language);
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: measure.currency,
      currencyDisplay: 'code',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(units);
  }
  return new Intl.NumberFormat(locale, short ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(units);
}

/**
 * The value axis: round numbers from a little below the lowest value to a little above the highest, always with zero,
 * so a bar or an area starts from nothing and a fall below zero shows as one.
 */
export function valueScale(values: number[], range: [number, number], ticks = 5) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const scale = scaleLinear()
    .domain(low === high ? [0, 1] : [low, high])
    .range(range)
    .nice(ticks);
  return { scale, ticks: scale.ticks(ticks) };
}

/**
 * The labels along the value axis: in full under 10,000 (0, 2,500, 5,000), short from there (0, 10k, 20k), one way for
 * the whole axis. Money shows no currency here; the chart says it once, above the axis.
 */
export function axisFormat(measure: Measure, language: Language, ticks: number[]) {
  const top = Math.max(...ticks.map((tick) => Math.abs(inUnits(tick, measure))));
  const locale = localeFor(language);
  const format =
    measure.kind === 'percent'
      ? new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
      : new Intl.NumberFormat(locale, top >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {});
  return (tick: number) => format.format(inUnits(tick, measure));
}

/** The change from the earlier period, as a share: 0.124 is 12.4% up. None when there is nothing to compare with. */
export function change(now: number | null | undefined, earlier: number | null | undefined): number | null {
  if (now == null || earlier == null || earlier === 0) return null;
  return (now - earlier) / Math.abs(earlier);
}

/** A change as people read it, always signed: "+12.4%", "−3%", "0%". */
export const formatChange = (moved: number, language: Language) =>
  new Intl.NumberFormat(localeFor(language), {
    style: 'percent',
    maximumFractionDigits: Math.abs(moved) < 0.1 ? 1 : 0,
    signDisplay: 'exceptZero',
  }).format(moved);

/** Whether a rise is good news (sales), bad news (returns, costs) or neither. */
export type GoodWhen = 'up' | 'down' | 'either';

/** Green only where the move is good: sales going up, returns going down. A flat line is neither. */
export function changeTone(moved: number | null, goodWhen: GoodWhen): 'good' | 'bad' | 'neutral' {
  if (moved == null || moved === 0 || goodWhen === 'either') return 'neutral';
  return moved > 0 === (goodWhen === 'up') ? 'good' : 'bad';
}

/** A part kept in the chart, with its colour slot (1 to 8), or the part the rest folded into. */
export type Kept<T> = { item: T; slot: number } | { item: T; slot: 'other' };

/**
 * Keeps at most `room` items. Past that, the biggest `room - 1` stay, in the order they came, and the rest fold into
 * one "Other" made by `merge`. Colour slots follow the order the items came in, so filtering the data never repaints
 * the ones that stay.
 */
export function foldTail<T>(items: T[], room: number, size: (item: T) => number, merge: (rest: T[]) => T): Kept<T>[] {
  if (items.length <= room) return items.map((item, index) => ({ item, slot: index + 1 }));
  const biggest = new Set(
    items
      .map((item, index) => ({ index, size: Math.abs(size(item)) }))
      .sort((a, b) => b.size - a.size || a.index - b.index)
      .slice(0, room - 1)
      .map(({ index }) => index),
  );
  const kept = items.filter((_, index) => biggest.has(index));
  const rest = items.filter((_, index) => !biggest.has(index));
  return [...kept.map((item, index) => ({ item, slot: index + 1 })), { item: merge(rest), slot: 'other' as const }];
}

/** The class that colours a slot's marks (`series-1` to `series-8`, or `series-other`); the marks use currentcolor. */
export const slotClass = (slot: number | 'other') =>
  slot === 'other' ? 'series-other' : `series-${((slot - 1) % SERIES_COLOURS) + 1}`;

/**
 * Where the plot runs across, from its first point to its last. In Arabic time runs from right to left, so the range
 * turns round and the value axis moves to the right.
 */
export function across(width: number, start: number, end: number, rightToLeft: boolean): [number, number] {
  return rightToLeft ? [width - start, end] : [start, width - end];
}

/** Which of `count` points get a date under them, so the labels keep at least `gap` pixels apart. First is always one. */
export function labelled(count: number, room: number, gap = 72): number[] {
  if (count <= 0) return [];
  const fits = Math.max(1, Math.floor(room / gap));
  const every = Math.max(1, Math.ceil(count / fits));
  const marks: number[] = [];
  for (let index = 0; index < count; index += every) marks.push(index);
  return marks;
}

/** How often a time chart has a point. */
export type Step = 'hour' | 'day' | 'week' | 'month';

/** A date under the axis ("3 Dec") or in a tooltip ("3 Dec 2026"). A plain date is read as that day, wherever one is. */
export function dateLabel(iso: string, step: Step, language: Language, place: 'axis' | 'full'): string {
  const plain = /^\d{4}-\d{2}(-\d{2})?$/.test(iso);
  const date = new Date(plain && iso.length === 7 ? `${iso}-01` : iso);
  const zone = plain ? { timeZone: 'UTC' } : {};
  const options: Intl.DateTimeFormatOptions =
    step === 'hour'
      ? place === 'axis'
        ? { hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : step === 'month'
        ? { month: place === 'axis' ? 'short' : 'long', year: 'numeric' }
        : place === 'axis'
          ? { day: 'numeric', month: 'short' }
          : { day: 'numeric', month: 'short', year: 'numeric' };
  return new Intl.DateTimeFormat(localeFor(language), { ...options, ...zone }).format(date);
}

/** A label cut to about `room` pixels, ending in "…". The whole label stays in the tooltip and the table. */
export function fitLabel(label: string, room: number, charWidth = 6.4): string {
  const fits = Math.floor(room / charWidth);
  if (label.length <= fits) return label;
  return fits <= 1 ? '' : `${label.slice(0, fits - 1).trimEnd()}…`;
}

/**
 * A bar with its data end rounded and its base square. `base` and `end` run along the value axis (`along`), `from` and
 * `size` across it. Works both ways, so a fall below zero rounds at its bottom.
 */
export function barPath({
  along,
  base,
  end,
  from,
  size,
  radius = 4,
}: {
  along: 'x' | 'y';
  base: number;
  end: number;
  from: number;
  size: number;
  radius?: number;
}): string {
  const length = Math.abs(end - base);
  if (length === 0 || size <= 0) return '';
  const sign = Math.sign(end - base);
  const r = Math.min(radius, size / 2, length);
  const to = from + size;
  const point = (u: number, v: number) => (along === 'y' ? `${round(v)},${round(u)}` : `${round(u)},${round(v)}`);
  return [
    `M${point(base, from)}`,
    `L${point(end - sign * r, from)}`,
    `Q${point(end, from)} ${point(end, from + r)}`,
    `L${point(end, to - r)}`,
    `Q${point(end, to)} ${point(end - sign * r, to)}`,
    `L${point(base, to)}`,
    'Z',
  ].join('');
}

const round = (value: number) => Math.round(value * 100) / 100;
