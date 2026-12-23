import { describe, expect, it } from 'vitest';
import {
  dateIn,
  offsetAt,
  parseDay,
  PeriodError,
  shift,
  spanOf,
  startOf,
} from '../../packages/core/src/figures/periods.js';
import { isTimeZone, zoneOf } from '../../packages/core/src/stores/time-zones.js';

describe("a store's time zone", () => {
  it('comes from the country when it has only one', () => {
    expect(zoneOf('AE')).toBe('Asia/Dubai');
    expect(zoneOf('SA')).toBe('Asia/Riyadh');
    expect(zoneOf('US')).toBeUndefined();
  });
  it('is a real zone', () => {
    expect(isTimeZone('Asia/Dubai')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('dates in a time zone', () => {
  it('knows how far ahead a zone is', () => {
    expect(offsetAt(new Date('2026-12-23T10:00:00Z'), 'Asia/Dubai')).toBe(240);
    expect(offsetAt(new Date('2026-12-23T10:00:00Z'), 'UTC')).toBe(0);
    expect(offsetAt(new Date('2026-07-01T10:00:00Z'), 'Europe/London')).toBe(60);
  });
  it('puts a sale late at night on the store’s own date', () => {
    // 21:30 in London is already the next day in Dubai.
    expect(dateIn(new Date('2026-11-30T21:30:00Z'), 'Asia/Dubai')).toEqual({ year: 2026, month: 12, day: 1 });
    expect(dateIn(new Date('2026-11-30T21:30:00Z'), 'UTC')).toEqual({ year: 2026, month: 11, day: 30 });
  });
  it('starts a day at midnight there, also on the night the clocks change', () => {
    expect(startOf({ year: 2026, month: 12, day: 1 }, 'Asia/Dubai').toISOString()).toBe('2026-11-30T20:00:00.000Z');
    // London moves to summer time at 01:00 on 29 March 2026; that midnight is still winter time.
    expect(startOf({ year: 2026, month: 3, day: 29 }, 'Europe/London').toISOString()).toBe('2026-03-29T00:00:00.000Z');
    expect(startOf({ year: 2026, month: 3, day: 30 }, 'Europe/London').toISOString()).toBe('2026-03-29T23:00:00.000Z');
  });
  it('moves by days and months, stopping at the end of a short month', () => {
    expect(shift({ year: 2026, month: 3, day: 1 }, { days: -1 })).toEqual({ year: 2026, month: 2, day: 28 });
    expect(shift({ year: 2026, month: 3, day: 31 }, { months: -1 })).toEqual({ year: 2026, month: 2, day: 28 });
    expect(shift({ year: 2026, month: 1, day: 15 }, { months: -12 })).toEqual({ year: 2025, month: 1, day: 15 });
  });
});

describe('periods', () => {
  // 23 December 2026, 14:30 in Dubai.
  const now = new Date('2026-12-23T10:30:00Z');

  it('runs the last 30 days up to now, and the 30 days before for as long', () => {
    const span = spanOf('30d', 'Asia/Dubai', now);
    expect(span.dates).toHaveLength(30);
    expect(span.dates[0]).toBe('2026-11-24');
    expect(span.dates.at(-1)).toBe('2026-12-23');
    expect(span.now.from.toISOString()).toBe('2026-11-23T20:00:00.000Z');
    expect(span.now.to).toEqual(now);
    expect(span.earlierDates[0]).toBe('2026-10-25');
    expect(span.earlierDates.at(-1)).toBe('2026-11-23');
    expect(span.earlier!.to.getTime() - span.earlier!.from.getTime()).toBe(now.getTime() - span.now.from.getTime());
    expect(span.earlier!.to.getTime()).toBeLessThanOrEqual(span.now.from.getTime());
  });
  it('compares this month so far with the same days of last month', () => {
    const span = spanOf('month', 'Asia/Dubai', now);
    expect(span.dates[0]).toBe('2026-12-01');
    expect(span.dates).toHaveLength(23);
    expect(span.earlierDates[0]).toBe('2026-11-01');
    expect(span.earlierDates).toHaveLength(23);
  });
  it('never lets a short last month run into this one', () => {
    const span = spanOf('month', 'UTC', new Date('2026-03-31T12:00:00Z'));
    expect(span.earlierDates).toHaveLength(28);
    // As far into its last day as today is into the 31st.
    expect(span.earlier!.to.toISOString()).toBe('2026-02-28T12:00:00.000Z');
  });
  it('counts the last 12 months by month', () => {
    const span = spanOf('12m', 'Asia/Dubai', now);
    expect(span.step).toBe('month');
    expect(span.dates[0]).toBe('2026-01');
    expect(span.dates.at(-1)).toBe('2026-12');
    expect(span.earlierDates[0]).toBe('2025-01');
  });
  it('sets the whole of last month beside the whole month before it', () => {
    const span = spanOf('last-month', 'Asia/Dubai', now);
    expect([span.dates[0], span.dates.at(-1)]).toEqual(['2026-11-01', '2026-11-30']);
    expect(span.now.to.toISOString()).toBe('2026-11-30T20:00:00.000Z');
    expect([span.earlierDates[0], span.earlierDates.at(-1)]).toEqual(['2026-10-01', '2026-10-31']);
    expect(span.earlier!.to.toISOString()).toBe('2026-10-31T20:00:00.000Z');
  });
  it('counts this year by month, beside the same days of last year', () => {
    const span = spanOf('year', 'Asia/Dubai', now);
    expect(span.step).toBe('month');
    expect(span.dates).toHaveLength(12);
    expect(span.earlier!.from.toISOString()).toBe('2024-12-31T20:00:00.000Z');
    expect(span.earlier!.to.toISOString()).toBe('2025-12-23T10:30:00.000Z');
  });
  it('takes the days a person chose, both included, by month once longer than three months', () => {
    const span = spanOf({ period: 'custom', from: '2026-11-10', to: '2026-11-19' }, 'UTC', now);
    expect(span.dates).toHaveLength(10);
    expect(span.now.to.toISOString()).toBe('2026-11-20T00:00:00.000Z');
    expect([span.earlierDates[0], span.earlierDates.at(-1)]).toEqual(['2026-10-31', '2026-11-09']);
    const long = spanOf({ period: 'custom', from: '2026-01-15', to: '2026-06-30' }, 'UTC', now);
    expect(long.step).toBe('month');
    expect(long.dates).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
  });
  it('refuses days that are not a period', () => {
    expect(parseDay('2026-02-29')).toBeUndefined();
    expect(parseDay('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 });
    const custom = (from?: string, to?: string) => () => spanOf({ period: 'custom', from, to }, 'UTC', now);
    expect(custom('2026-12-01')).toThrow(PeriodError);
    expect(custom('2026-12-05', '2026-12-01')).toThrow(PeriodError);
    expect(custom('2015-01-01', '2026-12-01')).toThrow(PeriodError);
    expect(custom('2027-01-01', '2027-01-02')).toThrow(PeriodError);
  });
  it('compares with the same dates last year, 29 February with the 28th, or with nothing', () => {
    const leap = spanOf({ period: 'custom', from: '2024-02-29', to: '2024-02-29', compare: 'last-year' }, 'UTC', now);
    expect(leap.earlierDates).toEqual(['2023-02-28']);
    const alone = spanOf({ period: '7d', compare: 'none' }, 'UTC', now);
    expect(alone.earlier).toBeNull();
    expect(alone.earlierDates).toEqual([]);
  });
});
