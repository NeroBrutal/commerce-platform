import type { Staff } from '../access/callers.js';
import type { Tx } from '../db/database.js';
import { auditLog } from '../db/schema.js';

interface Entry {
  storeId: string | null;
  action: string;
  /** What was changed, in words a person recognises: "Sea salt candle", "Order 1042". */
  subject: string;
  details?: Record<string, unknown>;
}

/** Records who changed what, in the same transaction as the change: both happen or neither does. */
export async function audit(
  tx: Tx,
  by: Pick<Staff, 'userId' | 'name' | 'agentKeyId' | 'approvedBy' | 'requestId' | 'throughAssistant'>,
  entry: Entry,
): Promise<void> {
  const details = {
    ...entry.details,
    ...(by.approvedBy ? { approvedBy: by.approvedBy } : {}),
    ...(by.throughAssistant ? { throughAssistant: true } : {}),
  };
  await tx.insert(auditLog).values({
    ...entry,
    details,
    actorId: by.userId,
    actorName: by.name,
    byAgent: !!by.agentKeyId,
    requestId: by.requestId ?? null,
  });
}

/** The fields that differ, as { field: { from, to } }, for an audit entry's details. */
export function changes<T extends object>(
  before: T,
  after: Partial<T>,
): Record<string, { from: unknown; to: unknown }> {
  const result: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, to] of Object.entries(after)) {
    const from = before[key as keyof T];
    if (to !== undefined && JSON.stringify(from) !== JSON.stringify(to)) result[key] = { from, to };
  }
  return result;
}
