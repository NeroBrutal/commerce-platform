import { randomUUID } from 'node:crypto';
import { AppError, notFound } from '../errors.js';

/**
 * Where a file goes. Public: anyone with its address can see it (product pictures, logos). Private: only through a
 * link the platform signs, which stops working after a few minutes (invoices, exports, attachments).
 */
export type Bucket = 'public' | 'private';

export interface StoredFile {
  body: Uint8Array;
  /** Such as `image/webp`. */
  contentType: string;
}

/** The largest file the platform keeps. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** How long a private file's link works. */
export const LINK_SECONDS = 300;

const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FOLDER = /^[a-z0-9][a-z0-9-]{0,99}$/;
const EXTENSION = /^[a-z0-9]{1,8}$/;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/**
 * The only shapes a store's file key has: `stores/<store id>/<folder>/…/<random id>.<extension>`, or for a file that is
 * one of several of the same thing, such as a picture's sizes, `stores/<store id>/<folder>/…/<random id>/<name>.<extension>`.
 */
const KEY = new RegExp(
  `^stores/(${UUID})/(?:[a-z0-9][a-z0-9-]{0,99}/)+${UUID}(?:\\.[a-z0-9]{1,8}|/[a-z0-9-]{1,20}\\.[a-z0-9]{1,8})$`,
);

/**
 * A new key for a store's file, such as `stores/<store id>/products/<product id>/<random id>.webp`. Every upload has a
 * new one, so a file is never overwritten and an old address never shows a new file.
 */
export function fileKey(storeId: string, folders: readonly string[], extension: string): string {
  if (!STORE_ID.test(storeId)) throw new Error(`Not a store id: ${storeId}`);
  const parts = folders.map((folder) => folder.toLowerCase());
  if (parts.length === 0 || !parts.every((folder) => FOLDER.test(folder))) {
    throw new Error(`Folders are lower-case letters, digits and dashes: ${folders.join('/')}`);
  }
  if (!EXTENSION.test(extension)) throw new Error(`Not an extension: ${extension}`);
  return `stores/${storeId}/${parts.join('/')}/${randomUUID()}.${extension}`;
}

/** The store a key belongs to, or undefined for anything that is not a store's file key. */
export function storeOfKey(key: string): string | undefined {
  return KEY.exec(key)?.[1];
}

/**
 * Files, kept in a bucket and never in the database: the database keeps only each file's key, and addresses are made
 * when a file is shown. Moving to another bucket or provider is then copying the files and changing the settings.
 *
 * Every call names the store it works for, and a key of another store answers like a missing file.
 */
export abstract class Storage {
  protected abstract write(bucket: Bucket, key: string, file: StoredFile): Promise<void>;
  protected abstract fetch(bucket: Bucket, key: string): Promise<StoredFile | undefined>;
  protected abstract erase(bucket: Bucket, key: string): Promise<void>;
  protected abstract sign(key: string, seconds: number): Promise<string>;
  /** The address of a public file, under the public bucket's address. */
  protected abstract addressOf(key: string): string;
  /** Throws when the storage does not answer, or a bucket is missing. Run at start. */
  abstract check(): Promise<void>;
  /**
   * Which real bucket this is, such as `https://storage.example.com/shop-files`: two storages with the same place hold
   * the same files, so moving files between them must not delete any.
   */
  abstract placeOf(bucket: Bucket): string;

  async save(storeId: string, bucket: Bucket, key: string, file: StoredFile): Promise<void> {
    this.owned(storeId, key);
    if (file.body.byteLength > MAX_FILE_BYTES) {
      throw new AppError(413, 'FILE_TOO_BIG', `A file can be at most ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    }
    await this.write(bucket, key, file);
  }

  async read(storeId: string, bucket: Bucket, key: string): Promise<StoredFile> {
    this.owned(storeId, key);
    const file = await this.fetch(bucket, key);
    if (!file) throw notFound('file');
    return file;
  }

  /** Deleting a file that is already gone does nothing. */
  async remove(storeId: string, bucket: Bucket, key: string): Promise<void> {
    this.owned(storeId, key);
    await this.erase(bucket, key);
  }

  /** Where anyone can see a public file. */
  publicUrl(key: string): string {
    if (!storeOfKey(key)) throw notFound('file');
    return this.addressOf(key);
  }

  /** A link to a private file that works for a few minutes. */
  async link(storeId: string, key: string): Promise<string> {
    this.owned(storeId, key);
    return this.sign(key, LINK_SECONDS);
  }

  private owned(storeId: string, key: string): void {
    if (storeOfKey(key) !== storeId) throw notFound('file');
  }
}

/** Files kept in memory, for tests and trying things out. Its links are made-up addresses. */
export class MemoryStorage extends Storage {
  private readonly files = new Map<string, StoredFile>();
  private readonly id = randomUUID();

  constructor(private readonly base = 'https://files.test') {
    super();
  }

  protected write(bucket: Bucket, key: string, file: StoredFile): Promise<void> {
    this.files.set(`${bucket}/${key}`, { body: new Uint8Array(file.body), contentType: file.contentType });
    return Promise.resolve();
  }

  protected fetch(bucket: Bucket, key: string): Promise<StoredFile | undefined> {
    return Promise.resolve(this.files.get(`${bucket}/${key}`));
  }

  protected erase(bucket: Bucket, key: string): Promise<void> {
    this.files.delete(`${bucket}/${key}`);
    return Promise.resolve();
  }

  protected sign(key: string, seconds: number): Promise<string> {
    return Promise.resolve(`${this.base}/private/${key}?expires=${Date.now() + seconds * 1000}`);
  }

  protected addressOf(key: string): string {
    return `${this.base}/public/${key}`;
  }

  check(): Promise<void> {
    return Promise.resolve();
  }

  placeOf(bucket: Bucket): string {
    return `memory:${this.id}/${bucket}`;
  }
}
