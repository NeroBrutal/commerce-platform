import type { Provider, Type } from '@nestjs/common';
import type { Permission } from '../access/permissions.js';
import type { Connector } from '../connectors/contracts.js';
import type { StoreTx } from '../db/database.js';
import type { Subscription } from '../events/events.js';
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
  /** Fills the demo store, after the modules it requires have filled theirs. `get` gives a running service. */
  demo?: (tx: StoreTx, get: <T>(service: Type<T>) => T) => Promise<void>;
}

export const defineModule = (definition: ModuleDefinition): ModuleDefinition => definition;
