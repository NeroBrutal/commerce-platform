import { Controller, Delete, Get, Inject, Injectable, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, count, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { audit } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { media, mediaUses } from '../db/schema.js';
import { conflict, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { contains, listQuery, page, pageOf } from '../http/lists.js';
import { Storage } from './storage.js';

type Row = typeof media.$inferSelect;

/** The widths every picture is kept in: thumbnails, lists, and a product's own page. */
export const PICTURE_WIDTHS = [160, 480, 1200] as const;

/** Where a file is used: an app (or `core`), the thing in its words, the place on it, and that thing's name. */
export interface MediaUse {
  owner: string;
  subject: string;
  place: string;
  label: string;
}

export const pictureView = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  /** Each width's address, smallest first. */
  sizes: z.array(z.object({ width: z.number(), url: z.string() })),
});
export type PictureView = z.output<typeof pictureView>;

export const mediaView = pictureView.extend({
  kind: z.enum(['picture']),
  contentType: z.string(),
  bytes: z.number(),
  uploadedBy: z.string(),
  createdAt: z.date(),
  /** How many places use it. It can be deleted only at 0. */
  uses: z.number(),
});
export const mediaDetail = mediaView.extend({
  usedBy: z.array(z.object({ owner: z.string(), subject: z.string(), place: z.string(), label: z.string() })),
});
export const mediaQuery = listQuery.extend({ used: z.enum(['used', 'unused']).optional() });
const rename = z.object({ name: z.string().trim().min(1).max(200) });

/**
 * A store's media library: every picture and file it keeps, and where each is used. Apps record a use in the same
 * transaction as their own change (`use`, `release`), so the library always knows what a deletion would break, and
 * refuses it while anything uses the file.
 */
@Injectable()
export class MediaLibrary {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Storage) private readonly storage: Storage,
  ) {}

  /** Adds an uploaded file to the library, within the upload's transaction. */
  async add(tx: StoreTx, by: Staff, file: Omit<typeof media.$inferInsert, 'storeId' | 'uploadedBy' | 'id'>) {
    const [row] = await tx
      .insert(media)
      .values({ ...file, storeId: tx.storeId, uploadedBy: by.name })
      .returning();
    return row!;
  }

  /** A picture with the address of each width. */
  picture(row: Row): PictureView {
    return {
      id: row.id,
      key: row.key,
      name: row.name,
      width: row.width,
      height: row.height,
      sizes: PICTURE_WIDTHS.map((width) => ({ width, url: this.storage.publicUrl(`${row.key}/${width}.webp`) })),
    };
  }

  /** The store's pictures with these ids, for showing them next to what uses them. Missing ids are left out. */
  async pictures(tx: StoreTx, ids: readonly (string | null)[]): Promise<Map<string, PictureView>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (wanted.length === 0) return new Map();
    const rows = await tx.select().from(media).where(inArray(media.id, wanted));
    return new Map(rows.map((row) => [row.id, this.picture(row)]));
  }

  /**
   * Records that something uses a picture, in place of what it used there before. Undefined when the store has no
   * such picture, for the caller to say which field is wrong.
   */
  async use(tx: StoreTx, mediaId: string, where: MediaUse): Promise<PictureView | undefined> {
    const [row] = await tx.select().from(media).where(eq(media.id, mediaId)).for('share');
    if (!row) return undefined;
    await this.release(tx, where);
    await tx.insert(mediaUses).values({ ...where, mediaId, storeId: tx.storeId });
    return this.picture(row);
  }

  /** The picture used at one place, if any. */
  async usedAt(tx: StoreTx, where: Omit<MediaUse, 'label'>): Promise<PictureView | undefined> {
    const [row] = await tx
      .select({ row: media })
      .from(mediaUses)
      .innerJoin(media, eq(media.id, mediaUses.mediaId))
      .where(
        and(eq(mediaUses.owner, where.owner), eq(mediaUses.subject, where.subject), eq(mediaUses.place, where.place)),
      );
    return row ? this.picture(row.row) : undefined;
  }

  /** Ends a use: the file stays in the library. Without `place`, every use by that subject ends. */
  async release(tx: StoreTx, where: Pick<MediaUse, 'owner' | 'subject'> & { place?: string }): Promise<void> {
    await tx
      .delete(mediaUses)
      .where(
        and(
          eq(mediaUses.owner, where.owner),
          eq(mediaUses.subject, where.subject),
          where.place ? eq(mediaUses.place, where.place) : undefined,
        ),
      );
  }

  /** Keeps the name shown for a subject's uses up to date, such as when a product is renamed. */
  async relabel(tx: StoreTx, where: Pick<MediaUse, 'owner' | 'subject'>, label: string): Promise<void> {
    await tx
      .update(mediaUses)
      .set({ label })
      .where(and(eq(mediaUses.owner, where.owner), eq(mediaUses.subject, where.subject)));
  }

  list(storeId: string, query: z.output<typeof mediaQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const uses = tx
        .select({ mediaId: mediaUses.mediaId, uses: count().as('uses') })
        .from(mediaUses)
        .groupBy(mediaUses.mediaId)
        .as('uses');
      const rows = await tx
        .select({ row: media, uses: sql<number>`coalesce(${uses.uses}, 0)::int` })
        .from(media)
        .leftJoin(uses, eq(uses.mediaId, media.id))
        .where(
          and(
            query.search ? sql`${media.name} ilike ${contains(query.search)}` : undefined,
            query.used === 'used' ? sql`${uses.uses} > 0` : undefined,
            query.used === 'unused' ? sql`${uses.uses} is null` : undefined,
            query.after ? lt(media.id, query.after) : undefined,
          ),
        )
        .orderBy(desc(media.id))
        .limit(query.limit + 1);
      const { items, nextCursor } = page(
        rows.map(({ row, uses }) => ({ ...row, uses })),
        query.limit,
      );
      return { items: items.map((item) => this.view(item, item.uses)), nextCursor };
    });
  }

  read(storeId: string, id: string) {
    return this.db.inStore(storeId, (tx) => this.detail(tx, id));
  }

  rename(by: Staff, id: string, name: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [before] = await tx.select().from(media).where(eq(media.id, id));
      if (!before) throw notFound('file');
      if (before.name !== name) {
        await tx.update(media).set({ name }).where(eq(media.id, id));
        await audit(tx, by, {
          storeId: by.storeId,
          action: 'media.renamed',
          subject: name,
          details: { name: { from: before.name, to: name } },
        });
      }
      return this.detail(tx, id);
    });
  }

  /** Deletes a file nothing uses: from the library, then from the bucket. */
  async remove(by: Staff, id: string): Promise<void> {
    const row = await this.db.inStore(by.storeId, async (tx) => {
      // Held, so nothing starts using it while it is deleted.
      const [row] = await tx.select().from(media).where(eq(media.id, id)).for('update');
      if (!row) throw notFound('file');
      const usedBy = await tx.select().from(mediaUses).where(eq(mediaUses.mediaId, id)).limit(3);
      if (usedBy.length > 0) {
        throw conflict(
          'MEDIA_IN_USE',
          `This is still used (${usedBy.map((use) => use.label).join(', ')}). Take it off there first.`,
        );
      }
      await tx.delete(media).where(eq(media.id, id));
      await audit(tx, by, {
        storeId: by.storeId,
        action: 'media.deleted',
        subject: row.name,
        details: { key: row.key },
      });
      return row;
    });
    // After the library: a file left behind by a failure here is unseen and harmless, a missing one would not be.
    await Promise.all(
      PICTURE_WIDTHS.map((width) => this.storage.remove(by.storeId, 'public', `${row.key}/${width}.webp`)),
    );
  }

  private async detail(tx: StoreTx, id: string) {
    const [row] = await tx.select().from(media).where(eq(media.id, id));
    if (!row) throw notFound('file');
    const usedBy = await tx
      .select({ owner: mediaUses.owner, subject: mediaUses.subject, place: mediaUses.place, label: mediaUses.label })
      .from(mediaUses)
      .where(eq(mediaUses.mediaId, id))
      .orderBy(mediaUses.createdAt);
    return { ...this.view(row, usedBy.length), usedBy };
  }

  private view(row: Row, uses: number): z.output<typeof mediaView> {
    return { ...row, ...this.picture(row), kind: 'picture', uses };
  }
}

const VIEW = { permission: 'media.view' };
const EDIT = { permission: 'media.edit' };

@ApiTags('Media')
@Controller('stores/:storeId/media')
export class MediaController {
  constructor(@Inject(MediaLibrary) private readonly library: MediaLibrary) {}

  @Get()
  @Endpoint({
    summary: "The store's pictures and files, newest first, with how many places use each",
    access: VIEW,
    risk: 'read',
    query: mediaQuery,
    returns: pageOf(mediaView),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof mediaQuery>) {
    return this.library.list(staff.storeId, query);
  }

  @Get(':id')
  @Endpoint({ summary: 'One picture or file, and where it is used', access: VIEW, risk: 'read', returns: mediaDetail })
  read(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.read(staff.storeId, id);
  }

  @Patch(':id')
  @Endpoint({ summary: 'Rename a picture or file', access: EDIT, risk: 'change', body: rename, returns: mediaDetail })
  rename(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof rename>,
  ) {
    return this.library.rename(staff, id, input.name);
  }

  @Delete(':id')
  @Endpoint({
    summary: 'Delete a picture or file that nothing uses, for good',
    access: EDIT,
    risk: 'final',
  })
  remove(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.remove(staff, id);
  }
}
