import { Redis } from 'ioredis';
import { settings } from './settings.js';

let client: Redis | undefined;

export function redis(): Redis {
  if (!client) {
    client = new Redis(settings().REDIS_URL, { maxRetriesPerRequest: 2 });
    client.on('error', (error: Error) => console.error('Redis:', error.message));
  }
  return client;
}
