import { z } from 'zod';

/** Lists are read in pages by cursor: the last id seen, never a page number, so nothing is skipped or shown twice. */
export const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  after: z.uuid().optional(),
});
export type ListQuery = z.output<typeof listQuery>;

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

/** Read one row more than the page needs, and hand them here: the extra one tells whether there is a next page. */
export function page<T extends { id: string }>(rows: T[], limit: number): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
}

/** A person's search words as an ILIKE pattern, with % and _ meaning themselves. */
export const contains = (search: string) => `%${search.replace(/[\\%_]/g, '\\$&')}%`;
