import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let demo: string;
let other: string;

const OTHER_STORE = {
  slug: 'other',
  name: 'Other store',
  country: 'KW',
  currency: 'KWD',
  languages: ['ar'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};
const lamp = (name: string) => ({
  title: { en: name, ar: '' },
  description: {},
  price: 12000,
  status: 'draft',
  imageUrl: null,
});

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  demo = (await admin('GET', '/me')).body.stores[0].id;
  other = (await admin('POST', '/stores', OTHER_STORE)).body.id;
});
afterAll(() => platform?.stop());

const roleId = async (name: string, store = demo): Promise<string> =>
  (await admin('GET', `/stores/${store}/roles`)).body.find((role: { name: string }) => role.name === name).id;

async function makeKey(name: string, role: string, store = demo) {
  const made = await admin('POST', `/stores/${store}/agents`, { name, roleId: await roleId(role, store), days: 30 });
  expect(made.status).toBe(201);
  return made.body as { key: string; address: string; agent: { id: string } };
}

/** Calls the API as an agent, with its key. */
const agent = (key: string) => (method: string, path: string, body?: unknown) =>
  platform.call(method, path, { authorization: `Bearer ${key}` }, body);

async function connect(key: string, store = demo) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${platform.base}/v1/stores/${store}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${key}` } },
  });
  await client.connect(transport);
  return client;
}

const textOf = (result: Awaited<ReturnType<Client['callTool']>>) =>
  (result.content as { type: string; text: string }[])[0]!.text;

describe('agent keys', () => {
  it('are shown once, kept only as a hash, and come with the store’s address', async () => {
    const { key, address } = await makeKey('Stock helper', 'Manager');
    expect(key).toMatch(/^ak_[\w-]{43}$/);
    expect(address).toBe(`https://api.test/v1/stores/${demo}/mcp`);

    const listed = await admin('GET', `/stores/${demo}/agents`);
    expect(JSON.stringify(listed.body)).not.toContain(key);
    expect(listed.body.keys[0]).toMatchObject({ name: 'Stock helper', roleName: 'Manager', state: 'active' });
    const rows = await platform.adminQuery(`select key_hash from agent_keys where name = 'Stock helper'`);
    expect(rows[0]!['key_hash']).toBe(createHash('sha256').update(key).digest('hex'));
  });

  it('never carry more than the person who makes them holds', async () => {
    const maker = await admin('POST', `/stores/${demo}/roles`, {
      name: 'Agent maker',
      permissions: ['agents.edit', 'products.view'],
    });
    await admin('POST', `/stores/${demo}/roles`, { name: 'Product reader', permissions: ['products.view'] });
    await admin('POST', `/stores/${demo}/members`, { name: 'Maya', email: 'maya@example.com', roleId: maker.body.id });
    const maya = platform.as('maya@example.com');

    const reader = await maya('POST', `/stores/${demo}/agents`, {
      name: 'Reader',
      roleId: await roleId('Product reader'),
      days: 7,
    });
    expect(reader.status).toBe(201);
    const owner = await maya('POST', `/stores/${demo}/agents`, {
      name: 'Boss',
      roleId: await roleId('Owner'),
      days: 7,
    });
    expect(owner.status).toBe(403);
    // Maya cannot see the team's roles, but can see which ones she may give a key.
    expect((await maya('GET', `/stores/${demo}/roles`)).status).toBe(403);
    const offered = (await maya('GET', `/stores/${demo}/agents`)).body.roles;
    expect(
      offered.filter((role: { mayGive: boolean }) => role.mayGive).map((role: { name: string }) => role.name),
    ).toEqual(['Agent maker', 'Product reader']);
    const odd = await maya('POST', `/stores/${demo}/agents`, { name: 'x', roleId: await roleId('Owner'), days: 12 });
    expect(odd.body.error.fields).toHaveProperty('days');
  });
});

describe('an agent with a key', () => {
  it('takes the actions its role allows, and its changes show in Activity under the key’s name', async () => {
    const manager = agent((await makeKey('Catalog bot', 'Manager')).key);
    expect((await manager('GET', `/stores/${demo}/products`)).status).toBe(200);
    const added = await manager('POST', `/stores/${demo}/products`, lamp('Brass lamp'));
    expect(added.status).toBe(201);

    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ actorName: 'Catalog bot', byAgent: true, subject: 'Brass lamp' });

    const viewer = agent((await makeKey('Looker', 'Viewer')).key);
    expect((await viewer('GET', `/stores/${demo}/products`)).status).toBe(200);
    expect((await viewer('POST', `/stores/${demo}/products`, lamp('Tin lamp'))).status).toBe(403);
  });

  it('is refused what moves money, cannot be undone, or is for people only', async () => {
    const owner = agent((await makeKey('Owner bot', 'Owner')).key);
    const [order] = (await owner('GET', `/stores/${demo}/orders?status=new`)).body.items;
    const moved = await owner('POST', `/stores/${demo}/orders/${order.id}/move`, { status: 'confirmed' });
    expect(moved.body.error.code).toBe('NEEDS_APPROVAL');
    const key = await owner('POST', `/stores/${demo}/agents`, { name: 'Copy', roleId: await roleId('Owner'), days: 7 });
    expect(key.body.error.code).toBe('PEOPLE_ONLY');
    const person = await owner('POST', `/stores/${demo}/members`, {
      name: 'Sam',
      email: 'sam@example.com',
      roleId: await roleId('Owner'),
    });
    expect(person.body.error.code).toBe('PEOPLE_ONLY');
    // Nothing outside its store, and nothing that is a person's own.
    expect((await owner('GET', '/me')).status).toBe(403);
    expect((await owner('POST', '/stores', { ...OTHER_STORE, slug: 'third' })).status).toBe(403);
  });

  it('cannot reach another store with its key', async () => {
    const { key } = await makeKey('Demo only', 'Owner');
    const intruder = agent(key);
    expect((await intruder('GET', `/stores/${other}/products`)).body.error.code).toBe('AGENT_KEY_NOT_ACCEPTED');
    expect((await intruder('GET', `/stores/${other}`)).status).toBe(401);
    await expect(connect(key, other)).rejects.toThrow();
    // And a key of the other store does not reach this one.
    const theirs = agent((await makeKey('Other bot', 'Owner', other)).key);
    expect((await theirs('GET', `/stores/${demo}/products`)).status).toBe(401);
    expect((await theirs('GET', `/stores/${other}/products`)).status).toBe(200);
  });

  it('stops at once when its key is cancelled or ends', async () => {
    const made = await makeKey('Short lived', 'Viewer');
    const short = agent(made.key);
    expect((await short('GET', `/stores/${demo}/products`)).status).toBe(200);
    expect((await admin('DELETE', `/stores/${demo}/agents/${made.agent.id}`)).status).toBe(204);
    expect((await short('GET', `/stores/${demo}/products`)).status).toBe(401);

    const ending = await makeKey('Ending', 'Viewer');
    await platform.adminQuery(`update agent_keys set expires_at = now() - interval '1 second' where name = 'Ending'`);
    expect((await agent(ending.key)('GET', `/stores/${demo}/products`)).status).toBe(401);
    const states = (await admin('GET', `/stores/${demo}/agents`)).body.keys.map(
      (k: { name: string; state: string }) => `${k.name}:${k.state}`,
    );
    expect(states).toEqual(expect.arrayContaining(['Short lived:cancelled', 'Ending:expired']));
    // A made-up key, or a person's sign-in on the MCP address, gets the same answer.
    expect((await agent(`ak_${'x'.repeat(43)}`)('GET', `/stores/${demo}/products`)).status).toBe(401);
    const signedIn = await platform.call('POST', `/stores/${demo}/mcp`, {
      authorization: `Bearer ${await platform.token(ADMIN.email)}`,
    });
    expect(signedIn.status).toBe(401);
  });

  it('keeps the role it was given until the key is cancelled', async () => {
    const role = await admin('POST', `/stores/${demo}/roles`, { name: 'Helper', permissions: ['products.view'] });
    const made = await makeKey('Helper bot', 'Helper');
    expect((await admin('DELETE', `/stores/${demo}/roles/${role.body.id}`)).body.error.code).toBe('ROLE_IN_USE');
    await admin('DELETE', `/stores/${demo}/agents/${made.agent.id}`);
    expect((await admin('DELETE', `/stores/${demo}/roles/${role.body.id}`)).status).toBe(204);
  });
});

describe("the store's MCP address", () => {
  it('offers the actions the key’s role allows in the apps switched on, and nothing that needs a person', async () => {
    const client = await connect((await makeKey('Claude', 'Manager')).key);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['get_products', 'post_products', 'get_orders', 'get_activity']));
    for (const refused of ['post_orders_by_id_move', 'post_agents', 'delete_connectors_by_id', 'post_members']) {
      expect(names).not.toContain(refused);
    }
    await client.close();

    const viewer = await connect((await makeKey('Reader bot', 'Viewer')).key);
    const tools = (await viewer.listTools()).tools;
    // An app's settings are open to anyone in the store; the app's own permission is checked when they are saved.
    const changing = tools.filter((tool) => !tool.annotations?.readOnlyHint).map((tool) => tool.name);
    expect(changing).toEqual(['put_apps_by_id_settings']);
    const refused = await viewer.callTool({ name: 'put_apps_by_id_settings', arguments: { id: 'sales', body: {} } });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain('FORBIDDEN');
    await viewer.close();
  });

  it('takes an action through the same checks as the dashboard', async () => {
    const client = await connect((await makeKey('Claude 2', 'Manager')).key);
    const found = await client.callTool({ name: 'get_products', arguments: { query: { search: 'mug', limit: 5 } } });
    expect(found.isError).toBeFalsy();
    expect(JSON.parse(textOf(found)).items[0].title.en).toContain('mug');

    const added = await client.callTool({ name: 'post_products', arguments: { body: lamp('Copper lamp') } });
    const product = JSON.parse(textOf(added));
    expect(product.slug).toBe('copper-lamp');
    const [entry] = (await admin('GET', `/stores/${demo}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ actorName: 'Claude 2', byAgent: true, subject: 'Copper lamp' });

    const wrong = await client.callTool({
      name: 'patch_products_by_id',
      arguments: { id: product.id, body: { price: -1 } },
    });
    expect(wrong.isError).toBe(true);
    expect(JSON.parse(textOf(wrong)).error.fields).toHaveProperty('price');

    const escape = await client.callTool({ name: 'get_products_by_id', arguments: { id: '..' } });
    expect(textOf(escape)).toBe('Give id as an id.');
    const unknown = await client.callTool({ name: 'post_orders_by_id_move', arguments: { id: product.id } });
    expect(unknown.isError).toBe(true);
    await client.close();
  });

  it('stops offering an app’s actions while the app is off', async () => {
    const key = (await makeKey('Seller', 'Manager')).key;
    await admin('PUT', `/stores/${demo}/apps/sales`, { enabled: false });
    const client = await connect(key);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toContain('get_products');
    expect(names).not.toContain('get_orders');
    await client.close();
    await admin('PUT', `/stores/${demo}/apps/sales`, { enabled: true });
  });
});
