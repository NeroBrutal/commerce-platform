import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileKey, S3Storage } from '@commerce/core';
import { beforeAll, describe, expect, it } from 'vitest';

/** The storage ./setup runs on this machine, with its settings from .env, in buckets of the test's own. */
const root = fileURLToPath(new URL('../..', import.meta.url));
const file = join(root, '.env');
const setting = (name: string) =>
  existsSync(file) ? new RegExp(`^${name}=(.*)$`, 'm').exec(readFileSync(file, 'utf8'))?.[1] : undefined;
const base = `http://localhost:${setting('STORAGE_PORT') ?? '5400'}`;
// Anyone may read the public bucket named in the storage's settings, so the test uses that one; the private one is the
// tests' own, which nobody may read. Every key is new, so runs never meet.
const buckets = { public: setting('STORAGE_PUBLIC_BUCKET') ?? 'commerce-public', private: 'commerce-test-private' };

const storage = new S3Storage({
  endpoint: base,
  region: setting('STORAGE_REGION') ?? 'us-east-1',
  accessKey: setting('STORAGE_ACCESS_KEY') ?? '',
  secret: setting('STORAGE_SECRET') ?? '',
  buckets,
  publicUrl: `${base}/${buckets.public}`,
  pathStyle: true,
});
const A = '01900000-0000-7000-8000-00000000000a';
const B = '01900000-0000-7000-8000-00000000000b';
const bytes = (value: string) => new TextEncoder().encode(value);

beforeAll(async () => {
  if (!setting('STORAGE_SECRET')) throw new Error('Run ./setup first: it starts the storage and writes its settings');
  await storage.makeBuckets();
  await storage.check();
});

describe('S3-compatible storage', () => {
  it('keeps a public file where anyone can see it, and never lists the bucket', async () => {
    const key = fileKey(A, ['products', 'test'], 'txt');
    await storage.save(A, 'public', key, { body: bytes('a picture'), contentType: 'text/plain' });
    const seen = await fetch(storage.publicUrl(key));
    expect(seen.status).toBe(200);
    expect(await seen.text()).toBe('a picture');
    expect(seen.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base}/${buckets.public}/`)).status).toBe(403);
    await storage.remove(A, 'public', key);
    expect((await fetch(storage.publicUrl(key))).status).toBe(404);
  });

  it('opens a private file only through a link, which stops working', async () => {
    const key = fileKey(A, ['invoices'], 'txt');
    await storage.save(A, 'private', key, { body: bytes('an invoice'), contentType: 'text/plain' });
    expect((await fetch(`${base}/${buckets.private}/${key}`)).status).toBe(403);
    const link = await storage.link(A, key);
    const opened = await fetch(link);
    expect(opened.status).toBe(200);
    expect(await opened.text()).toBe('an invoice');
    expect(new URL(link).searchParams.get('X-Amz-Expires')).toBe('300');

    const read = await storage.read(A, 'private', key);
    expect(new TextDecoder().decode(read.body)).toBe('an invoice');
    expect(read.contentType).toBe('text/plain');
    // Another store's key answers like a missing file, and leaves the file as it was.
    await expect(storage.read(B, 'private', key)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
    await expect(storage.link(B, key)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
    await storage.remove(A, 'private', key);
    await expect(storage.read(A, 'private', key)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
  });

  it('says clearly when a bucket cannot be reached', async () => {
    const wrong = new S3Storage({
      endpoint: base,
      region: 'us-east-1',
      accessKey: 'wrong',
      secret: 'wrong',
      buckets,
      publicUrl: base,
      pathStyle: true,
    });
    await expect(wrong.check()).rejects.toThrow(/File storage: the bucket ".+" cannot be reached/);
  });
});
