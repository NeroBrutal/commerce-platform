import { MOVE_FILES, storeModules, type Database, type ModuleCatalog, type StoreStorage } from '@commerce/core';
import { eq } from 'drizzle-orm';
import type { EventJob } from './relay.js';

/**
 * Runs one job: the platform's own work, a summary's changed days, or an app's subscription inside its store, unless
 * the store has that app switched off.
 */
export async function handleEvent(
  db: Database,
  modules: ModuleCatalog,
  files: Pick<StoreStorage, 'moveAll'>,
  job: EventJob,
): Promise<void> {
  if (job.subscription === MOVE_FILES) {
    await files.moveAll(job.storeId);
    return;
  }
  // A summary's days are marked whether or not its app is on: the records changed either way.
  const touch = modules.summaryTouches.find((each) => each.name === job.subscription);
  if (touch) {
    const cause = {
      eventId: job.eventId ?? '',
      type: job.type ?? touch.event.type,
      agentKeyId: job.agentKeyId ?? null,
    };
    await db.inStore(job.storeId, (tx) => touch.handle(tx, job.payload, cause));
    return;
  }
  const module = modules.all.find((each) => each.subscriptions?.some((s) => s.name === job.subscription));
  const subscription = module?.subscriptions?.find((s) => s.name === job.subscription);
  if (!module || !subscription) return; // The module was uninstalled after the event.
  await db.inStore(job.storeId, async (tx) => {
    const [state] = await tx
      .select({ enabled: storeModules.enabled })
      .from(storeModules)
      .where(eq(storeModules.module, module.id));
    if (state?.enabled) {
      await subscription.handle(tx, job.payload, {
        eventId: job.eventId ?? '',
        type: job.type ?? subscription.event.type,
        agentKeyId: job.agentKeyId ?? null,
      });
    }
  });
}
