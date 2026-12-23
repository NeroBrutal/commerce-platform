import { describe, expect, it } from 'vitest';
import type { StoreTx } from '../../packages/core/src/db/database.js';
import { spanOf, type Window } from '../../packages/core/src/figures/periods.js';
import { daysOf, summarised } from '../../packages/core/src/figures/summaries.js';

/** A transaction that knows only how far one summary is kept. */
const keptTo = (state: { zone: string; through: string | null } | undefined) =>
  ({
    select: () => ({ from: () => ({ where: () => Promise.resolve(state ? [state] : []) }) }),
  }) as unknown as StoreTx;

const LONDON = 'Europe/London';
const window = (from: string, to: string, zone = LONDON): Window => ({
  from: new Date(from),
  to: new Date(to),
  zone,
  step: 'day',
  filters: {},
});

describe('summarised', () => {
  it('reads whole days from the summary and today from the records', async () => {
    // 7 days in London up to the middle of 23 December: the clocks are an hour behind summer time there.
    const span = spanOf('7d', LONDON, new Date('2026-12-23T12:00:00Z'));
    const { days, rest } = await summarised(keptTo({ zone: LONDON, through: '2026-12-23' }), 'sales.orders', span.now);
    expect(days).toMatchObject({ from: '2026-12-17', to: '2026-12-23' });
    expect(days!.start.toISOString()).toBe('2026-12-17T00:00:00.000Z');
    expect(rest.map((each) => [each.from.toISOString(), each.to.toISOString()])).toEqual([
      ['2026-12-23T00:00:00.000Z', '2026-12-23T12:00:00.000Z'],
    ]);
  });

  it('starts and ends days on the store’s clock, on the nights the clocks change', async () => {
    // British summer time began at 01:00 UTC on 29 March 2026: that day has 23 hours.
    const spring = daysOf('2026-03-29', '2026-03-30', LONDON);
    expect([spring.start.toISOString(), spring.end.toISOString()]).toEqual([
      '2026-03-29T00:00:00.000Z',
      '2026-03-29T23:00:00.000Z',
    ]);
    const { days, rest } = await summarised(
      keptTo({ zone: LONDON, through: '2026-04-30' }),
      'sales.orders',
      window('2026-03-28T00:00:00Z', '2026-03-31T23:00:00Z'),
    );
    expect(days).toMatchObject({ from: '2026-03-28', to: '2026-04-01' });
    expect(rest).toEqual([]);
  });

  it('leaves the part of a day a window starts or ends in, and the days not yet kept, to the records', async () => {
    const { days, rest } = await summarised(
      keptTo({ zone: LONDON, through: '2026-12-10' }),
      'sales.orders',
      window('2026-12-01T09:30:00Z', '2026-12-20T00:00:00Z'),
    );
    expect(days).toMatchObject({ from: '2026-12-02', to: '2026-12-10' });
    expect(rest.map((each) => [each.from.toISOString(), each.to.toISOString()])).toEqual([
      ['2026-12-01T09:30:00.000Z', '2026-12-02T00:00:00.000Z'],
      ['2026-12-10T00:00:00.000Z', '2026-12-20T00:00:00.000Z'],
    ]);
  });

  it('reads only the records while a summary is missing, being built, or kept on another clock', async () => {
    const asked = window('2026-12-01T00:00:00Z', '2026-12-20T00:00:00Z');
    for (const state of [undefined, { zone: LONDON, through: null }, { zone: 'Asia/Dubai', through: '2026-12-23' }]) {
      expect(await summarised(keptTo(state), 'sales.orders', asked)).toEqual({ days: null, rest: [asked] });
    }
    // A window inside one day has no whole day to read.
    const hours = window('2026-12-05T08:00:00Z', '2026-12-05T20:00:00Z');
    expect(await summarised(keptTo({ zone: LONDON, through: '2026-12-23' }), 'sales.orders', hours)).toEqual({
      days: null,
      rest: [hours],
    });
  });
});
