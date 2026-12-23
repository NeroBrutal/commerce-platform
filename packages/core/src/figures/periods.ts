/*
 * The dates a report covers, in the store's own time zone: where "the last 30 days" or "this month" start and end, the
 * earlier period they are compared with, and the day or month each point of a chart stands for.
 */

/**
 * The periods a person can choose. `month` and `year` are this month and this year so far, `last-month` the whole of
 * last month, `12m` the last twelve months by month, and `custom` the days from `from` to `to`.
 */
export const PERIODS = ['7d', '30d', '90d', 'month', 'last-month', 'year', '12m', 'custom'] as const;
export type Period = (typeof PERIODS)[number];

/** What a period is set beside: the one just before it, the same dates a year before, or nothing. */
export const COMPARES = ['earlier', 'last-year', 'none'] as const;
export type Compare = (typeof COMPARES)[number];

/** A period as a person chose it. `from` and `to` (such as "2026-11-01", both days included) only for `custom`. */
export interface Choice {
  period: Period;
  from?: string;
  to?: string;
  compare?: Compare;
}

/** The longest custom period, in days: five years. */
export const LONGEST = 5 * 366;

/** How long each point of a chart is. */
export type Step = 'day' | 'month';

/**
 * One stretch of time, the store's time zone, how long a point is, and the filters chosen (a filter's id and the
 * values any of which a row must have). What a module's figure is worked out over.
 */
export interface Window {
  from: Date;
  to: Date;
  zone: string;
  step: Step;
  filters: Filters;
}

/** Filters by id, such as `{ 'customers.country': ['AE', 'SA'] }`. */
export type Filters = Readonly<Record<string, readonly string[]>>;

/** A period worked out: now and what it is set beside, each with the date of every point, such as "2026-12-01". */
export interface Span {
  period: Period;
  compare: Compare;
  zone: string;
  step: Step;
  now: Window;
  /** Null when it is set beside nothing. */
  earlier: Window | null;
  dates: string[];
  earlierDates: string[];
}

/** A calendar date, with no time and no place. Months count from 1. */
export interface Day {
  year: number;
  month: number;
  day: number;
}

const DAY = 24 * 60 * 60 * 1000;

/** How far ahead of UTC a zone's clocks are at a moment, in minutes: 240 for Dubai. */
export function offsetAt(at: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((each) => each.type === type)!.value);
  const asIfUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
  return Math.round((asIfUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The date it is in a zone at a moment. */
export function dateIn(at: Date, zone: string): Day {
  const local = new Date(at.getTime() + offsetAt(at, zone) * 60_000);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() + 1, day: local.getUTCDate() };
}

/** The moment a day starts in a zone. Asked twice, so a change of the clocks that night is taken into account. */
export function startOf(day: Day, zone: string): Date {
  const guess = Date.UTC(day.year, day.month - 1, day.day);
  let at = guess - offsetAt(new Date(guess), zone) * 60_000;
  at = guess - offsetAt(new Date(at), zone) * 60_000;
  return new Date(at);
}

/** A day so many days or months later (or earlier, below zero). A month past the end of a short month stops at it. */
export function shift(day: Day, by: { days?: number; months?: number }): Day {
  if (by.months) {
    const months = day.year * 12 + (day.month - 1) + by.months;
    const year = Math.floor(months / 12);
    const month = (months % 12) + 1;
    return { year, month, day: Math.min(day.day, daysIn(year, month)) };
  }
  const at = new Date(Date.UTC(day.year, day.month - 1, day.day) + (by.days ?? 0) * DAY);
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
}

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (value: number) => String(value).padStart(2, '0');
/** A day as "2026-12-01", or its month as "2026-12": the same text the database groups by. */
export const label = (day: Day, step: Step) =>
  step === 'month' ? `${day.year}-${pad(day.month)}` : `${day.year}-${pad(day.month)}-${pad(day.day)}`;

/** A day written as "2026-12-01", or undefined when it is not a real day. */
export function parseDay(text: string): Day | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return undefined;
  const day = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  if (day.month < 1 || day.month > 12 || day.day < 1 || day.day > daysIn(day.year, day.month)) return undefined;
  return day;
}

const order = (day: Day) => Date.UTC(day.year, day.month - 1, day.day);
const daysBetween = (first: Day, last: Day) => Math.round((order(last) - order(first)) / DAY) + 1;
const isLastDay = (day: Day) => day.day === daysIn(day.year, day.month);
const monthsBetween = (first: Day, last: Day) => (last.year - first.year) * 12 + (last.month - first.month) + 1;

/** Thrown for a custom period that is not one; the endpoint turns it into a clear answer. */
export class PeriodError extends Error {}

/** The first and last day of a period chosen on a day, and whether it goes by month. */
function daysOf(choice: Choice, today: Day): { first: Day; last: Day; months?: number } {
  switch (choice.period) {
    case 'month':
      return { first: { ...today, day: 1 }, last: today, months: 1 };
    case 'last-month': {
      const first = shift({ ...today, day: 1 }, { months: -1 });
      return { first, last: { ...first, day: daysIn(first.year, first.month) }, months: 1 };
    }
    case 'year':
      return { first: { year: today.year, month: 1, day: 1 }, last: today, months: 12 };
    case '12m':
      return { first: shift({ ...today, day: 1 }, { months: -11 }), last: today, months: 12 };
    case 'custom': {
      const first = choice.from ? parseDay(choice.from) : undefined;
      const last = choice.to ? parseDay(choice.to) : undefined;
      if (!first || !last) throw new PeriodError('Give the first and last day, such as 2026-11-01');
      if (order(first) > order(last)) throw new PeriodError('The first day comes after the last');
      if (order(first) > order(today)) throw new PeriodError('The first day has not come yet');
      if (daysBetween(first, last) > LONGEST) throw new PeriodError('Choose at most five years');
      return { first, last };
    }
    default: {
      const count = Number(choice.period.slice(0, -1));
      return { first: shift(today, { days: -(count - 1) }), last: today };
    }
  }
}

/**
 * Works out a period at a moment. Now runs from the start of its first day to the end of its last day, or to this
 * moment while it is not over. It is set beside the period just before it (the month before for a month, the year
 * before for a year) or the same dates a year before, as far into its last day as now is into its own, so a part of
 * today is compared with the same part of a day then.
 */
export function spanOf(choice: Choice | Period, zone: string, at = new Date(), filters: Filters = {}): Span {
  const chosen = typeof choice === 'string' ? { period: choice } : choice;
  const compare = chosen.compare ?? 'earlier';
  const { first, last, months } = daysOf(chosen, dateIn(at, zone));
  const step: Step =
    chosen.period === '12m' || chosen.period === 'year' || daysBetween(first, last) > 92 ? 'month' : 'day';

  let earlierFirst: Day;
  let earlierLast: Day;
  const back = compare === 'last-year' ? 12 : months;
  if (back) {
    earlierFirst = shift(first, { months: -back });
    earlierLast = shift(last, { months: -back });
    // A period that runs to the end of a month is set beside the whole of the other month.
    if (isLastDay(last)) earlierLast = { ...earlierLast, day: daysIn(earlierLast.year, earlierLast.month) };
  } else {
    const length = daysBetween(first, last);
    earlierFirst = shift(first, { days: -length });
    earlierLast = shift(first, { days: -1 });
  }

  const from = startOf(first, zone);
  const end = startOf(shift(last, { days: 1 }), zone);
  const to = at < end ? at : end;
  const into = to.getTime() - startOf(last, zone).getTime();
  const earlierEnd = startOf(shift(earlierLast, { days: 1 }), zone);
  const earlierTo =
    to === end ? earlierEnd : new Date(Math.min(startOf(earlierLast, zone).getTime() + into, earlierEnd.getTime()));

  const points = (start: Day, end: Day) =>
    step === 'month'
      ? Array.from({ length: monthsBetween(start, end) }, (_, index) =>
          label(shift({ ...start, day: 1 }, { months: index }), step),
        )
      : Array.from({ length: daysBetween(start, end) }, (_, index) => label(shift(start, { days: index }), step));
  const none = compare === 'none';
  return {
    period: chosen.period,
    compare,
    zone,
    step,
    now: { from, to, zone, step, filters },
    earlier: none ? null : { from: startOf(earlierFirst, zone), to: earlierTo, zone, step, filters },
    dates: points(first, last),
    earlierDates: none ? [] : points(earlierFirst, earlierLast),
  };
}

/** How long a row of a report grouped by date is. A week starts on Monday, as ISO weeks do. */
export type TimeUnit = 'day' | 'week' | 'month';

/** Every day, week or month a window touches, as "2026-12-01" (a week by its Monday) or "2026-12", oldest first. */
export function timeKeys(window: Pick<Window, 'from' | 'to' | 'zone'>, unit: TimeUnit): string[] {
  const first = dateIn(window.from, window.zone);
  const last = dateIn(new Date(Math.max(window.from.getTime(), window.to.getTime() - 1)), window.zone);
  const end = order(last);
  const keys: string[] = [];
  if (unit === 'month') {
    for (let at = { ...first, day: 1 }; order(at) <= end; at = shift(at, { months: 1 })) keys.push(label(at, 'month'));
    return keys;
  }
  let at = first;
  if (unit === 'week') {
    // Back to Monday: getUTCDay is 0 for Sunday.
    at = shift(first, { days: -((new Date(order(first)).getUTCDay() + 6) % 7) });
  }
  for (; order(at) <= end; at = shift(at, { days: unit === 'week' ? 7 : 1 })) keys.push(label(at, 'day'));
  return keys;
}
