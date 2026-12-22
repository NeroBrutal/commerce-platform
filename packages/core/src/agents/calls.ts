import { and, eq, lt, sql } from 'drizzle-orm';
import type { StoreTx } from '../db/database.js';
import { agentKeyCalls } from '../db/schema.js';
import { AppError } from '../errors.js';

const HOUR = 3_600_000;

/**
 * Counts one call with a key, in the clock hour it falls in, and refuses it once the key has made its calls for the
 * hour. A refused call is not counted. Counted in the database, so every API instance sees the same number.
 */
export async function countCall(tx: StoreTx, key: { id: string; callsPerHour: number }): Promise<void> {
  const hour = new Date(Math.floor(Date.now() / HOUR) * HOUR);
  const [row] = await tx
    .insert(agentKeyCalls)
    .values({ storeId: tx.storeId, keyId: key.id, hour, calls: 1 })
    .onConflictDoUpdate({
      target: [agentKeyCalls.keyId, agentKeyCalls.hour],
      set: { calls: sql`${agentKeyCalls.calls} + 1` },
    })
    .returning({ calls: agentKeyCalls.calls });
  // The first call of an hour clears the hours before it: only the current one is ever read.
  if (row!.calls === 1) {
    await tx.delete(agentKeyCalls).where(and(eq(agentKeyCalls.keyId, key.id), lt(agentKeyCalls.hour, hour)));
  }
  if (row!.calls > key.callsPerHour) {
    throw new AppError(
      429,
      'TOO_MANY_CALLS',
      `This key may make ${key.callsPerHour} calls an hour. It can call again after ${new Date(hour.getTime() + HOUR).toISOString()}.`,
    );
  }
}
