import { describe, expect, it } from 'vitest';
import { task } from '../../modules/ai/server/routine-runner.js';
import { isTimeZone, nextTime } from '../../modules/ai/server/schedule.js';

const at = (iso: string) => new Date(iso);

describe('when a routine runs next', () => {
  it('runs daily at its time in its own time zone', () => {
    // 08:00 in Dubai (UTC+4) is 04:00 UTC: later today, or tomorrow once it has passed.
    expect(nextTime({ trigger: 'day', time: '08:00' }, 'Asia/Dubai', at('2026-12-23T01:00:00Z'))).toEqual(
      at('2026-12-23T04:00:00Z'),
    );
    expect(nextTime({ trigger: 'day', time: '08:00' }, 'Asia/Dubai', at('2026-12-23T04:00:00Z'))).toEqual(
      at('2026-12-24T04:00:00Z'),
    );
    // Late in the evening in UTC is already the next day in Dubai.
    expect(nextTime({ trigger: 'day', time: '08:00' }, 'Asia/Dubai', at('2026-12-23T22:00:00Z'))).toEqual(
      at('2026-12-24T04:00:00Z'),
    );
  });

  it('runs hourly at its minute, even in a zone half an hour off', () => {
    expect(nextTime({ trigger: 'hour', minute: 15 }, 'UTC', at('2026-12-23T10:20:00Z'))).toEqual(
      at('2026-12-23T11:15:00Z'),
    );
    expect(nextTime({ trigger: 'hour', minute: 15 }, 'UTC', at('2026-12-23T10:14:59Z'))).toEqual(
      at('2026-12-23T10:15:00Z'),
    );
    // India is UTC+5:30: a quarter past there is a quarter to in UTC.
    expect(nextTime({ trigger: 'hour', minute: 15 }, 'Asia/Kolkata', at('2026-12-23T10:20:00Z'))).toEqual(
      at('2026-12-23T10:45:00Z'),
    );
  });

  it('runs weekly on its days only', () => {
    // 2026-12-23 is a Wednesday. Sunday is 0.
    const schedule = { trigger: 'week' as const, time: '09:30', weekdays: [0, 4] };
    expect(nextTime(schedule, 'UTC', at('2026-12-23T12:00:00Z'))).toEqual(at('2026-12-24T09:30:00Z'));
    expect(nextTime(schedule, 'UTC', at('2026-12-24T09:30:00Z'))).toEqual(at('2026-12-27T09:30:00Z'));
  });

  it('keeps to the wall clock through a clock change', () => {
    // London goes from UTC to UTC+1 on 2026-03-29: 08:00 there moves from 08:00 to 07:00 UTC.
    expect(nextTime({ trigger: 'day', time: '08:00' }, 'Europe/London', at('2026-03-28T09:00:00Z'))).toEqual(
      at('2026-03-29T07:00:00Z'),
    );
    // 01:30 does not happen that night: it runs just after the change instead of being skipped.
    const skipped = nextTime({ trigger: 'day', time: '01:30' }, 'Europe/London', at('2026-03-28T12:00:00Z'));
    expect(skipped.getTime()).toBeGreaterThan(at('2026-03-29T00:59:00Z').getTime());
    expect(skipped.getTime()).toBeLessThanOrEqual(at('2026-03-29T01:30:00Z').getTime());
  });

  it('knows a time zone from a made-up one', () => {
    expect(isTimeZone('Asia/Dubai')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('what a run is told', () => {
  const instructions = 'List the new orders.';

  it('says why it runs', () => {
    expect(task(instructions, { reason: 'schedule', startedBy: null, events: [], eventCount: 0 })).toBe(
      "The routine's instructions:\nList the new orders.\n\nIt runs on its schedule.",
    );
    expect(task(instructions, { reason: 'now', startedBy: 'Sara', events: [], eventCount: 0 })).toContain(
      'Sara started it by hand',
    );
  });

  it('lists the events it answers, by their ids, and says when there were more', () => {
    const events = [{ id: 'e1', type: 'order.placed', payload: { orderId: 'o1', customerId: 'c1' } }];
    expect(task(instructions, { reason: 'event', startedBy: null, events, eventCount: 1 })).toContain(
      'because of this event, ids only: look up what you need.\n- order.placed {"orderId":"o1","customerId":"c1"}',
    );
    expect(task(instructions, { reason: 'event', startedBy: null, events, eventCount: 30 })).toContain(
      'these events (30 in all, the first 1 listed)',
    );
  });
});
