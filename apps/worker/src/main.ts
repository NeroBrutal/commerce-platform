import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  Connectors,
  Database,
  Figures,
  loadModules,
  MediaLibrary,
  OutsideCalls,
  readConfig,
  ReportSender,
  Reports,
  SecretBox,
  SettingsStore,
  StoresService,
  storageConfig,
  storageFrom,
  StoreStorage,
  Summaries,
  type TaskTools,
} from '@commerce/core';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { handleEvent } from './handle.js';
import { Tasks } from './tasks.js';
import { forgetOldAgentCalls, forgetOldEvents, relayEvents, type EventJob } from './relay.js';

const config = readConfig(
  storageConfig.extend({
    DATABASE_URL: z.url(),
    DATABASE_WORKER_URL: z.url(),
    REDIS_URL: z.url(),
    /** To open a store's own storage keys, when it moves its files. The API's. */
    ENCRYPTION_KEY: z.string().min(1),
    OUTSIDE_CALLS_ALLOW_LOCAL: z.stringbool().default(false),
    /** The API on the inside network: tasks such as routines work through it, as an agent would. */
    API_INTERNAL_URL: z.url(),
    /** The dashboard as people open it, for the link in a report sent to them. */
    DASHBOARD_URL: z.url(),
    /** Touched after every round, so the container's health check can tell a stuck worker from a quiet one. */
    HEARTBEAT_FILE: z.string().default('/tmp/worker-alive'),
  }),
);

const modules = await loadModules(join(fileURLToPath(new URL('../../../modules', import.meta.url)), 'dist'));
const db = new Database(config.DATABASE_URL);
const everyStore = new Database(config.DATABASE_WORKER_URL, { max: 2 });
// Moves a store's files when it changes where it keeps them: through its own store's rows only, like the API.
const box = new SecretBox(config.ENCRYPTION_KEY);
const settings = new SettingsStore(box);
const outside = new OutsideCalls({ allowLocal: config.OUTSIDE_CALLS_ALLOW_LOCAL });
const files = new StoreStorage(db, storageFrom(config), settings, outside);
// Reports sent on a schedule: worked out and sent with the API's own rules, through the store's message services.
const library = new MediaLibrary(db, files);
const figures = new Figures(db, modules);
const reports = new Reports(db, modules, figures, undefined, library);
const connectors = new Connectors(db, modules, new StoresService(db, modules, library), settings, box, outside, files);
const sender = new ReportSender({
  db,
  everyStore,
  modules,
  figures,
  reports,
  connectors,
  dashboardUrl: config.DASHBOARD_URL,
});
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const tools: TaskTools = {
  db,
  everyStore,
  secrets: new SecretBox(config.ENCRYPTION_KEY),
  apiUrl: config.API_INTERNAL_URL.replace(/\/$/, ''),
};
const summaries = new Summaries(db, everyStore, modules);
const tasks = new Tasks([
  ...modules.all.flatMap((module) => module.tasks ?? []),
  // Summaries of records by day: built, kept up to date and checked each night (docs/summaries.md).
  { name: 'core.summaries', seconds: 15, run: () => summaries.round() },
]);

const queue = new Queue<EventJob>('events', {
  connection,
  defaultJobOptions: {
    attempts: 8,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { age: 24 * 60 * 60 },
    removeOnFail: { age: 14 * 24 * 60 * 60 },
  },
});
const worker = new Worker<EventJob>('events', (job) => handleEvent(db, modules, files, job.data), {
  connection,
  concurrency: 5,
});
worker.on('failed', (job, error) => {
  console.error(`${job?.data.subscription} failed (attempt ${job?.attemptsMade}): ${error.stack}`);
});
worker.on('error', (error) => console.error(`queue: ${error.message}`));

let running = true;
const stop = () => (running = false);
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
console.log('Worker ready');

let cleanedAt = 0;
let reportsAt = 0;
while (running) {
  try {
    const sent = await relayEvents(everyStore, queue, modules);
    tasks.startDue(tools);
    if (Date.now() - reportsAt > 10 * 1000) {
      reportsAt = Date.now();
      await sender.round();
    }
    if (Date.now() - cleanedAt > 60 * 60 * 1000) {
      await forgetOldEvents(everyStore);
      await forgetOldAgentCalls(everyStore);
      await sender.forgetOld();
      cleanedAt = Date.now();
    }
    await writeFile(config.HEARTBEAT_FILE, String(Date.now()));
    if (sent === 0) await wait(1000);
  } catch (error) {
    // The database or Redis is away for a moment: the events wait where they are.
    console.error(`relay: ${(error as Error).message}`);
    await wait(5000);
  }
}
await tasks.finish();
await worker.close();
await queue.close();
await connection.quit();
await Promise.all([db.close(), everyStore.close()]);
