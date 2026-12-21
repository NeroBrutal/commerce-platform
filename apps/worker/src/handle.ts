import { storeModules, type Database, type ModuleCatalog } from '@commerce/core';
import { eq } from 'drizzle-orm';
import type { EventJob } from './relay.js';

/** Runs one subscription inside its store, unless the store has that module switched off. */
export async function handleEvent(db: Database, modules: ModuleCatalog, job: EventJob): Promise<void> {
  const module = modules.all.find((each) => each.subscriptions?.some((s) => s.name === job.subscription));
  const subscription = module?.subscriptions?.find((s) => s.name === job.subscription);
  if (!module || !subscription) return; // The module was uninstalled after the event.
  await db.inStore(job.storeId, async (tx) => {
    const [state] = await tx
      .select({ enabled: storeModules.enabled })
      .from(storeModules)
      .where(eq(storeModules.module, module.id));
    if (state?.enabled) await subscription.handle(tx, job.payload);
  });
}
