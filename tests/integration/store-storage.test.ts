import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { S3Storage } from '@commerce/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleEvent } from '../../apps/worker/dist/handle.js';
import { relayEvents, type EventJob } from '../../apps/worker/dist/relay.js';
import { samples } from '../pictures.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

/**
 * A store's own bucket is the storage ./setup runs on this machine, reached by real S3 calls, while the platform's
 * files stay in memory: two places, so a move can be seen. Anyone may read the public bucket named in the storage's
 * settings; the private one is the tests' own.
 */
const root = fileURLToPath(new URL('../..', import.meta.url));
const file = join(root, '.env');
const setting = (name: string) =>
  existsSync(file) ? new RegExp(`^${name}=(.*)$`, 'm').exec(readFileSync(file, 'utf8'))?.[1] : undefined;
const base = `http://localhost:${setting('STORAGE_PORT') ?? '5400'}`;
const publicBucket = setting('STORAGE_PUBLIC_BUCKET') ?? 'commerce-public';
const bucket = {
  endpoint: base,
  region: setting('STORAGE_REGION') ?? 'us-east-1',
  accessKey: setting('STORAGE_ACCESS_KEY') ?? '',
  secretKey: setting('STORAGE_SECRET') ?? '',
  publicBucket,
  publicUrl: `${base}/${publicBucket}`,
  privateBucket: 'commerce-test-private',
  pathStyle: true,
};
/** The same bucket as the store's own storage sees it, to look inside. */
const own = new S3Storage({
  endpoint: base,
  region: bucket.region,
  accessKey: bucket.accessKey,
  secret: bucket.secretKey,
  buckets: { public: bucket.publicBucket, private: bucket.privateBucket },
  publicUrl: bucket.publicUrl,
  pathStyle: true,
});

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let demo: string;
let other: string;

beforeAll(async () => {
  if (!setting('STORAGE_SECRET')) throw new Error('Run ./setup first: it starts the storage and writes its settings');
  await own.makeBuckets();
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  demo = (await admin('GET', '/me')).body.stores[0].id;
  other = (
    await admin('POST', '/stores', {
      slug: 'elsewhere',
      name: 'Elsewhere',
      country: 'AE',
      currency: 'AED',
      languages: ['en'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    })
  ).body.id;
});
afterAll(() => platform?.stop());

interface Uploaded {
  id: string;
  key: string;
  sizes: { width: number; url: string }[];
}

async function upload(store: string, name: string): Promise<Uploaded> {
  const response = await fetch(`${platform.base}/v1/stores/${store}/pictures?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', authorization: `Bearer ${await platform.token(ADMIN.email)}` },
    body: new Uint8Array(await samples.tiny()),
  });
  expect(response.status).toBe(201);
  return response.json();
}

const has = (storage: { read: S3Storage['read'] }, store: string, key: string) =>
  storage.read(store, 'public', `${key}/480.webp`).then(
    () => true,
    () => false,
  );
const inOwn = (store: string, key: string) => has(own, store, key);
const onPlatform = (store: string, key: string) => has(platform.storage, store, key);

/** What the worker does: hands the stored events on, and runs each job. */
async function runWorker(): Promise<void> {
  const jobs: EventJob[] = [];
  const queue = {
    addBulk: (batch: { data: EventJob }[]) => {
      jobs.push(...batch.map((job) => job.data));
      return Promise.resolve([]);
    },
  };
  while ((await relayEvents(platform.everyStore, queue as never, platform.modules)) > 0);
  for (const job of jobs) await handleEvent(platform.db, platform.modules, platform.files, job);
}

async function addBucket(store: string, name: string, settings: Record<string, unknown> = bucket) {
  return admin('POST', `/stores/${store}/connectors`, {
    template: 'storage-bucket',
    name: { en: name, ar: '' },
    settings,
  });
}

describe('a bucket of the store’s own', () => {
  it('is offered under Services by the platform, and tried before it is saved', async () => {
    const templates = (await admin('GET', `/stores/${demo}/connectors/templates?kind=storage`)).body;
    expect(templates).toEqual([expect.objectContaining({ id: 'storage-bucket', kind: 'storage', app: null })]);

    const wrongKey = await addBucket(demo, 'Wrong', { ...bucket, secretKey: 'not-the-secret' });
    expect(wrongKey).toMatchObject({ status: 422, body: { error: { fields: { accessKey: expect.any(String) } } } });
    const unseen = await addBucket(demo, 'Unseen', { ...bucket, publicUrl: `${base}/${bucket.privateBucket}` });
    expect(unseen).toMatchObject({ status: 422, body: { error: { fields: { publicUrl: expect.any(String) } } } });
    const same = await addBucket(demo, 'Same', { ...bucket, privateBucket: bucket.publicBucket });
    expect(same).toMatchObject({ status: 422, body: { error: { fields: { privateBucket: expect.any(String) } } } });
    expect((await admin('GET', `/stores/${demo}/connectors?kind=storage`)).body).toEqual([]);

    const made = await addBucket(demo, 'Our R2');
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      kind: 'storage',
      own: true,
      enabled: false,
      ready: true,
      files: 0,
      settings: { values: { publicBucket: bucket.publicBucket }, secrets: { accessKey: true, secretKey: true } },
    });
    // Its keys are never sent back.
    expect(JSON.stringify(made.body)).not.toContain(bucket.secretKey);
    // Nothing changes until it is switched on.
    expect((await admin('GET', `/stores/${demo}/storage`)).body).toEqual({ storage: null, moving: 0 });
  });

  it('takes new files once switched on, and the worker moves the old ones there', async () => {
    const before = await upload(demo, 'Before.png');
    await admin('PATCH', `/stores/${demo}`, { logoPictureId: before.id });
    const [service] = (await admin('GET', `/stores/${demo}/connectors?kind=storage`)).body;
    expect((await admin('PUT', `/stores/${demo}/connectors/${service.id}`, { enabled: true })).status).toBe(200);
    expect((await admin('GET', `/stores/${demo}/storage`)).body).toMatchObject({
      storage: { id: service.id, name: { en: 'Our R2' } },
      moving: 1,
    });

    const after = await upload(demo, 'After.png');
    expect(after.sizes[0]!.url).toBe(`${bucket.publicUrl}/${after.key}/160.webp`);
    expect(await inOwn(demo, after.key)).toBe(true);
    expect(await onPlatform(demo, after.key)).toBe(false);
    // Until it has moved, the old one is shown from where it is.
    expect((await admin('GET', `/stores/${demo}/media/${before.id}`)).body.storage).toBeNull();

    await runWorker();
    expect((await admin('GET', `/stores/${demo}/storage`)).body.moving).toBe(0);
    expect(await inOwn(demo, before.key)).toBe(true);
    expect(await onPlatform(demo, before.key)).toBe(false);
    const moved = (await admin('GET', `/stores/${demo}/media/${before.id}`)).body;
    expect(moved.storage).toEqual({ id: service.id, name: { en: 'Our R2', ar: 'Our R2' } });
    expect(moved.sizes[1].url).toBe(`${bucket.publicUrl}/${before.key}/480.webp`);
    const shown = await fetch(moved.sizes[1].url);
    expect(shown.status).toBe(200);
    expect(shown.headers.get('content-type')).toBe('image/webp');
    expect((await platform.website()('/shop')).body.logo.sizes[2].url).toBe(
      `${bucket.publicUrl}/${before.key}/1200.webp`,
    );
    expect((await admin('GET', `/stores/${demo}/connectors?kind=storage`)).body[0].files).toBe(2);

    // Deleting a file removes it from the bucket it is in.
    expect((await admin('DELETE', `/stores/${demo}/media/${after.id}`)).status).toBe(204);
    expect(await inOwn(demo, after.key)).toBe(false);
  });

  it('keeps its address and buckets while it keeps files, and cannot be removed then', async () => {
    const [service] = (await admin('GET', `/stores/${demo}/connectors?kind=storage`)).body;
    const elsewhere = await admin('PUT', `/stores/${demo}/connectors/${service.id}/settings`, {
      ...bucket,
      privateBucket: 'commerce-test-other',
    });
    expect(elsewhere).toMatchObject({ status: 409, body: { error: { code: 'STORAGE_HOLDS_FILES' } } });
    // New keys for the same bucket are fine.
    expect((await admin('PUT', `/stores/${demo}/connectors/${service.id}/settings`, bucket)).status).toBe(200);

    const removed = await admin('DELETE', `/stores/${demo}/connectors/${service.id}`);
    expect(removed).toMatchObject({ status: 409, body: { error: { code: 'STORAGE_HOLDS_FILES' } } });
    expect(removed.body.error.message).toContain('1 file');
  });

  it('is one at a time: switching on another moves the files on to it', async () => {
    const [first] = (await admin('GET', `/stores/${demo}/connectors?kind=storage`)).body;
    const second = (await addBucket(demo, 'Second bucket')).body;
    await admin('PUT', `/stores/${demo}/connectors/${second.id}`, { enabled: true });
    const list = (await admin('GET', `/stores/${demo}/connectors?kind=storage`)).body;
    expect(list.map((each: { id: string; enabled: boolean }) => [each.id, each.enabled])).toEqual([
      [second.id, true],
      [first.id, false],
    ]);
    expect((await admin('GET', `/stores/${demo}/storage`)).body).toMatchObject({
      storage: { id: second.id },
      moving: 1,
    });
    await runWorker();
    const after = (await admin('GET', `/stores/${demo}/connectors?kind=storage`)).body;
    expect(after.map((each: { files: number }) => each.files)).toEqual([1, 0]);
    // Both are the same bucket here, as when one is added again with new keys: nothing was deleted from it.
    const [kept] = (await admin('GET', `/stores/${demo}/media`)).body.items;
    expect(await inOwn(demo, kept.key)).toBe(true);
    // The first keeps nothing now, so it can go.
    expect((await admin('DELETE', `/stores/${demo}/connectors/${first.id}`)).status).toBe(204);

    // The database allows only one, whatever the code does.
    await expect(
      platform.adminQuery(
        `insert into store_connectors (store_id, connector, kind, enabled, position) values ('${demo}', 'own-${crypto.randomUUID()}', 'storage', true, 0)`,
      ),
    ).rejects.toThrow(/store_connectors_one_storage/);
  });

  it('moves the files back to the platform’s storage when switched off', async () => {
    const [service] = (await admin('GET', `/stores/${demo}/connectors?kind=storage`)).body;
    const media = (await admin('GET', `/stores/${demo}/media`)).body.items;
    expect(media).toHaveLength(1);
    const [picture] = media;

    await admin('PUT', `/stores/${demo}/connectors/${service.id}`, { enabled: false });
    expect((await admin('GET', `/stores/${demo}/storage`)).body).toEqual({ storage: null, moving: 1 });
    // While it waits, it is still shown from the bucket.
    expect((await admin('GET', `/stores/${demo}/media/${picture.id}`)).body.sizes[0].url).toContain(bucket.publicUrl);

    await runWorker();
    expect((await admin('GET', `/stores/${demo}/storage`)).body.moving).toBe(0);
    expect(await onPlatform(demo, picture.key)).toBe(true);
    expect(await inOwn(demo, picture.key)).toBe(false);
    expect((await admin('GET', `/stores/${demo}/media/${picture.id}`)).body.sizes[0].url).toBe(
      platform.storage.publicUrl(`${picture.key}/160.webp`),
    );
    expect((await admin('DELETE', `/stores/${demo}/connectors/${service.id}`)).status).toBe(204);
    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ action: 'connector.removed', subject: 'Second bucket' });
  });

  it('starts moving again when asked, only while files are waiting', async () => {
    const events = async () =>
      (await platform.adminQuery(`select count(*)::int as n from events where type = 'files.moving'`))[0]![
        'n'
      ] as number;
    const before = await events();
    expect((await admin('POST', `/stores/${demo}/storage/move`)).body).toEqual({ storage: null, moving: 0 });
    expect(await events()).toBe(before);

    // A file recorded somewhere the store no longer keeps files: as if the worker had given up.
    const service = (await addBucket(demo, 'Again')).body;
    const picture = await upload(demo, 'Waiting.png');
    await platform.adminQuery(`update media set storage_id = '${service.id.slice(4)}' where id = '${picture.id}'`);
    expect((await admin('POST', `/stores/${demo}/storage/move`)).body).toEqual({ storage: null, moving: 1 });
    expect(await events()).toBe(before + 1);
    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ action: 'files.moving', subject: 'Platform storage', details: { files: 1 } });
    // Its files were never in the bucket: the record moves, and nothing else is lost.
    await runWorker();
    expect((await admin('GET', `/stores/${demo}/storage`)).body.moving).toBe(0);
    expect(await onPlatform(demo, picture.key)).toBe(true);
    await admin('DELETE', `/stores/${demo}/connectors/${service.id}`);
  });
});

describe('store separation', () => {
  it('never shows, changes or uses another store’s storage', async () => {
    const mine = (await addBucket(demo, 'Mine')).body;
    await admin('PUT', `/stores/${demo}/connectors/${mine.id}`, { enabled: true });
    const theirs = await upload(other, 'Theirs.png');

    expect((await admin('GET', `/stores/${other}/connectors?kind=storage`)).body).toEqual([]);
    expect((await admin('GET', `/stores/${other}/storage`)).body).toEqual({ storage: null, moving: 0 });
    for (const [method, path, body] of [
      ['PUT', `/connectors/${mine.id}`, { enabled: true }],
      ['PUT', `/connectors/${mine.id}/settings`, bucket],
      ['DELETE', `/connectors/${mine.id}`, undefined],
    ] as const) {
      expect((await admin(method, `/stores/${other}${path}`, body)).status).toBe(404);
    }

    // The other store's files stay where they are, whatever runs for this one.
    await runWorker();
    expect(await onPlatform(other, theirs.key)).toBe(true);
    expect(await inOwn(other, theirs.key)).toBe(false);
    // The database refuses another store's storage for a file, whatever the code does.
    await expect(
      platform.adminQuery(`update media set storage_id = '${mine.id.slice(4)}' where id = '${theirs.id}'`),
    ).rejects.toThrow(/foreign key/);

    await admin('PUT', `/stores/${demo}/connectors/${mine.id}`, { enabled: false });
    await runWorker();
    await admin('DELETE', `/stores/${demo}/connectors/${mine.id}`);
  });
});

describe('who may', () => {
  it('see where files are with media.view, and move them only with connectors.edit', async () => {
    const roles = (await admin('GET', `/stores/${demo}/roles`)).body;
    const viewerRole = roles.find((role: { name: string }) => role.name === 'Viewer').id;
    await admin('POST', `/stores/${demo}/members`, { name: 'Vee', email: 'vee@example.com', roleId: viewerRole });
    const viewer = platform.as('vee@example.com');
    expect((await viewer('GET', `/stores/${demo}/storage`)).status).toBe(200);
    expect((await viewer('POST', `/stores/${demo}/storage/move`)).status).toBe(403);
    expect((await viewer('GET', `/stores/${demo}/connectors?kind=storage`)).status).toBe(403);
  });
});
