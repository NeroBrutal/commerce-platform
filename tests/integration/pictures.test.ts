import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import sharp from 'sharp';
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

/** Sends a file as the request's body, the way the dashboard will. */
async function upload(store: string, body: Uint8Array, type: string, authorization?: string, name?: string) {
  const query = name ? `?name=${encodeURIComponent(name)}` : '';
  const response = await fetch(`${platform.base}/v1/stores/${store}/pictures${query}`, {
    method: 'POST',
    headers: {
      'content-type': type,
      ...(authorization === undefined ? { authorization: `Bearer ${await platform.token(ADMIN.email)}` } : {}),
      ...(authorization ? { authorization } : {}),
    },
    body: new Uint8Array(body),
  });
  return { status: response.status, body: await response.json() };
}

const roleId = async (name: string) =>
  (await admin('GET', `/stores/${demo}/roles`)).body.find((role: { name: string }) => role.name === name).id;

describe('uploading a picture', () => {
  it('keeps it as WebP in each width, in the store’s public files, and says so in Activity', async () => {
    const sent = await upload(demo, await samples.photo(), 'image/jpeg', undefined, 'Green mug.jpg');
    expect(sent.status).toBe(201);
    expect(sent.body.key).toMatch(new RegExp(`^stores/${demo}/pictures/[0-9a-f-]{36}$`));
    expect(sent.body).toMatchObject({ width: 1200, height: 600 });
    expect(sent.body.sizes.map((size: { width: number }) => size.width)).toEqual([160, 480, 1200]);
    expect(sent.body.sizes[0].url).toBe(`https://files.test/public/${sent.body.key}/160.webp`);

    const kept = await platform.storage.read(demo, 'public', `${sent.body.key}/480.webp`);
    expect(kept.contentType).toBe('image/webp');
    expect(await sharp(kept.body).metadata()).toMatchObject({ format: 'webp', width: 480, height: 240 });

    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ action: 'picture.uploaded', subject: 'Green mug.jpg' });
  });

  it('takes only pictures, judged by what they are, up to their limits', async () => {
    expect((await upload(demo, await samples.svg(), 'image/svg+xml')).body.error.code).toBe('NOT_A_PICTURE');
    // Named a picture, but is not one.
    expect((await upload(demo, Buffer.from('hello'), 'image/png')).body.error.code).toBe('NOT_A_PICTURE');
    expect((await upload(demo, await samples.tiny(), 'text/plain')).status).toBe(415);
    expect((await upload(demo, await samples.bomb(), 'image/png')).body.error.code).toBe('PICTURE_TOO_LARGE');
    const big = await upload(demo, new Uint8Array(21 * 1024 * 1024), 'image/jpeg');
    expect(big).toMatchObject({ status: 413, body: { error: { code: 'FILE_TOO_BIG' } } });
  });

  it('needs a person or key of the store whose role may upload', async () => {
    const picture = await samples.tiny();
    expect((await upload(demo, picture, 'image/png', '')).status).toBe(401);

    await admin('POST', `/stores/${demo}/members`, {
      name: 'Vee',
      email: 'vee@example.com',
      roleId: await roleId('Viewer'),
    });
    await admin('POST', `/stores/${demo}/members`, {
      name: 'Max',
      email: 'max@example.com',
      roleId: await roleId('Manager'),
    });
    const as = async (email: string) => `Bearer ${await platform.token(email)}`;
    expect((await upload(demo, picture, 'image/png', await as('vee@example.com'))).status).toBe(403);
    expect((await upload(demo, picture, 'image/png', await as('max@example.com'))).status).toBe(201);
    // Another store answers like one that does not exist, and keeps nothing.
    const elsewhere = await upload(other, picture, 'image/png', await as('max@example.com'));
    expect(elsewhere.body.error.code).toBe('STORE_NOT_FOUND');
  });

  it('is not one of the tools agents are offered', async () => {
    const made = await admin('POST', `/stores/${demo}/agents`, {
      name: 'Picture bot',
      roleId: await roleId('Manager'),
      days: 7,
    });
    const client = new Client({ name: 'test-agent', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${platform.base}/v1/stores/${demo}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${made.body.key}` } },
      }),
    );
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toContain('get_products');
    expect(names).not.toContain('post_pictures');
    await client.close();
  });
});
