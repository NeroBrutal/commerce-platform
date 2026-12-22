import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { samples } from '../pictures.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let demo: string;
let other: string;

beforeAll(async () => {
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
  name: string;
  sizes: { width: number; url: string }[];
}

async function upload(store: string, name: string, picture?: Uint8Array): Promise<Uploaded> {
  const response = await fetch(`${platform.base}/v1/stores/${store}/pictures?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', authorization: `Bearer ${await platform.token(ADMIN.email)}` },
    body: new Uint8Array(picture ?? (await samples.tiny())),
  });
  expect(response.status).toBe(201);
  return response.json();
}

const roleId = async (name: string) =>
  (await admin('GET', `/stores/${demo}/roles`)).body.find((role: { name: string }) => role.name === name).id;
const kept = (store: string, key: string) =>
  platform.storage.read(store, 'public', `${key}/160.webp`).then(
    () => true,
    () => false,
  );
const mug = async () => (await admin('GET', `/stores/${demo}/products?search=mug`)).body.items[0];

describe('the media library', () => {
  it('holds every upload, with its name, size and uploader, newest first', async () => {
    const first = await upload(demo, 'Old banner.png');
    const second = await upload(demo, 'Green mug.png');
    expect(second.name).toBe('Green mug.png');

    const list = (await admin('GET', `/stores/${demo}/media?limit=2`)).body;
    expect(list.items.map((item: Uploaded) => item.id)).toEqual([second.id, first.id]);
    expect(list.items[0]).toMatchObject({
      kind: 'picture',
      name: 'Green mug.png',
      contentType: 'image/webp',
      uploadedBy: 'admin',
      uses: 0,
      width: 100,
    });
    expect(list.items[0].bytes).toBeGreaterThan(0);

    const found = (await admin('GET', `/stores/${demo}/media?search=banner`)).body.items;
    expect(found.map((item: Uploaded) => item.id)).toEqual([first.id]);
  });

  it('is renamed for people, and the files stay where they are', async () => {
    const picture = await upload(demo, 'IMG_2041.png');
    const renamed = await admin('PATCH', `/stores/${demo}/media/${picture.id}`, { name: 'Shop front' });
    expect(renamed.body).toMatchObject({ name: 'Shop front', key: picture.key, usedBy: [] });
    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({
      action: 'media.renamed',
      subject: 'Shop front',
      details: { name: { from: 'IMG_2041.png', to: 'Shop front' } },
    });
  });

  it('deletes a file nothing uses, from the bucket too', async () => {
    const picture = await upload(demo, 'Mistake.png');
    expect(await kept(demo, picture.key)).toBe(true);
    expect((await admin('DELETE', `/stores/${demo}/media/${picture.id}`)).status).toBe(204);
    expect((await admin('GET', `/stores/${demo}/media/${picture.id}`)).body.error.code).toBe('FILE_NOT_FOUND');
    for (const width of [160, 480, 1200]) {
      await expect(platform.storage.read(demo, 'public', `${picture.key}/${width}.webp`)).rejects.toThrow();
    }
    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ action: 'media.deleted', subject: 'Mistake.png' });
  });
});

describe('a product’s picture', () => {
  it('comes from the library, in each width, and wins over the old address', async () => {
    const picture = await upload(demo, 'Mug photo.png', await samples.photo());
    const product = await mug();
    expect(product).toMatchObject({ pictureId: null, picture: null });
    expect(product.pictureUrl).toBe('https://api.test/assets/demo/stoneware-mug.svg');

    const changed = await admin('PATCH', `/stores/${demo}/products/${product.id}`, { pictureId: picture.id });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ pictureId: picture.id, picture: { id: picture.id, width: 1200 } });
    expect(changed.body.pictureUrl).toBe(`https://files.test/public/${picture.key}/1200.webp`);
    // The old address is kept, for when the picture is taken off again.
    expect(changed.body.imageUrl).toBe('/assets/demo/stoneware-mug.svg');

    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({
      action: 'product.changed',
      details: { picture: { from: null, to: 'Mug photo.png' } },
    });

    // The website gets every width, for a srcset, and nothing from the library it does not need.
    await admin('PATCH', `/stores/${demo}/products/${product.id}`, { status: 'active' });
    const shown = (await platform.website()(`/shop/products/${product.slug}`)).body;
    expect(Object.keys(shown.picture).sort()).toEqual(['height', 'sizes', 'width']);
    expect(shown.picture.sizes.map((size: { width: number }) => size.width)).toEqual([160, 480, 1200]);
    expect(shown.pictureUrl).toBe(`https://files.test/public/${picture.key}/1200.webp`);
  });

  it('is shown as used, and cannot be deleted until the product lets it go', async () => {
    const product = await mug();
    const used = (await admin('GET', `/stores/${demo}/media/${product.pictureId}`)).body;
    expect(used.usedBy).toEqual([
      { owner: 'catalog', subject: `product:${product.id}`, place: 'main', label: 'Stoneware mug' },
    ]);
    const listed = (await admin('GET', `/stores/${demo}/media?used=used`)).body.items;
    expect(listed.map((item: Uploaded) => item.id)).toContain(product.pictureId);
    expect(
      (await admin('GET', `/stores/${demo}/media?used=unused`)).body.items.map((i: Uploaded) => i.id),
    ).not.toContain(product.pictureId);

    const refused = await admin('DELETE', `/stores/${demo}/media/${product.pictureId}`);
    expect(refused).toMatchObject({ status: 409, body: { error: { code: 'MEDIA_IN_USE' } } });
    expect(refused.body.error.message).toContain('Stoneware mug');
    expect(await kept(demo, used.key)).toBe(true);

    // Renaming the product renames the use.
    await admin('PATCH', `/stores/${demo}/products/${product.id}`, { title: { en: 'Stoneware mug, green' } });
    const relabelled = (await admin('GET', `/stores/${demo}/media/${product.pictureId}`)).body.usedBy[0];
    expect(relabelled.label).toBe('Stoneware mug, green');

    // Taking it off the product ends the use: the picture stays in the library until someone deletes it.
    const off = await admin('PATCH', `/stores/${demo}/products/${product.id}`, { pictureId: null });
    expect(off.body.pictureUrl).toBe('https://api.test/assets/demo/stoneware-mug.svg');
    expect((await admin('GET', `/stores/${demo}/media/${product.pictureId}`)).body).toMatchObject({ uses: 0 });
    expect(await kept(demo, used.key)).toBe(true);
    expect((await admin('DELETE', `/stores/${demo}/media/${product.pictureId}`)).status).toBe(204);
    expect(await kept(demo, used.key)).toBe(false);
  });

  it('is used once per product, even when the picture is swapped', async () => {
    const [a, b] = [await upload(demo, 'A.png'), await upload(demo, 'B.png')];
    const added = await admin('POST', `/stores/${demo}/products`, {
      title: { en: 'Linen apron' },
      description: {},
      price: 9000,
      status: 'draft',
      imageUrl: null,
      pictureId: a.id,
    });
    expect(added.status).toBe(201);
    expect(added.body.picture.id).toBe(a.id);
    await admin('PATCH', `/stores/${demo}/products/${added.body.id}`, { pictureId: b.id });
    expect((await admin('GET', `/stores/${demo}/media/${a.id}`)).body.uses).toBe(0);
    expect((await admin('GET', `/stores/${demo}/media/${b.id}`)).body.uses).toBe(1);
  });
});

describe('the store logo', () => {
  it('is a library picture, shown instead of the address, and in use while it is the logo', async () => {
    const picture = await upload(demo, 'Logo.png');
    const set = await admin('PATCH', `/stores/${demo}`, { logoPictureId: picture.id });
    expect(set.status).toBe(200);
    expect(set.body.logo).toMatchObject({ id: picture.id, name: 'Logo.png' });
    expect((await admin('GET', '/me')).body.stores[0].logo.id).toBe(picture.id);
    expect((await platform.website()('/shop')).body.logo.sizes).toHaveLength(3);
    expect((await admin('GET', `/stores/${demo}/media/${picture.id}`)).body.usedBy).toEqual([
      { owner: 'core', subject: 'store', place: 'logo', label: 'Store logo' },
    ]);
    expect((await admin('DELETE', `/stores/${demo}/media/${picture.id}`)).status).toBe(409);
    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ action: 'store.changed', details: { logo: { from: null, to: 'Logo.png' } } });

    const off = await admin('PATCH', `/stores/${demo}`, { logoPictureId: null });
    expect(off.body.logo).toBeNull();
    expect((await admin('GET', `/stores/${demo}/media/${picture.id}`)).body.uses).toBe(0);
  });
});

describe('store separation', () => {
  it('never shows, uses, renames or deletes another store’s files', async () => {
    const theirs = await upload(other, 'Their secret.png');
    const product = await mug();

    expect((await admin('GET', `/stores/${demo}/media/${theirs.id}`)).status).toBe(404);
    const search = (await admin('GET', `/stores/${demo}/media?search=secret`)).body.items;
    expect(search).toEqual([]);
    expect((await admin('PATCH', `/stores/${demo}/media/${theirs.id}`, { name: 'Mine now' })).status).toBe(404);
    expect((await admin('DELETE', `/stores/${demo}/media/${theirs.id}`)).status).toBe(404);

    const used = await admin('PATCH', `/stores/${demo}/products/${product.id}`, { pictureId: theirs.id });
    expect(used).toMatchObject({ status: 422, body: { error: { fields: { pictureId: expect.any(String) } } } });
    const logo = await admin('PATCH', `/stores/${demo}`, { logoPictureId: theirs.id });
    expect(logo).toMatchObject({ status: 422, body: { error: { fields: { logoPictureId: expect.any(String) } } } });

    // The database refuses it too, whatever the code does.
    await expect(
      platform.adminQuery(`update products set picture_id = '${theirs.id}' where id = '${product.id}'`),
    ).rejects.toThrow(/foreign key/);

    expect((await admin('GET', `/stores/${other}/media/${theirs.id}`)).body.name).toBe('Their secret.png');
    expect(await kept(other, theirs.key)).toBe(true);
  });
});

describe('who may', () => {
  it('see with media.view, and change only with media.edit', async () => {
    const picture = await upload(demo, 'Who.png');
    await admin('POST', `/stores/${demo}/members`, {
      name: 'Vee',
      email: 'vee@example.com',
      roleId: await roleId('Viewer'),
    });
    const viewer = platform.as('vee@example.com');
    expect((await viewer('GET', `/stores/${demo}/media`)).status).toBe(200);
    expect((await viewer('GET', `/stores/${demo}/media/${picture.id}`)).status).toBe(200);
    expect((await viewer('PATCH', `/stores/${demo}/media/${picture.id}`, { name: 'x' })).status).toBe(403);
    expect((await viewer('DELETE', `/stores/${demo}/media/${picture.id}`)).status).toBe(403);
  });

  it('lets agents look and rename, while deleting waits for a person', async () => {
    const picture = await upload(demo, 'Agent.png');
    const made = await admin('POST', `/stores/${demo}/agents`, {
      name: 'Library bot',
      roleId: await roleId('Manager'),
      days: 7,
    });
    const client = new Client({ name: 'test-agent', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${platform.base}/v1/stores/${demo}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${made.body.key}` } },
      }),
    );
    const text = (result: Awaited<ReturnType<Client['callTool']>>) =>
      JSON.parse((result.content as { text: string }[])[0]!.text);

    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['get_media', 'get_media_by_id', 'patch_media_by_id']));
    const renamed = await client.callTool({
      name: 'patch_media_by_id',
      arguments: { id: picture.id, body: { name: 'Renamed by agent' } },
    });
    expect(text(renamed).name).toBe('Renamed by agent');

    const asked = text(await client.callTool({ name: 'delete_media_by_id', arguments: { id: picture.id } }));
    expect(asked.state).toBe('waiting');
    expect(await kept(demo, picture.key)).toBe(true);
    const approved = await admin('POST', `/stores/${demo}/agents/requests/${asked.requestId}/approve`);
    expect(approved.body).toMatchObject({ state: 'done', answerStatus: 204 });
    expect(await kept(demo, picture.key)).toBe(false);
    await client.close();
  });
});
