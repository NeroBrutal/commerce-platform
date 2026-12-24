import type { Provider, Type } from '@nestjs/common';
import type { Permission } from '../access/permissions.js';
import type { Connector } from '../connectors/contracts.js';
import type { Database, StoreTx } from '../db/database.js';
import type { EventType, Subscription } from '../events/events.js';
import type { BreakdownDefinition, FigureDefinition, FilterDefinition } from '../figures/figures.js';
import type { ReportDefinition } from '../figures/reports.js';
import type { SummaryDefinition } from '../figures/summaries.js';
import type { SecretBox } from '../secrets.js';
import type { SettingField } from '../settings/fields.js';

type Text = Record<'en' | 'ar', string>;

/** The business areas modules are grouped under, in the order the dashboard shows them. */
export const AREAS = [
  'sales',
  'products',
  'customers',
  'marketing',
  'operations',
  'finance',
  'people',
  'service',
  'tools',
] as const;
export type Area = (typeof AREAS)[number];

/**
 * One module: a folder under modules/ with everything it needs.
 *
 *   module.ts      this definition
 *   public.ts      what other modules may use; nothing else in the folder is theirs to import
 *   server/        its tables, services and endpoints
 *   dashboard/     its screens
 *   migrations/    the SQL for its tables, run in name order
 *
 * Adding the folder adds the module. No other file changes.
 */
export interface ModuleDefinition {
  /** The same as the folder's name. */
  id: string;
  name: Text;
  summary: Text;
  area: Area;
  /** Modules this one uses. Switching this one on switches them on too. */
  requires?: string[];
  /** Whether a new store starts with it on. */
  onByDefault?: boolean;
  permissions?: Permission[];
  /**
   * What a store can set for this module. The dashboard makes the settings screen from it; the module reads the values
   * with `ModuleSettings`. Changing them needs `permission`, or `store.edit` when it is left out.
   */
  settings?: { fields: SettingField[]; permission?: string };
  /** Outside services this module brings: payment gateways, couriers, message services (see connectors/contracts.ts). */
  connectors?: Connector[];
  /**
   * Services a store makes for itself from a form, as many as it needs, each under its own name: "Our own drivers",
   * "Cash on delivery". Each is a service like those above; its `id` and `name` are the template's, and a store's
   * own copy gets an id and name of its own.
   */
  templates?: Connector[];
  controllers?: Type[];
  providers?: Provider[];
  subscriptions?: Subscription[];
  /** What can happen in this app that a store may act on, such as starting a routine: its events, named for people. */
  announces?: { event: EventType; label: Text }[];
  /**
   * Its headline numbers (sales, orders) and the totals it splits into parts (sales by product), worked out from its
   * own tables. They show on its screens and on Home with the earlier period beside them, and agents can ask for them.
   * See docs/figures.md.
   */
  figures?: FigureDefinition[];
  breakdowns?: BreakdownDefinition[];
  /** What figures can be narrowed by, such as the customer's country. Any module's figures may accept them. */
  filters?: FilterDefinition[];
  /** Tables of its numbers grouped by date or anything else, with the records behind each row. See docs/reports.md. */
  reports?: ReportDefinition[];
  /**
   * Sums of its records by day, kept up to date by the worker, which its figures and reports read for the days that
   * are over. See docs/summaries.md.
   */
  summaries?: SummaryDefinition[];
  /** Work the worker does again and again, across every store, such as running what is due. */
  tasks?: Task[];
  /**
   * Readies a store for this module when it is switched on, and when a store starts with it on, after the modules it
   * requires: the accounting app makes the store's chart of accounts. It runs again each time the app is switched back
   * on, so it leaves alone what is already there.
   */
  setUp?: (tx: StoreTx) => Promise<void>;
  /** Fills the demo store, after the modules it requires have filled theirs. `get` gives a running service. */
  demo?: (tx: StoreTx, get: <T>(service: Type<T>) => T) => Promise<void>;
}

/**
 * Work the worker starts every `seconds`, unless its last start has not finished. Several workers may run it at once,
 * so it claims each piece of work, in its store and checking it is still to do, before doing it.
 */
export interface Task {
  /** Unique, such as `ai.routines`. */
  name: string;
  seconds: number;
  run(tools: TaskTools): Promise<void>;
}

/** What a task is given. */
export interface TaskTools {
  /** Work inside one store, as the API does. */
  db: Database;
  /** Finds work across stores: only what the worker's own policies show it (see a module's migrations). */
  everyStore: Database;
  secrets: SecretBox;
  /** The API, for work done through it as an agent would, such as a routine's calls. */
  apiUrl: string;
}

export const defineModule = (definition: ModuleDefinition): ModuleDefinition => definition;
