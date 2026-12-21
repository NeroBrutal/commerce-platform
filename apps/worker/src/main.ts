import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Database, loadModules, readConfig } from '@commerce/core';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { handleEvent } from './handle.js';
import { forgetOldEvents, relayEvents, type EventJob } from './relay.js';

const config = readConfig(
  z.object({
    DATABASE_URL: z.url(),
    DATABASE_WORKER_URL: z.url(),
    REDIS_URL: z.url(),
    /** Touched after every round, so the container's health check can tell a stuck worker from a quiet one. */
    HEARTBEAT_FILE: z.string().default('/tmp/worker-alive'),
  }),
);

const modules = await loadModules(join(fileURLToPath(new URL('../../../modules', import.meta.url)), 'dist'));
const db = new Database(config.DATABASE_URL);
const everyStore = new Database(config.DATABASE_WORKER_URL, { max: 2 });
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

const queue = new Queue<EventJob>('events', {
  connection,
  defaultJobOptions: {
    attempts: 8,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { age: 24 * 60 * 60 },
    removeOnFail: { age: 14 * 24 * 60 * 60 },
  },
});
const worker = new Worker<EventJob>('events', (job) => handleEvent(db, modules, job.data), {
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
while (running) {
  try {
    const sent = await relayEvents(everyStore, queue, modules);
    if (Date.now() - cleanedAt > 60 * 60 * 1000) {
      await forgetOldEvents(everyStore);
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
await worker.close();
await queue.close();
await connection.quit();
await Promise.all([db.close(), everyStore.close()]);
