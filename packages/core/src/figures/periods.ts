/*
 * The dates a report covers, in the store's own time zone: where "the last 30 days" or "this month" start and end, the
 * earlier period they are compared with, and the day or month each point of a chart stands for.
 */

/** The periods a person can choose. */
export const PERIODS = ['7d', '30d', '90d', 'month', '12m'] as const;
export type Period = (typeof PERIODS)[number];

/** How long each point of a chart is. */
export type Step = 'day' | 'month';

/** One stretch of time, the store's time zone, and how long a point is. What a module's figure is worked out over. */
export interface Window {
  from: Date;
  to: Date;
  zone: string;
  step: Step;
}

/** A period worked out: now and the earlier period, each with the date of every point, such as "2026-12-01". */
export interface Span {
  period: Period;
  zone: string;
  step: Step;
  now: Window;
  earlier: Window;
  dates: string[];
  earlierDates: string[];
}

/** A calendar date, with no time and no place. Months count from 1. */
interface Day {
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

/**
 * Works out a period at a moment. Now runs from the start of its first day to this moment; the earlier period starts
 * as far back as the period is long and lasts just as long, so a part of today is compared with the same part of a
 * day then.
 */
export function spanOf(period: Period, zone: string, at = new Date()): Span {
  const today = dateIn(at, zone);
  let first: Day;
  let earlierFirst: Day;
  let count: number;
  let earlierCount: number;
  let step: Step = 'day';
  if (period === 'month') {
    first = { ...today, day: 1 };
    earlierFirst = shift(first, { months: -1 });
    count = today.day;
    earlierCount = Math.min(today.day, daysIn(earlierFirst.year, earlierFirst.month));
  } else if (period === '12m') {
    step = 'month';
    first = shift({ ...today, day: 1 }, { months: -11 });
    earlierFirst = shift(first, { months: -12 });
    count = earlierCount = 12;
  } else {
    count = earlierCount = Number(period.slice(0, -1));
    first = shift(today, { days: -(count - 1) });
    earlierFirst = shift(first, { days: -count });
  }
  const from = startOf(first, zone);
  const earlierFrom = startOf(earlierFirst, zone);
  const elapsed = at.getTime() - from.getTime();
  const earlierTo = new Date(Math.min(earlierFrom.getTime() + elapsed, from.getTime()));
  const points = (start: Day, length: number) =>
    Array.from({ length }, (_, index) =>
      label(step === 'month' ? shift(start, { months: index }) : shift(start, { days: index }), step),
    );
  return {
    period,
    zone,
    step,
    now: { from, to: at, zone, step },
    earlier: { from: earlierFrom, to: earlierTo, zone, step },
    dates: points(first, count),
    earlierDates: points(earlierFirst, earlierCount),
  };
}
