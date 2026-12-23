import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { StoreTx } from '../db/database.js';
import type { Window } from './periods.js';

type Text = Record<'en' | 'ar', string>;

/** What a figure's numbers are. Money is in the smallest unit of the store's currency. A percent is a share: 0.25. */
export type FigureMeasure = 'money' | 'number' | 'percent';

/**
 * A headline number a module offers: sales, orders, new customers. The dashboard shows it with the earlier period
 * beside it, Home and dashboards can pick it, and agents can ask for it.
 */
export interface FigureDefinition {
  /** Unique in the module, such as `sales`. Everywhere else it is `<module>.<id>`: `sales.sales`. */
  id: string;
  label: Text;
  /** One line on what it counts, for people and agents. */
  about: Text;
  measure: FigureMeasure;
  /** Whether a rise is good news (sales) or bad (returns). Default: up. */
  goodWhen?: 'up' | 'down' | 'either';
  /** Who may see it. */
  permission: string;
  /**
   * `period` (the default) is worked out over the chosen dates and compared with the earlier period. `now` is how
   * things stand at this moment, such as orders waiting, with no earlier value and no chart.
   */
  kind?: 'period' | 'now';
  /** Its value over a window (a `now` figure is asked with the window ending now). Null when it has none, such as an average of nothing. */
  value(tx: StoreTx, window: Window): Promise<number | null>;
  /**
   * Its value for each day or month of the window, keyed by the point's date ("2026-12-01", or "2026-12" by month);
   * see `pointOf`. A point left out has nothing in it. Without this, the figure has no chart.
   */
  points?(tx: StoreTx, window: Window): Promise<Map<string, number>>;
  /** Whether a point left out means zero (a count) or nothing to show (an average). Default: zero. */
  missing?: 'zero' | 'none';
}

/** A total split into parts a module offers: sales by product, by country. Biggest first. */
export interface BreakdownDefinition {
  id: string;
  label: Text;
  about: Text;
  measure: FigureMeasure;
  permission: string;
  /** The biggest `limit` parts over the window, biggest first. A name in each language it has. */
  parts(tx: StoreTx, window: Window, limit: number): Promise<{ key: string; name: Partial<Text>; value: number }[]>;
  /** The whole over the window, so what the biggest parts leave out can be shown as the rest. */
  total(tx: StoreTx, window: Window): Promise<number>;
}

export const defineFigure = (figure: FigureDefinition) => figure;
export const defineBreakdown = (breakdown: BreakdownDefinition) => breakdown;

/** The point a moment falls on, in the store's time zone: `GROUP BY` it in `points`. */
export const pointOf = (column: AnyPgColumn | SQL, window: Window) =>
  sql<string>`to_char(date_trunc(${window.step}, ${column} AT TIME ZONE ${window.zone}), ${window.step === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD'})`;

/** Rows of a point and a number, as `points` returns them. Sums from the database come as text; they become numbers. */
export const byPoint = (rows: { point: string; value: unknown }[]) =>
  new Map(rows.map((row) => [row.point, Number(row.value ?? 0)]));
