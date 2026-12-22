import {
  BUCKET_TEMPLATE,
  defineModule,
  fileKey,
  LINK_SECONDS,
  MAX_FILE_BYTES,
  MemoryStorage,
  ModuleCatalog,
  OutsideCalls,
  S3Storage,
  SecretBox,
  SettingsStore,
  StorageTrialError,
  StoreStorage,
  storeOfKey,
  type Database,
  type SettingValues,
  type StoredFile,
} from '@commerce/core';
import { describe, expect, it } from 'vitest';

const A = '01900000-0000-7000-8000-00000000000a';
const B = '01900000-0000-7000-8000-00000000000b';
const text = (value: string): StoredFile => ({ body: new TextEncoder().encode(value), contentType: 'text/plain' });

describe('file keys', () => {
  it('start with their store, and are new for every upload', () => {
    const key = fileKey(A, ['products', '01900000-0000-7000-8000-000000000123'], 'webp');
    expect(key).toMatch(new RegExp(`^stores/${A}/products/01900000-0000-7000-8000-000000000123/[0-9a-f-]{36}\\.webp$`));
    expect(fileKey(A, ['products'], 'webp')).not.toBe(fileKey(A, ['products'], 'webp'));
    expect(storeOfKey(key)).toBe(A);
  });

  it('take only plain folders and extensions, never a way out of the store', () => {
    expect(() => fileKey('not-a-store', ['products'], 'webp')).toThrow('Not a store id');
    expect(() => fileKey(A, [], 'webp')).toThrow('Folders');
    expect(() => fileKey(A, ['..'], 'webp')).toThrow('Folders');
    expect(() => fileKey(A, ['a/b'], 'webp')).toThrow('Folders');
    expect(() => fileKey(A, ['products'], 'we.bp')).toThrow('Not an extension');
    for (const odd of [
      `stores/${A}/../${B}/x.webp`,
      `stores/${A}/x.webp`,
      `sites/${A}/products/0190-x.webp`,
      `stores/${A}/products/name.webp`,
      `/stores/${A}/products/01900000-0000-7000-8000-000000000123.webp`,
    ]) {
      expect(storeOfKey(odd)).toBeUndefined();
    }
  });
});

describe('storage', () => {
  it('saves, reads and deletes a store’s files', async () => {
    const storage = new MemoryStorage();
    const key = fileKey(A, ['exports'], 'csv');
    await storage.save(A, 'private', key, text('a,b'));
    const file = await storage.read(A, 'private', key);
    expect(new TextDecoder().decode(file.body)).toBe('a,b');
    expect(file.contentType).toBe('text/plain');
    // The same key in the other bucket is another file.
    await expect(storage.read(A, 'public', key)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
    await storage.remove(A, 'private', key);
    await expect(storage.read(A, 'private', key)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
    await storage.remove(A, 'private', key);
  });

  it('never lets one store reach another’s files', async () => {
    const storage = new MemoryStorage();
    const key = fileKey(A, ['invoices'], 'pdf');
    await storage.save(A, 'private', key, text('invoice'));
    await expect(storage.read(B, 'private', key)).rejects.toMatchObject({ status: 404, code: 'FILE_NOT_FOUND' });
    await expect(storage.link(B, key)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
    await expect(storage.remove(B, 'private', key)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
    await expect(storage.save(B, 'private', key, text('replaced'))).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
    expect(new TextDecoder().decode((await storage.read(A, 'private', key)).body)).toBe('invoice');
  });

  it('gives public files an address, and private ones a link that ends', async () => {
    const storage = new MemoryStorage('https://files.example');
    const picture = fileKey(A, ['products'], 'webp');
    expect(storage.publicUrl(picture)).toBe(`https://files.example/public/${picture}`);
    expect(() => storage.publicUrl('stores/../secret.txt')).toThrow();
    const before = Date.now();
    const link = new URL(await storage.link(A, fileKey(A, ['invoices'], 'pdf')));
    const expires = Number(link.searchParams.get('expires'));
    expect(expires - before).toBeGreaterThanOrEqual(LINK_SECONDS * 1000);
    expect(expires - before).toBeLessThan(LINK_SECONDS * 1000 + 1000);
  });

  it('refuses a file over the size limit', async () => {
    const storage = new MemoryStorage();
    const big = { body: new Uint8Array(MAX_FILE_BYTES + 1), contentType: 'application/octet-stream' };
    await expect(storage.save(A, 'private', fileKey(A, ['imports'], 'csv'), big)).rejects.toMatchObject({
      status: 413,
      code: 'FILE_TOO_BIG',
    });
  });
});

describe('a store’s own bucket', () => {
  // Trying settings reaches no database: only the storage they name.
  const storage = new StoreStorage(
    {} as Database,
    new MemoryStorage(),
    new SettingsStore(new SecretBox(Buffer.alloc(32).toString('base64'))),
    new OutsideCalls(),
  );
  const good = {
    endpoint: 'https://account.r2.cloudflarestorage.com',
    region: 'auto',
    accessKey: 'key',
    secretKey: 'secret',
    publicBucket: 'shop-public',
    publicUrl: 'https://files.shop.example',
    privateBucket: 'shop-private',
    pathStyle: true,
  };
  const fieldsOf = (settings: SettingValues) =>
    storage.template.check!(settings).then(
      () => ({}),
      (error: { fields?: Record<string, string> }) => error.fields ?? {},
    );

  it('is only ever at a public https address', async () => {
    expect(await fieldsOf({ ...good, endpoint: 'http://account.r2.cloudflarestorage.com' })).toEqual({
      endpoint: 'Use an address starting with https://',
    });
    for (const inside of ['https://127.0.0.1:8333', 'https://10.0.0.5', 'https://[::1]', 'https://storage.localhost']) {
      expect(await fieldsOf({ ...good, endpoint: inside })).toEqual({ endpoint: 'Use a public address' });
    }
    expect(await fieldsOf({ ...good, publicUrl: 'https://192.168.1.10/files' })).toEqual({
      publicUrl: 'Use a public address',
    });
  });

  it('names its buckets as S3 does, and keeps private files out of the public one', async () => {
    for (const name of ['ab', 'Shop', 'shop_files', '-shop', 'a'.repeat(64)]) {
      expect(Object.keys(await fieldsOf({ ...good, publicBucket: name }))).toEqual(['publicBucket']);
    }
    expect(Object.keys(await fieldsOf({ ...good, privateBucket: 'shop-public' }))).toEqual(['privateBucket']);
  });

  it('connects through the lookup it is given, so a name leading inside a network gets nowhere', async () => {
    const asked: string[] = [];
    const guarded = new S3Storage({
      endpoint: 'https://storage.example',
      region: 'auto',
      accessKey: 'key',
      secret: 'secret',
      buckets: { public: 'shop-public', private: 'shop-private' },
      publicUrl: 'https://files.example',
      pathStyle: true,
      guard: {
        lookup: (hostname, _options, callback) => {
          asked.push(hostname);
          callback(new Error('is not on a public address'), '', 4);
        },
        timeoutMs: 1000,
      },
    });
    const trial = guarded.trial();
    await expect(trial).rejects.toBeInstanceOf(StorageTrialError);
    await expect(trial).rejects.toMatchObject({ setting: 'endpoint' });
    expect(asked).toContain('storage.example');
  });

  it('knows two storages of the same bucket as one place', () => {
    const at = (endpoint: string, bucket: string) =>
      new S3Storage({
        endpoint,
        region: 'auto',
        accessKey: 'a',
        secret: 'b',
        buckets: { public: bucket, private: `${bucket}-private` },
        publicUrl: 'https://files.example',
        pathStyle: true,
      }).placeOf('public');
    expect(at('https://r2.example/', 'shop')).toBe(at('https://r2.example', 'shop'));
    expect(at('https://r2.example', 'shop')).not.toBe(at('https://r2.example', 'other'));
    expect(at('https://r2.example', 'shop')).not.toBe(at('https://s3.example', 'shop'));
    expect(new MemoryStorage().placeOf('public')).not.toBe(new MemoryStorage().placeOf('public'));
  });

  it('is offered by the platform only: no app brings storage', () => {
    const app = (template: { id: string; kind: 'storage' | 'courier' }) =>
      defineModule({
        id: 'files-app',
        name: { en: 'Files', ar: 'Files' },
        summary: { en: 'Files', ar: 'Files' },
        area: 'tools',
        templates: [
          { ...template, name: { en: 'x', ar: 'x' }, summary: { en: 'x', ar: 'x' }, rates: () => Promise.resolve([]) },
        ] as never,
      });
    expect(() => new ModuleCatalog([app({ id: 'my-bucket', kind: 'storage' })])).toThrow('only the platform');
    expect(() => new ModuleCatalog([app({ id: BUCKET_TEMPLATE, kind: 'courier' })])).toThrow("platform's own");
  });
});
