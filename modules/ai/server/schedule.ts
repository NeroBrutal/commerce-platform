/** When a routine runs, in its own time zone. Weekdays count from 0, Sunday. */
export type Schedule =
  | { trigger: 'hour'; minute: number }
  | { trigger: 'day'; time: string }
  | { trigger: 'week'; time: string; weekdays: number[] };

const MINUTE = 60_000;
const formats = new Map<string, Intl.DateTimeFormat>();

/** Whether the browser and the server both know this time zone, such as `Asia/Dubai`. */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The wall clock in a time zone at an instant. */
export function wallClock(at: number, zone: string) {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    formats.set(zone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, Number(part.value)]));
  return {
    year: parts['year']!,
    month: parts['month']!,
    day: parts['day']!,
    hour: parts['hour']!,
    minute: parts['minute']!,
  };
}

/** The instant a wall-clock time happens in a time zone. A time skipped by a clock change happens just after it. */
function instantOf(year: number, month: number, day: number, hour: number, minute: number, zone: string): number {
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (at: number) => {
    const wall = wallClock(at, zone);
    return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) - at;
  };
  const first = asUtc - offsetAt(asUtc);
  return asUtc - offsetAt(first);
}

/** The next time a schedule comes round, after `after`. */
export function nextTime(schedule: Schedule, zone: string, after: Date): Date {
  const from = Math.floor(after.getTime() / MINUTE) * MINUTE;
  if (schedule.trigger === 'hour') {
    // Every minute of the next hour, in the time zone: a zone may be a half or quarter hour off.
    for (let step = 1; step <= 60; step++) {
      const at = from + step * MINUTE;
      if (wallClock(at, zone).minute === schedule.minute) return new Date(at);
    }
    return new Date(from + 60 * MINUTE);
  }
  const [hour, minute] = schedule.time.split(':').map(Number) as [number, number];
  const today = wallClock(from, zone);
  for (let days = 0; days <= 8; days++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + days));
    if (schedule.trigger === 'week' && !schedule.weekdays.includes(date.getUTCDay())) continue;
    const at = instantOf(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour, minute, zone);
    if (at > after.getTime()) return new Date(at);
  }
  throw new Error('A schedule with no day to run on');
}
