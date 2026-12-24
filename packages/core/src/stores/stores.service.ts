import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { hashKey } from '../access/access.guard.js';
import type { Person, Staff } from '../access/callers.js';
import { audit, changes } from '../audit/audit.js';
import { hexColor } from '../config.js';
import { Database, type StoreTx } from '../db/database.js';
import { auditLog, memberships, roles, storeModules, stores, users, websites } from '../db/schema.js';
import { conflict, invalid, notFound } from '../errors.js';
import { defineEvent, announce } from '../events/events.js';
import { MediaLibrary, pictureView, STORE_LOGO } from '../files/media-library.js';
import { listQuery, page } from '../http/lists.js';
import { ModuleCatalog } from '../modules/catalog.js';
import { isTimeZone, zoneOf } from './time-zones.js';

export const LANGUAGES = ['en', 'ar'] as const;
const currencies = new Set(Intl.supportedValuesOf('currency'));

const storeFields = z.object({
  name: z.string().trim().min(1).max(80),
  country: z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country code such as AE'),
  currency: z.string().refine((code) => currencies.has(code), 'Use a currency code such as AED'),
  /** Where the store's day starts. Reports count every sale on the store's own date. */
  timeZone: z.string().refine(isTimeZone, 'Choose a time zone such as Asia/Dubai'),
  /** The first one is the store's main language. */
  languages: z
    .array(z.enum(LANGUAGES))
    .min(1)
    .refine((list) => new Set(list).size === list.length, 'Each language once'),
  brand: z.object({
    logoUrl: z.url({ protocol: /^https$/, error: 'Use an https address' }).nullable(),
    color: hexColor,
    tagline: z.partialRecord(z.enum(LANGUAGES), z.string().trim().max(160)),
  }),
});

export const newStore = storeFields.extend({
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lower-case letters, digits and dashes'),
  /** Left out, the country's own zone, when it has only one. */
  timeZone: storeFields.shape.timeZone.optional(),
});
/** The currency stays as it was: every price and order already uses it. */
export const storeChange = storeFields
  .omit({ currency: true })
  .extend({
    /** A picture from the store's media library, shown instead of `brand.logoUrl`; null takes it off. */
    logoPictureId: z.uuid().nullable(),
  })
  .partial();

export const storeView = newStore.extend({
  id: z.string(),
  timeZone: z.string(),
  /** The logo from the media library, in each width. When set, it is shown instead of `brand.logoUrl`. */
  logo: pictureView.nullable(),
});

export const websiteView = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  createdAt: z.date(),
});
export const newWebsite = z.object({
  name: z.string().trim().min(1).max(60),
  url: z.url({ protocol: /^https?$/, error: 'Use a web address' }),
});

export const storeCreated = defineEvent('store.created', z.object({ storeId: z.string() }));

/** A key only websites hold. It opens the store's public data, never the staff side. */
export const makeWebsiteKey = () => `web_${randomBytes(32).toString('base64url')}`;

@Injectable()
export class StoresService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
    @Inject(MediaLibrary) private readonly library: MediaLibrary,
  ) {}

  /** The stores a person works in, each with what they may do there. */
  async mine(person: Person) {
    const mine = await this.db.asUser(person.userId, (tx) =>
      tx
        .select({ store: stores, role: roles.name, permissions: roles.permissions })
        .from(memberships)
        .innerJoin(stores, eq(stores.id, memberships.storeId))
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(eq(memberships.userId, person.userId))
        .orderBy(asc(stores.name)),
    );
    return Promise.all(
      mine.map(({ store, role, permissions }) =>
        this.db.inStore(store.id, async (tx) => ({
          ...(await this.view(tx, store)),
          role,
          permissions,
          modules: (await this.enabled(tx)).flatMap((id) => {
            const module = this.modules.get(id);
            return module ? [{ id, area: module.area }] : [];
          }),
        })),
      ),
    );
  }

  /** The person's own WhatsApp number, for reports sent to them. */
  async whatsappOf(person: Person): Promise<string | null> {
    const [row] = await this.db.asUser(person.userId, (tx) =>
      tx.select({ whatsapp: users.whatsapp }).from(users).where(eq(users.id, person.userId)),
    );
    return row?.whatsapp ?? null;
  }

  /** Only the person sets their number: nobody can send someone else's reports to a phone of their choosing. */
  async setWhatsapp(person: Person, whatsapp: string | null): Promise<void> {
    await this.db.asUser(person.userId, (tx) => tx.update(users).set({ whatsapp }).where(eq(users.id, person.userId)));
  }

  async create(by: Person, input: z.output<typeof newStore>, options: { modules?: string[]; id?: string } = {}) {
    const id = options.id ?? randomUUID();
    const on = options.modules ?? this.modules.all.filter((m) => m.onByDefault).map((m) => m.id);
    const timeZone = input.timeZone ?? zoneOf(input.country);
    if (!timeZone) throw invalid({ timeZone: 'This country has several time zones. Choose the store’s' });
    return this.db.inStore(id, async (tx) => {
      const [store] = await tx
        .insert(stores)
        .values({ ...input, timeZone, id })
        .onConflictDoNothing()
        .returning();
      if (!store) throw conflict('SLUG_TAKEN', `Another store already uses "${input.slug}".`);
      const made = await tx
        .insert(roles)
        .values(this.modules.permissions.builtInRoles().map((role) => ({ ...role, storeId: id, builtIn: true })))
        .returning();
      const owner = made.find((role) => role.name === 'Owner')!;
      await tx.insert(memberships).values({ storeId: id, userId: by.userId, roleId: owner.id });
      const switchedOn = [...new Set(on.flatMap((each) => this.modules.withRequired(each)))];
      for (const module of switchedOn) {
        await tx.insert(storeModules).values({ storeId: id, module, enabled: true });
      }
      for (const module of switchedOn) await this.modules.get(module)?.setUp?.(tx);
      await audit(tx, by, { storeId: id, action: 'store.created', subject: store.name });
      await announce(tx, storeCreated, { storeId: id });
      return { ...store, logo: null };
    });
  }

  read(storeId: string) {
    return this.db.inStore(storeId, async (tx) => this.view(tx, await this.readIn(tx)));
  }

  change(by: Staff, input: z.output<typeof storeChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const { logoPictureId, ...fields } = input;
      const before = await this.readIn(tx);
      const logoBefore = await this.logoOf(tx);
      const [after] = await tx
        .update(stores)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(stores.id, by.storeId))
        .returning();
      const details: Record<string, unknown> = changes(before, fields);
      if (logoPictureId !== undefined && logoPictureId !== (logoBefore?.id ?? null)) {
        if (logoPictureId === null) await this.library.release(tx, STORE_LOGO);
        else if (!(await this.library.use(tx, logoPictureId, STORE_LOGO))) {
          throw invalid({ logoPictureId: 'Choose a picture from this store' });
        }
        details.logo = { from: logoBefore?.name ?? null, to: (await this.logoOf(tx))?.name ?? null };
      }
      if (Object.keys(details).length > 0) {
        await audit(tx, by, { storeId: by.storeId, action: 'store.changed', subject: after!.name, details });
      }
      return this.view(tx, after!);
    });
  }

  // Apps -------------------------------------------------------------------------------------------------------------

  apps(storeId: string) {
    return this.db.inStore(storeId, async (tx) => {
      const enabled = await this.enabled(tx);
      return this.modules.all.map(({ id, name, summary, area, requires, settings }) => ({
        id,
        name,
        summary,
        area,
        requires: requires ?? [],
        enabled: enabled.includes(id),
        hasSettings: !!settings,
      }));
    });
  }

  /** On brings along what the app needs. Off keeps its data, and waits until no other app needs it. */
  switchApp(by: Staff, id: string, on: boolean) {
    const module = this.modules.get(id);
    if (!module) throw notFound('app');
    return this.db.inStore(by.storeId, async (tx) => {
      const enabled = await this.enabled(tx);
      if (!on) {
        const needing = this.modules.requiring(id).filter((each) => enabled.includes(each));
        if (needing.length > 0) {
          const names = needing.map((each) => this.modules.get(each)!.name.en).join(', ');
          throw conflict('APP_IS_NEEDED', `Switch off ${names} first: it needs ${module.name.en}.`);
        }
      }
      const affected = (on ? this.modules.withRequired(id) : [id]).filter((each) => enabled.includes(each) !== on);
      for (const each of affected) {
        await tx
          .insert(storeModules)
          .values({ storeId: by.storeId, module: each, enabled: on })
          .onConflictDoUpdate({
            target: [storeModules.storeId, storeModules.module],
            set: { enabled: on, changedAt: new Date() },
          });
        await audit(tx, by, {
          storeId: by.storeId,
          action: on ? 'app.switched_on' : 'app.switched_off',
          subject: this.modules.get(each)!.name.en,
        });
      }
      if (on) {
        await this.refreshBuiltInRoles(tx);
        for (const each of affected) await this.modules.get(each)!.setUp?.(tx);
      }
    });
  }

  /** An app installed after the store was made brings permissions the built-in roles do not have yet. */
  private async refreshBuiltInRoles(tx: StoreTx): Promise<void> {
    for (const { name, permissions } of this.modules.permissions.builtInRoles()) {
      await tx
        .update(roles)
        .set({ permissions })
        .where(and(eq(roles.name, name), eq(roles.builtIn, true)));
    }
  }

  async enabled(tx: StoreTx): Promise<string[]> {
    const rows = await tx
      .select({ module: storeModules.module })
      .from(storeModules)
      .where(and(eq(storeModules.storeId, tx.storeId), eq(storeModules.enabled, true)));
    // A module that was uninstalled since keeps its row and counts for nothing.
    return rows.map((row) => row.module).filter((id) => this.modules.get(id));
  }

  // Websites ---------------------------------------------------------------------------------------------------------

  websites(storeId: string) {
    return this.db.inStore(storeId, (tx) =>
      tx.select().from(websites).where(isNull(websites.revokedAt)).orderBy(asc(websites.id)),
    );
  }

  /** The key is in this answer only: the platform keeps just enough to recognise it. */
  addWebsite(by: Staff, input: z.output<typeof newWebsite>, key = makeWebsiteKey()) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [website] = await tx
        .insert(websites)
        .values({ ...input, storeId: by.storeId, keyHash: hashKey(key) })
        .returning();
      await audit(tx, by, { storeId: by.storeId, action: 'website.added', subject: website!.name });
      return { ...website!, key };
    });
  }

  /** The website stops working at once, and its key can never be used again. */
  removeWebsite(by: Staff, id: string) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [website] = await tx
        .update(websites)
        .set({ revokedAt: new Date() })
        .where(and(eq(websites.id, id), isNull(websites.revokedAt)))
        .returning();
      if (!website) throw notFound('website');
      await audit(tx, by, { storeId: by.storeId, action: 'website.removed', subject: website.name });
    });
  }

  // Activity ---------------------------------------------------------------------------------------------------------

  activity(storeId: string, { limit, after, request }: z.output<typeof activityQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const rows = await tx
        .select()
        .from(auditLog)
        .where(
          and(
            after ? sql`${auditLog.id} < ${after}` : undefined,
            request ? eq(auditLog.requestId, request) : undefined,
          ),
        )
        .orderBy(desc(auditLog.id))
        .limit(limit + 1);
      return page(rows, limit);
    });
  }

  private async view(tx: StoreTx, store: typeof stores.$inferSelect) {
    return { ...store, logo: (await this.logoOf(tx)) ?? null };
  }

  private async logoOf(tx: StoreTx) {
    return this.library.usedAt(tx, STORE_LOGO);
  }

  private async readIn(tx: StoreTx) {
    const [store] = await tx.select().from(stores).where(eq(stores.id, tx.storeId));
    if (!store) throw notFound('store');
    return store;
  }
}

export const activityQuery = listQuery.pick({ limit: true, after: true }).extend({
  /** Only what one API request changed, such as one call of an agent's. */
  request: z.uuid().optional(),
});
