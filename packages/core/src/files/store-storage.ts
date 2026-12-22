import { createHash } from 'node:crypto';
import { Controller, Get, Inject, Injectable, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { audit } from '../audit/audit.js';
import { BUCKET_TEMPLATE, OWN_SERVICE, serviceSettings, type StorageConnector } from '../connectors/contracts.js';
import { Database, type StoreTx } from '../db/database.js';
import { media, ownConnectors, storeConnectors } from '../db/schema.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import { announce, defineEvent } from '../events/events.js';
import { CurrentStaff, Endpoint } from '../http/endpoint.js';
import { OutsideCalls } from '../http/outside-calls.js';
import { missing, type SettingField, type SettingValues } from '../settings/fields.js';
import { SettingsStore } from '../settings/settings.js';
import { S3Storage, StorageTrialError } from './s3-storage.js';
import { Storage, storeOfKey, type Bucket } from './storage.js';

type MediaRow = typeof media.$inferSelect;

/** The widths every picture is kept in: thumbnails, lists, and a product's own page. */
export const PICTURE_WIDTHS = [160, 480, 1200] as const;

/** The files in the bucket that make up one item of the media library: a picture is one file per width. */
export function filesOf(row: Pick<MediaRow, 'kind' | 'key'>): { bucket: Bucket; key: string }[] {
  return PICTURE_WIDTHS.map((width) => ({ bucket: 'public', key: `${row.key}/${width}.webp` }));
}

const BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/** What a store fills in for a bucket of its own. */
export const BUCKET_FIELDS: SettingField[] = [
  {
    key: 'endpoint',
    kind: 'text',
    required: true,
    max: 300,
    label: { en: 'Storage address', ar: 'عنوان التخزين' },
    hint: {
      en: 'Where the storage is reached, such as https://<account id>.r2.cloudflarestorage.com or https://s3.eu-west-1.amazonaws.com',
      ar: 'العنوان الذي يُوصل منه إلى التخزين، مثل \u2066https://<account id>.r2.cloudflarestorage.com\u2069',
    },
  },
  {
    key: 'region',
    kind: 'text',
    required: true,
    default: 'auto',
    max: 40,
    label: { en: 'Region', ar: 'المنطقة' },
    hint: {
      en: 'auto for Cloudflare R2. For AWS S3, the bucket’s region, such as eu-west-1.',
      ar: '\u2066auto\u2069 لـ Cloudflare R2. ولـ AWS S3 منطقة الحاوية، مثل \u2066eu-west-1\u2069.',
    },
  },
  { key: 'accessKey', kind: 'secret', required: true, label: { en: 'Access key ID', ar: 'معرّف مفتاح الوصول' } },
  { key: 'secretKey', kind: 'secret', required: true, label: { en: 'Secret access key', ar: 'مفتاح الوصول السري' } },
  {
    key: 'publicBucket',
    kind: 'text',
    required: true,
    max: 63,
    label: { en: 'Public bucket', ar: 'الحاوية العامة' },
    hint: {
      en: 'For product pictures and logos. Anyone may read its files, at the public address below.',
      ar: 'لصور المنتجات والشعارات. يمكن لأي أحد قراءة ملفاتها على العنوان العام أدناه.',
    },
  },
  {
    key: 'publicUrl',
    kind: 'text',
    required: true,
    max: 300,
    label: { en: 'Public address', ar: 'العنوان العام' },
    hint: {
      en: 'Where anyone sees the public bucket’s files, such as https://files.yourstore.com or its r2.dev address.',
      ar: 'العنوان الذي تظهر عليه ملفات الحاوية العامة للجميع، مثل \u2066https://files.yourstore.com\u2069.',
    },
  },
  {
    key: 'privateBucket',
    kind: 'text',
    required: true,
    max: 63,
    label: { en: 'Private bucket', ar: 'الحاوية الخاصة' },
    hint: {
      en: 'For invoices, exports and attachments. Nobody may read it: they open through links that work for 5 minutes.',
      ar: 'للفواتير والتصديرات والمرفقات. لا يقرؤها أحد، وتُفتح بروابط تعمل لخمس دقائق.',
    },
  },
  {
    key: 'pathStyle',
    kind: 'yes-no',
    default: true,
    label: { en: 'Bucket in the path', ar: 'الحاوية في المسار' },
    hint: {
      en: 'Addresses as <storage address>/<bucket>/<file>. Keep it at Yes for Cloudflare R2, Backblaze and MinIO.',
      ar: 'العناوين بالشكل \u2066<storage address>/<bucket>/<file>\u2069. أبقِه على «نعم» لـ Cloudflare R2 وBackblaze وMinIO.',
    },
  },
];

/** Announced when a store changes where it keeps its files: the worker then moves them. */
export const filesMoving = defineEvent('files.moving', z.object({}));
/** The worker's job for it (apps/worker): `StoreStorage.moveAll`. */
export const MOVE_FILES = 'core.files.move';
/** The platform's own work after an event, beside the apps' subscriptions. */
export const CORE_TASKS = [{ name: MOVE_FILES, event: filesMoving }] as const;

const text = z.object({ en: z.string(), ar: z.string() });
export const storageState = z.object({
  /** The store's own storage that new files go to, or null for the platform's. */
  storage: z.object({ id: z.string(), name: text }).nullable(),
  /** Files not yet in that place, still to be moved there. */
  moving: z.number(),
});

/** A store's own storage service from its id (`own-<row id>`). */
const rowOf = (serviceId: string) => serviceId.slice(OWN_SERVICE.length);
const KEEP_CLIENTS = 50;

/**
 * Where each store keeps its files: in the platform's bucket, or in a bucket of its own, set up under Services. Every
 * file in the media library records where it is (`media.storage_id`). Switching a storage on or off moves the files,
 * one at a time, in the worker: a file's record changes only once it is copied, so a store being moved still shows
 * every picture.
 */
@Injectable()
export class StoreStorage {
  /** The template a store makes its own storage from, under Services. */
  readonly template: StorageConnector;
  /** Storage clients by their settings, so a busy store does not connect anew for every file. */
  private readonly clients = new Map<string, S3Storage>();

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Storage) private readonly platform: Storage,
    @Inject(SettingsStore) private readonly settings: SettingsStore,
    @Inject(OutsideCalls) private readonly outside: OutsideCalls,
  ) {
    this.template = {
      id: BUCKET_TEMPLATE,
      kind: 'storage',
      name: { en: 'Your own bucket', ar: 'حاوية تخزين خاصة بك' },
      summary: {
        en: 'Keep this store’s pictures and files in a bucket of your own: Cloudflare R2, AWS S3, Backblaze B2 or MinIO.',
        ar: 'احفظ صور هذا المتجر وملفاته في حاوية تخزين خاصة بك: Cloudflare R2 أو AWS S3 أو Backblaze B2 أو MinIO.',
      },
      settings: BUCKET_FIELDS,
      check: (values) => this.check(values),
    };
  }

  /** The store's own storage that new files go to (its row id), or null for the platform's bucket. */
  async target(tx: StoreTx): Promise<string | null> {
    const [row] = await tx
      .select({ connector: storeConnectors.connector })
      .from(storeConnectors)
      .where(and(eq(storeConnectors.kind, 'storage'), eq(storeConnectors.enabled, true)));
    return row ? rowOf(row.connector) : null;
  }

  /** The storage a file is in: the platform's for null, otherwise the store's own with that row id. */
  async storageOf(tx: StoreTx, storageId: string | null): Promise<Storage> {
    if (!storageId) return this.platform;
    const values = await this.settings.values(tx, serviceSettings(`${OWN_SERVICE}${storageId}`), BUCKET_FIELDS);
    if (missing(BUCKET_FIELDS, values).length > 0) {
      throw conflict(
        'STORAGE_NOT_READY',
        'The store’s own storage is not set up. Fill in its settings under Services.',
      );
    }
    return this.client(values);
  }

  /** Where a new file goes now, and the storage to write it with. */
  forUpload(storeId: string): Promise<{ storageId: string | null; storage: Storage }> {
    return this.db.inStore(storeId, async (tx) => {
      const storageId = await this.target(tx);
      return { storageId, storage: await this.storageOf(tx, storageId) };
    });
  }

  /**
   * How to make the address of the store's public files, wherever each is: read once for a whole list. A key of
   * another store, or a storage the store does not have, answers like a missing file.
   */
  async addresses(tx: StoreTx): Promise<(storageId: string | null, key: string) => string> {
    const own = await tx.select({ id: ownConnectors.id }).from(ownConnectors).where(eq(ownConnectors.kind, 'storage'));
    const bases = new Map<string, string>();
    for (const { id } of own) {
      // Only the plain settings: no key is opened to make an address.
      const view = await this.settings.view(tx, serviceSettings(`${OWN_SERVICE}${id}`), BUCKET_FIELDS);
      const base = view.values['publicUrl'];
      if (typeof base === 'string') bases.set(id, base.replace(/\/+$/, ''));
    }
    return (storageId, key) => {
      if (!storageId) return this.platform.publicUrl(key);
      const base = bases.get(storageId);
      if (!base || storeOfKey(key) !== tx.storeId) throw notFound('file');
      return `${base}/${key}`;
    };
  }

  /** How many of the store's files each of its own storages keeps. */
  async filesIn(tx: StoreTx): Promise<Map<string, number>> {
    const rows = await tx
      .select({ storageId: media.storageId, files: count() })
      .from(media)
      .where(sql`${media.storageId} is not null`)
      .groupBy(media.storageId);
    return new Map(rows.map((row) => [row.storageId!, row.files]));
  }

  /** Asks the worker to move every file to where the store keeps its files now. In the transaction of the change. */
  async startMoving(tx: StoreTx): Promise<void> {
    await announce(tx, filesMoving, {});
  }

  state(storeId: string): Promise<z.output<typeof storageState>> {
    return this.db.inStore(storeId, (tx) => this.stateIn(tx));
  }

  /** Starts moving again the files that are not yet in their place, such as after the storage could not be reached. */
  moveAgain(by: Staff): Promise<z.output<typeof storageState>> {
    return this.db.inStore(by.storeId, async (tx) => {
      const state = await this.stateIn(tx);
      if (state.moving > 0) {
        await this.startMoving(tx);
        const subject = state.storage?.name.en ?? 'Platform storage';
        await audit(tx, by, { storeId: by.storeId, action: 'files.moving', subject, details: { files: state.moving } });
      }
      return state;
    });
  }

  /**
   * Moves the store's files that are not where it keeps its files now, one at a time: copied, then the file's record
   * changed, then the old copy removed. Each file is held while it moves, so two runs at once never move the same file,
   * and a file deleted meanwhile is not left half moved. Returns how many moved.
   */
  async moveAll(storeId: string): Promise<number> {
    let moved = 0;
    for (;;) {
      const done = await this.db.inStore(storeId, async (tx) => {
        const target = await this.target(tx);
        const [row] = await tx
          .select()
          .from(media)
          .where(sql`${media.storageId} is distinct from ${target}::uuid`)
          .orderBy(asc(media.id))
          .limit(1)
          .for('update');
        if (!row) return undefined;
        // Held by another run until it finished moving it: it is in place now.
        if (row.storageId === target) return { from: undefined, files: [] };
        const from = await this.storageOf(tx, row.storageId);
        const to = await this.storageOf(tx, target);
        // Two storages may be the same bucket, such as one added again with new keys: its files are there already.
        const files = filesOf(row).filter((file) => from.placeOf(file.bucket) !== to.placeOf(file.bucket));
        for (const file of files) {
          const found = await from.read(storeId, file.bucket, file.key).catch((error: unknown) => {
            // A file already lost cannot be moved: the rest of the store's files still can.
            if (error instanceof AppError && error.status === 404) return undefined;
            throw error;
          });
          if (found) await to.save(storeId, file.bucket, file.key, found);
        }
        await tx.update(media).set({ storageId: target }).where(eq(media.id, row.id));
        return { from, files };
      });
      if (!done) return moved;
      if (!done.from) continue;
      moved += 1;
      const { from, files } = done;
      // After the record changed: a copy left behind by a failure here is unseen and harmless.
      await Promise.allSettled(files.map((file) => from.remove(storeId, file.bucket, file.key)));
    }
  }

  /**
   * Tries a bucket's settings before they are saved: both buckets take a file and give it back, and the public one
   * shows it at the public address. Each problem is named against the setting to change.
   */
  private async check(values: SettingValues): Promise<void> {
    for (const key of ['endpoint', 'publicUrl'] as const) {
      const refused = this.outside.refuses(String(values[key] ?? ''));
      if (refused) throw invalid({ [key]: refused });
    }
    for (const key of ['publicBucket', 'privateBucket'] as const) {
      if (!BUCKET_NAME.test(String(values[key] ?? ''))) {
        throw invalid({ [key]: 'Use 3 to 63 small letters, digits, dots and dashes' });
      }
    }
    if (values['publicBucket'] === values['privateBucket']) {
      throw invalid({ privateBucket: 'Use another bucket than the public one: anyone may read that' });
    }
    let trial: Awaited<ReturnType<S3Storage['trial']>>;
    try {
      trial = await this.open(values).trial();
    } catch (error) {
      if (!(error instanceof StorageTrialError)) throw error;
      const field = { endpoint: 'endpoint', keys: 'accessKey', public: 'publicBucket', private: 'privateBucket' };
      throw invalid({ [field[error.setting]]: error.message });
    }
    try {
      const answer = await this.outside.request(trial.url, { method: 'GET' }).catch(() => undefined);
      if (answer?.status !== 200 || answer.body !== trial.body) {
        const said = answer ? ` (it answered ${answer.status})` : '';
        throw invalid({ publicUrl: `The public bucket’s files are not shown at this address${said}` });
      }
    } finally {
      await trial.done();
    }
  }

  private async stateIn(tx: StoreTx): Promise<z.output<typeof storageState>> {
    const target = await this.target(tx);
    const [waiting] = await tx
      .select({ files: count() })
      .from(media)
      .where(sql`${media.storageId} is distinct from ${target}::uuid`);
    let storage: z.output<typeof storageState>['storage'] = null;
    if (target) {
      const [row] = await tx.select().from(ownConnectors).where(eq(ownConnectors.id, target));
      if (row) storage = { id: `${OWN_SERVICE}${row.id}`, name: row.name };
    }
    return { storage, moving: waiting?.files ?? 0 };
  }

  private client(values: SettingValues): S3Storage {
    const id = createHash('sha256').update(JSON.stringify(values)).digest('hex');
    let client = this.clients.get(id);
    if (!client) {
      client = this.open(values);
      // The oldest goes first: settings that changed are not used again.
      if (this.clients.size >= KEEP_CLIENTS) this.clients.delete(this.clients.keys().next().value!);
      this.clients.set(id, client);
    }
    return client;
  }

  /** Connects to a store's bucket, only at public addresses and with the time limits of every outside call. */
  private open(values: SettingValues): S3Storage {
    const value = (key: string) => String(values[key] ?? '');
    return new S3Storage({
      endpoint: value('endpoint'),
      region: value('region'),
      accessKey: value('accessKey'),
      secret: value('secretKey'),
      buckets: { public: value('publicBucket'), private: value('privateBucket') },
      publicUrl: value('publicUrl'),
      pathStyle: values['pathStyle'] !== false,
      guard: { lookup: this.outside.lookup, timeoutMs: this.outside.timeout },
    });
  }
}

const EDIT = { permission: 'connectors.edit' };

@ApiTags('Media')
@Controller('stores/:storeId/storage')
export class StoreStorageController {
  constructor(@Inject(StoreStorage) private readonly storage: StoreStorage) {}

  @Get()
  @Endpoint({
    summary: 'Where this store keeps its pictures and files, and how many are still being moved there',
    access: { permission: 'media.view' },
    risk: 'read',
    returns: storageState,
  })
  state(@CurrentStaff() staff: Staff) {
    return this.storage.state(staff.storeId);
  }

  @Post('move')
  @Endpoint({
    summary:
      'Start moving again the files that are not yet where the store keeps its files, such as after its storage could not be reached',
    access: EDIT,
    risk: 'change',
    returns: storageState,
  })
  moveAgain(@CurrentStaff() staff: Staff) {
    return this.storage.moveAgain(staff);
  }
}
