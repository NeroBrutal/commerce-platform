import type { ModuleDashboard } from '@commerce/ui';

const found = import.meta.glob<ModuleDashboard>('../../../../modules/*/dashboard/index.tsx', {
  eager: true,
  import: 'default',
});

/** Every module's screens, by the module's id. A new folder under modules/ is picked up by itself. */
export const dashboards: Record<string, ModuleDashboard> = Object.fromEntries(
  Object.entries(found).map(([file, dashboard]) => [file.split('/').at(-3)!, dashboard]),
);
