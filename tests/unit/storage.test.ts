import { fileKey, LINK_SECONDS, MAX_FILE_BYTES, MemoryStorage, storeOfKey, type StoredFile } from '@commerce/core';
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
