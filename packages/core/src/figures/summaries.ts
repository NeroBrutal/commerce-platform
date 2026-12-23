import { and, eq, gte, lt, sql, type SQLWrapper } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import type { Database, StoreTx } from '../db/database.js';
import { summaryChanges, summaryStates } from '../db/schema.js';
import type { EventType, Subscription } from '../events/events.js';
import type { ModuleCatalog } from '../modules/catalog.js';
import { dateIn, label, parseDay, shift, startOf, type Window } from './periods.js';

/**
 * Days on a store's clock, written as "2026-12-01": from `from` up to `to`, which is left out. `start` and `end` are the
 * moments the first begins and `to` begins.
 */
export interface Days {
  from: string;
  to: string;
  zone: string;
  start: Date;
  end: Date;
}

/** A summary's table: one row per store, day and whatever else it is kept by. */
export type SummaryTable = PgTable & { storeId: AnyPgColumn; day: AnyPgColumn };

/** A change that alters days already summarised: an event, and the moments of the records it changed. */
export interface SummaryTouch {
  event: EventType;
  at(tx: StoreTx, payload: Record<string, unknown>): Promise<Date[]>;
}

/**
 * Sums of a module's records, one row per day on the store's clock, kept up to date by the worker, so figures over
 * years read thousands of rows instead of millions (docs/summaries.md). Figures read the summary for the days it holds
 * and the records for the rest, today included, so what they show is the same either way.
 */
export interface SummaryDefinition {
  /** Unique in the module, such as `orders`. Everywhere else `<module>.<id>`. */
  id: string;
  table: SummaryTable;
  /**
   * The rows the days should have, worked out from the records: a select whose fields are the table's columns, in the
   * table's order, `store_id` and `day` included.
   */
  rows(days: Days, tx: StoreTx): SQLWrapper;
  /** The events that change records of days already summarised. Each such day is worked out again. */
  touches?: SummaryTouch[];
}

export const defineSummary = (summary: SummaryDefinition) => summary;

/** A change of records, by an event: `at` gives the moments of the records it changed, read after the change. */
export function touch<S extends z.ZodObject>(
  event: EventType<S>,
  at: (tx: StoreTx, payload: z.output<S>) => Promise<Date[]>,
): SummaryTouch {
  return { event, at: (tx, payload) => at(tx, event.payload.parse(payload)) };
}

/** The first day a whole build covers: every record is later. */
const FIRST = '1970-01-01';
/** How many of the last days the nightly check compares with the records. */
export const CHECK_DAYS = 7;

export function daysOf(from: string, to: string, zone: string): Days {
  return { from, to, zone, start: startOf(parseDay(from)!, zone), end: startOf(parseDay(to)!, zone) };
}

const dayAfter = (day: string) => label(shift(parseDay(day)!, { days: 1 }), 'day');
const today = (at: Date, zone: string) => label(dateIn(at, zone), 'day');

/**
 * Splits a window into the whole days the summary holds and the rest, which is read from the records: today, the part
 * of a day a window starts or ends in, and everything while the summary is not there or kept on another clock.
 */
export async function summarised(
  tx: StoreTx,
  summary: string,
  window: Window,
): Promise<{ days: Days | null; rest: Window[] }> {
  const [state] = await tx
    .select({ zone: summaryStates.zone, through: summaryStates.through })
    .from(summaryStates)
    .where(eq(summaryStates.summary, summary));
  if (!state?.through || state.zone !== window.zone) return { days: null, rest: [window] };
  let first = dateIn(window.from, window.zone);
  if (startOf(first, window.zone) < window.from) first = shift(first, { days: 1 });
  const from = label(first, 'day');
  // The days before the one the window ends in end by its end.
  const ends = today(window.to, window.zone);
  const to = ends < state.through ? ends : state.through;
  if (from >= to) return { days: null, rest: [window] };
  const days = daysOf(from, to, window.zone);
  const rest: Window[] = [];
  if (window.from < days.start) rest.push({ ...window, to: days.start });
  if (days.end < window.to) rest.push({ ...window, from: days.end });
  return { days, rest };
}

/**
 * Notes that records of these moments have changed, for the worker to work their days out again. Events do it through
 * a summary's `touches`; work that writes records without an event, such as an import, calls it itself.
 */
export async function summaryChanged(tx: StoreTx, summary: string, at: Date[]): Promise<void> {
  if (at.length === 0) return;
  // Shared, so a build that has taken the state row first finishes before this looks: see Summaries.round.
  const [state] = await tx.select().from(summaryStates).where(eq(summaryStates.summary, summary)).for('share');
  if (!state) return; // Not built yet: the build will read the records as they are.
  const days = [...new Set(at.map((moment) => today(moment, state.zone)))].filter(
    (day) => state.through === null || day < state.through,
  );
  if (days.length === 0) return; // Today and later are read from the records.
  await tx
    .insert(summaryChanges)
    .values(days.map((day) => ({ storeId: tx.storeId, summary, day })))
    .onConflictDoNothing();
}

/** The subscriptions that turn a summary's touches into changed days. */
export function touchSubscriptions(full: string, summary: SummaryDefinition): Subscription[] {
  return (summary.touches ?? []).map((change) => ({
    name: `summaries.${full}.${change.event.type}`,
    event: change.event,
    handle: async (tx, payload) => summaryChanged(tx, full, await change.at(tx, payload)),
  }));
}

type Log = Pick<Console, 'log' | 'warn' | 'error'>;

/**
 * Keeps every store's summaries: builds one that is not there or was kept on another clock, works changed days out
 * again, adds the days that have ended, and each night compares the last days with the records, fixing any that differ.
 *
 * The state row is the lock: each round takes it for update before reading the records, and marking a change takes it
 * for share, so a change is either seen by the round or marked after it.
 */
export class Summaries {
  constructor(
    private readonly db: Database,
    private readonly everyStore: Database,
    private readonly modules: ModuleCatalog,
    private readonly log: Log = console,
  ) {}

  /** One round over the stores whose summaries need work. */
  async round(now = new Date()): Promise<void> {
    const ids = [...this.modules.summaries.keys()];
    if (ids.length === 0) return;
    const list = sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    );
    const due = await this.everyStore.shared(async (tx) => {
      const result = await tx.execute<{ store_id: string; time_zone: string; summary: string }>(sql`
        select s.id as store_id, s.time_zone, k.summary
        from stores s
        cross join unnest(array[${list}]::text[]) as k(summary)
        left join summary_states st on st.store_id = s.id and st.summary = k.summary
        where st.store_id is null or st.through is null or st.zone <> s.time_zone
          or st.through < (${now.toISOString()}::timestamptz at time zone s.time_zone)::date
          or exists (select 1 from summary_changes c where c.store_id = s.id and c.summary = k.summary)
        order by s.id, k.summary`);
      return result.rows;
    });
    for (const each of due) {
      try {
        await this.keep(each.store_id, each.summary, each.time_zone, now);
      } catch (error) {
        // One store's trouble waits for the next round; the others go on.
        this.log.error(`summary ${each.summary} of store ${each.store_id}: ${(error as Error).stack ?? String(error)}`);
      }
    }
  }

  /** Brings one store's summary up to date. */
  async keep(storeId: string, summary: string, zone: string, now = new Date()): Promise<void> {
    const definition = this.modules.summaries.get(summary)?.summary;
    if (!definition) return;
    const until = today(now, zone);
    const rebuild = await this.db.inStore(storeId, async (tx) => {
      const [state] = await tx.select().from(summaryStates).where(eq(summaryStates.summary, summary)).for('update');
      if (state?.through && state.zone === zone) return false;
      // Mark it as being built, in its own step: from now on, changes are marked or seen by the build.
      await tx
        .insert(summaryStates)
        .values({ storeId, summary, zone, through: null })
        .onConflictDoUpdate({ target: [summaryStates.storeId, summaryStates.summary], set: { zone, through: null } });
      return true;
    });
    if (rebuild) {
      await this.db.inStore(storeId, async (tx) => {
        const [state] = await tx.select().from(summaryStates).where(eq(summaryStates.summary, summary)).for('update');
        // Another worker built it meanwhile, or the clock changed again: the next round looks again.
        if (!state || state.through || state.zone !== zone) return;
        await tx.delete(definition.table).where(eq(definition.table.storeId, storeId));
        await this.fill(tx, definition, daysOf(FIRST, until, zone));
        await tx.delete(summaryChanges).where(eq(summaryChanges.summary, summary));
        await tx.update(summaryStates).set({ through: until }).where(eq(summaryStates.summary, summary));
      });
      this.log.log(`summary ${summary} of store ${storeId}: built up to ${until} (${zone})`);
      return;
    }
    await this.db.inStore(storeId, async (tx) => {
      const [state] = await tx.select().from(summaryStates).where(eq(summaryStates.summary, summary)).for('update');
      if (!state?.through || state.zone !== zone) return;
      const through = state.through;
      const changed = await tx
        .select({ day: summaryChanges.day })
        .from(summaryChanges)
        .where(eq(summaryChanges.summary, summary));
      for (const { day } of changed) {
        if (day < through) await this.redo(tx, definition, daysOf(day, dayAfter(day), zone));
      }
      await tx.delete(summaryChanges).where(eq(summaryChanges.summary, summary));
      if (through >= until) return;
      // The nightly check: the last days kept, compared with the records. A day that differs is fixed and said.
      const checked = label(shift(parseDay(through)!, { days: -CHECK_DAYS }), 'day');
      for (const day of await this.differing(tx, definition, daysOf(checked, through, zone))) {
        await this.redo(tx, definition, daysOf(day, dayAfter(day), zone));
        this.log.warn(`summary ${summary} of store ${storeId}: ${day} differed from the records and was fixed`);
      }
      await this.redo(tx, definition, daysOf(through, until, zone));
      await tx.update(summaryStates).set({ through: until }).where(eq(summaryStates.summary, summary));
    });
  }

  /** The days whose rows differ from what the records say now. */
  async differing(tx: StoreTx, definition: SummaryDefinition, days: Days): Promise<string[]> {
    const table = definition.table;
    const kept = tx
      .select()
      .from(table)
      .where(and(eq(table.storeId, tx.storeId), gte(table.day, days.from), lt(table.day, days.to)));
    const fresh = definition.rows(days, tx);
    const result = await tx.execute<{ day: string }>(sql`
      select distinct differ.day::text as day from (
        ((${kept}) except all (${fresh})) union all ((${fresh}) except all (${kept}))
      ) as differ order by 1`);
    return result.rows.map((row) => row.day);
  }

  private async redo(tx: StoreTx, definition: SummaryDefinition, days: Days): Promise<void> {
    const table = definition.table;
    await tx.delete(table).where(and(eq(table.storeId, tx.storeId), gte(table.day, days.from), lt(table.day, days.to)));
    await this.fill(tx, definition, days);
  }

  private async fill(tx: StoreTx, definition: SummaryDefinition, days: Days): Promise<void> {
    // The insert checks that the select's fields are the table's columns, in order.
    await tx.insert(definition.table).select(definition.rows(days, tx) as never);
  }
}
