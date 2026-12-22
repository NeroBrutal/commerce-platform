import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Text } from './format.js';

export interface Screen {
  /** Its address inside a store, such as "/orders". Everything below it belongs to the screen too. */
  path: string;
  label: Text;
  icon: LucideIcon;
  /** People without it do not see the screen. The API checks it again. */
  permission: string;
  /** `rest` is what follows the address: "/orders/123" gives ["123"]. */
  component: ComponentType<{ rest: string[] }>;
}

export interface ModuleDashboard {
  screens: Screen[];
  /** Shown on the store's home. */
  home?: { permission: string; component: ComponentType };
  /** What its audit actions mean, for the activity page: { 'order.moved': … }. */
  activity?: Record<string, Text>;
  /**
   * Its uses of library pictures, for the "Pictures & files" screen: the screen that shows each one (from the use's
   * subject, such as "product:<id>") and what its places are called.
   */
  media?: { link: (subject: string) => string | undefined; places: Record<string, Text> };
  /**
   * Shown in a corner of every screen while the app is on, such as the assistant's bubble. It is given the screens this
   * person can open, to link to them.
   */
  corner?: { permission: string; component: ComponentType<{ screens: ScreenLink[] }> };
}

/** A screen as a link: its address and its name. */
export type ScreenLink = Pick<Screen, 'path' | 'label'>;

/** A module's side of the dashboard: the default export of its dashboard/index.tsx. */
export const defineDashboard = (dashboard: ModuleDashboard): ModuleDashboard => dashboard;
