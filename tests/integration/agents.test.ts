import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool, connectStore, storeTools } from '../../examples/agents/store.js';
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

async function makeKey(name: string, role: string, store = demo, options: Record<string, unknown> = {}) {
  const made = await admin('POST', `/stores/${store}/agents`, {
    name,
    roleId: await roleId(role, store),
    days: 30,
    ...options,
  });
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

  it('is refused, outside its MCP address, what needs a person: what moves money or cannot be undone', async () => {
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
  it('offers the actions the key’s role allows in the apps switched on, and nothing for people only', async () => {
    const client = await connect((await makeKey('Claude', 'Manager')).key);
    const offered = (await client.listTools()).tools;
    const names = offered.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'get_products',
        'post_products',
        // What a product comes in, and its variants, are set the same way people set them.
        'put_products_by_id_options',
        'patch_products_by_id_variants',
        'get_orders',
        'get_activity',
        'get_approval',
        // Reports are read, rows and records; their files are for people.
        'get_reports',
        'get_reports_by_id',
        'get_reports_by_id_records',
        // Managers may send reports on a schedule, and so may their agents.
        'get_report_schedules',
        'post_report_schedules',
        'post_report_schedules_by_id_send',
      ]),
    );
    for (const refused of [
      'get_reports_by_id_export',
      'get_reports_by_id_records_export',
      'post_agents',
      'post_members',
      'get_agents_requests',
      'post_agents_requests_by_id_approve',
    ]) {
      expect(names).not.toContain(refused);
    }
    // What cannot be undone is offered, and says it waits for a person.
    const move = offered.find((tool) => tool.name === 'post_orders_by_id_move')!;
    expect(move.description).toContain("waits for a person's approval");
    await client.close();

    const viewer = await connect((await makeKey('Reader bot', 'Viewer')).key);
    const tools = (await viewer.listTools()).tools;
    // An app's settings are open to anyone in the store; the app's own permission is checked when they are saved.
    // Anyone may keep dashboards of their own; sharing one needs dashboards.edit, checked when it is saved.
    const changing = tools.filter((tool) => !tool.annotations?.readOnlyHint).map((tool) => tool.name);
    expect(changing).toEqual([
      'delete_dashboards_by_id',
      'patch_dashboards_by_id',
      'post_dashboards',
      'post_dashboards_by_id_parts',
      'put_apps_by_id_settings',
    ]);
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

    // A report is read by its id, dots and all, with a link to the same view for a person.
    const report = await client.callTool({
      name: 'get_reports_by_id',
      arguments: { id: 'sales.sales', query: { period: '30d', group: 'product' } },
    });
    expect(report.isError).toBeFalsy();
    expect(json(report)).toMatchObject({
      report: { id: 'sales.sales' },
      group: { id: 'product' },
      link: expect.stringMatching(/^https:\/\/dashboard\.test\/[a-z0-9-]+\/reports\/sales\.sales\?period=custom&/),
    });
    const escape = await client.callTool({ name: 'get_products_by_id', arguments: { id: '..' } });
    expect(textOf(escape)).toBe('Give id as an id.');
    const unknown = await client.callTool({ name: 'post_agents', arguments: {} });
    expect(textOf(unknown)).toBe('There is no tool named post_agents for this key.');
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

/** One new order, put back to new before each use: orders are only ever made by customers. */
let theOrder: { id: string; number: number } | undefined;
const nextOrder = async () => {
  theOrder ??= (await admin('GET', `/stores/${demo}/orders?status=new`)).body.items[0];
  await platform.adminQuery(`update orders set status = 'new' where id = '${theOrder!.id}'`);
  return theOrder!;
};
const orderStatus = async (id: string) => (await admin('GET', `/stores/${demo}/orders/${id}`)).body.status;
const json = (result: Awaited<ReturnType<Client['callTool']>>) => JSON.parse(textOf(result));
const ask = (client: Client, id: string, status = 'confirmed') =>
  client.callTool({ name: 'post_orders_by_id_move', arguments: { id, body: { status } } });
const adminName = async () => (await admin('GET', '/me')).body.name as string;
const waiting = async (store = demo) => (await admin('GET', `/stores/${store}/agents/requests`)).body;

describe('what an agent asks that needs a person', () => {
  it('waits, unchanged, until a person approves it; then runs once, as the agent', async () => {
    const client = await connect((await makeKey('Orders bot', 'Manager')).key);
    const order = await nextOrder();
    const me = await adminName();
    const asked = await ask(client, order.id);
    expect(asked.isError).toBeFalsy();
    const { state, requestId } = json(asked);
    expect(state).toBe('waiting');
    expect(await orderStatus(order.id)).toBe('new');
    expect(json(await client.callTool({ name: 'get_approval', arguments: { requestId } })).state).toBe('waiting');

    const list = await waiting();
    expect(list.waiting).toBeGreaterThanOrEqual(1);
    expect(list.requests.find((r: { id: string }) => r.id === requestId)).toMatchObject({
      keyName: 'Orders bot',
      action: 'post_orders_by_id_move',
      risk: 'final',
      params: { id: order.id },
      body: { status: 'confirmed' },
      state: 'waiting',
      mayDecide: true,
    });

    const approved = await admin('POST', `/stores/${demo}/agents/requests/${requestId}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ state: 'done', decidedBy: me, answerStatus: 200 });
    expect(await orderStatus(order.id)).toBe('confirmed');
    // Pressed again, or by someone else at the same time: it has already run.
    const again = await admin('POST', `/stores/${demo}/agents/requests/${requestId}/approve`);
    expect(again.body.error.code).toBe('ALREADY_DECIDED');

    const checked = json(await client.callTool({ name: 'get_approval', arguments: { requestId } }));
    expect(checked).toMatchObject({ state: 'done', decidedBy: me, answerStatus: 200 });
    expect(checked.answer.status).toBe('confirmed');

    // Activity: the agent asked, the person approved, and the change is the agent's, approved by the person.
    const entries = (await admin('GET', `/stores/${demo}/activity?limit=3`)).body.items;
    expect(entries.map((e: { action: string; actorName: string }) => `${e.actorName}: ${e.action}`)).toEqual([
      'Orders bot: order.moved',
      `${me}: agent_request.approved`,
      'Orders bot: agent_request.made',
    ]);
    expect(entries[0]).toMatchObject({ byAgent: true, details: { approvedBy: me } });
    // The one-time token is gone, and a made-up one gets nowhere.
    const rows = await platform.adminQuery(`select token_hash from agent_requests where id = '${requestId}'`);
    expect(rows[0]!['token_hash']).toBeNull();
    const madeUp = await platform.call(
      'POST',
      `/stores/${demo}/orders/${order.id}/move`,
      {
        authorization: `Bearer ap_${'x'.repeat(43)}`,
      },
      { status: 'shipped' },
    );
    expect(madeUp.body.error.code).toBe('APPROVAL_NOT_ACCEPTED');
    await client.close();
  });

  it('is checked before it is saved, and fails with the reason when it no longer works', async () => {
    const client = await connect((await makeKey('Orders bot 2', 'Manager')).key);
    const order = await nextOrder();
    const odd = await ask(client, order.id, 'lost');
    expect(odd.isError).toBe(true);
    expect(textOf(odd)).toContain('The body is not right');

    const first = json(await ask(client, order.id)).requestId;
    const second = json(await ask(client, order.id)).requestId;
    await admin('POST', `/stores/${demo}/agents/requests/${first}/approve`);
    const failed = await admin('POST', `/stores/${demo}/agents/requests/${second}/approve`);
    expect(failed.body).toMatchObject({ state: 'failed', answerStatus: 409 });
    expect(JSON.parse(failed.body.answer).error.code).toBe('ORDER_CANNOT_MOVE');
    await client.close();
  });

  it('can be declined, and ends when nobody answers in time or its key stops', async () => {
    const made = await makeKey('Orders bot 3', 'Manager');
    const me = await adminName();
    const client = await connect(made.key);
    const order = await nextOrder();
    const declinedId = json(await ask(client, order.id)).requestId;
    const declined = await admin('POST', `/stores/${demo}/agents/requests/${declinedId}/decline`);
    expect(declined.body).toMatchObject({ state: 'declined', decidedBy: me });
    expect(json(await client.callTool({ name: 'get_approval', arguments: { requestId: declinedId } })).state).toBe(
      'declined',
    );
    expect((await admin('POST', `/stores/${demo}/agents/requests/${declinedId}/approve`)).body.error.code).toBe(
      'ALREADY_DECIDED',
    );

    const lateId = json(await ask(client, order.id)).requestId;
    await platform.adminQuery(
      `update agent_requests set expires_at = now() - interval '1 second' where id = '${lateId}'`,
    );
    expect((await admin('POST', `/stores/${demo}/agents/requests/${lateId}/approve`)).body.error.code).toBe(
      'REQUEST_ENDED',
    );
    const stoppedId = json(await ask(client, order.id)).requestId;
    await client.close();
    await admin('DELETE', `/stores/${demo}/agents/${made.agent.id}`);
    expect((await admin('POST', `/stores/${demo}/agents/requests/${stoppedId}/approve`)).body.error.code).toBe(
      'REQUEST_ENDED',
    );
    const past = (await admin('GET', `/stores/${demo}/agents/requests?show=past`)).body.requests;
    const states = Object.fromEntries(past.map((r: { id: string; state: string }) => [r.id, r.state]));
    expect(states).toMatchObject({ [declinedId]: 'declined', [lateId]: 'ended', [stoppedId]: 'ended' });
    expect((await waiting()).requests.map((r: { id: string }) => r.id)).not.toContain(stoppedId);
    expect(await orderStatus(order.id)).toBe('new');
  });

  it('is decided only by someone who may approve and could do it themselves', async () => {
    const client = await connect((await makeKey('Orders bot 4', 'Manager')).key);
    const order = await nextOrder();
    const requestId = json(await ask(client, order.id)).requestId;
    await client.close();

    const approver = await admin('POST', `/stores/${demo}/roles`, {
      name: 'Approver only',
      permissions: ['agents.approve', 'orders.view'],
    });
    await admin('POST', `/stores/${demo}/members`, { name: 'Ali', email: 'ali@example.com', roleId: approver.body.id });
    const ali = platform.as('ali@example.com');
    const seen = (await ali('GET', `/stores/${demo}/agents/requests`)).body.requests;
    expect(seen.find((r: { id: string }) => r.id === requestId).mayDecide).toBe(false);
    expect((await ali('POST', `/stores/${demo}/agents/requests/${requestId}/approve`)).status).toBe(403);
    expect((await ali('POST', `/stores/${demo}/agents/requests/${requestId}/decline`)).status).toBe(403);
    // Someone without agents.approve does not see the requests at all.
    const maya = platform.as('maya@example.com');
    expect((await maya('GET', `/stores/${demo}/agents/requests`)).status).toBe(403);
    // Nor may an agent, even an owner's.
    const owner = agent((await makeKey('Owner bot 2', 'Owner')).key);
    expect((await owner('POST', `/stores/${demo}/agents/requests/${requestId}/approve`)).body.error.code).toBe(
      'PEOPLE_ONLY',
    );
    expect(await orderStatus(order.id)).toBe('new');
  });

  it('stays in its store, and with the key that asked', async () => {
    const client = await connect((await makeKey('Orders bot 5', 'Manager')).key);
    const order = await nextOrder();
    const requestId = json(await ask(client, order.id)).requestId;
    await client.close();

    const nosy = await connect((await makeKey('Nosy bot', 'Manager')).key);
    const peek = await nosy.callTool({ name: 'get_approval', arguments: { requestId } });
    expect(peek.isError).toBe(true);
    expect(textOf(peek)).toContain('REQUEST_NOT_FOUND');
    await nosy.close();

    expect((await waiting(other)).requests).toEqual([]);
    expect((await admin('POST', `/stores/${other}/agents/requests/${requestId}/approve`)).body.error.code).toBe(
      'REQUEST_NOT_FOUND',
    );
    expect(await orderStatus(order.id)).toBe('new');
  });
});

describe('a key that may act without asking', () => {
  it('takes what it was allowed at once, and still waits for the rest', async () => {
    const free = await connect((await makeKey('Trusted bot', 'Manager', demo, { withoutApproval: ['final'] })).key);
    const order = await nextOrder();
    const moved = await ask(free, order.id);
    expect(moved.isError).toBeFalsy();
    expect(json(moved).status).toBe('confirmed');
    const tool = (await free.listTools()).tools.find((each) => each.name === 'post_orders_by_id_move')!;
    expect(tool.description).not.toContain('approval');
    await free.close();
    await nextOrder(); // Back to new, for the tests after these.

    const listed = (await admin('GET', `/stores/${demo}/agents`)).body.keys;
    expect(listed.find((k: { name: string }) => k.name === 'Trusted bot')).toMatchObject({
      withoutApproval: ['final'],
      callsPerHour: 600,
    });
  });

  it('is made only by someone who may approve', async () => {
    const maya = platform.as('maya@example.com');
    const refused = await maya('POST', `/stores/${demo}/agents`, {
      name: 'Bold reader',
      roleId: await roleId('Product reader'),
      days: 7,
      withoutApproval: ['money'],
    });
    expect(refused.status).toBe(403);
  });
});

describe('the calls a key may make in an hour', () => {
  it('are counted per key, and refused past the limit', async () => {
    const tiny = await makeKey('Tiny bot', 'Viewer', demo, { callsPerHour: 10 });
    const call = agent(tiny.key);
    for (let i = 0; i < 10; i++) expect((await call('GET', `/stores/${demo}/products`)).status).toBe(200);
    const eleventh = await call('GET', `/stores/${demo}/products`);
    expect(eleventh.status).toBe(429);
    expect(eleventh.body.error.code).toBe('TOO_MANY_CALLS');
    // Its MCP address still answers what tools there are; a tool call is refused.
    const client = await connect(tiny.key);
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
    const refused = await client.callTool({ name: 'get_products', arguments: {} });
    expect(textOf(refused)).toContain('TOO_MANY_CALLS');
    await client.close();
    // Another key has its own count.
    expect((await agent((await makeKey('Other tiny', 'Viewer')).key)('GET', `/stores/${demo}/products`)).status).toBe(
      200,
    );
    const odd = await admin('POST', `/stores/${demo}/agents`, {
      name: 'Odd',
      roleId: await roleId('Viewer'),
      days: 7,
      callsPerHour: 1,
    });
    expect(odd.body.error.fields).toHaveProperty('callsPerHour');
  });
});

describe('the examples in examples/agents', () => {
  it('list the key’s tools and call one, with the MCP SDK', async () => {
    const { key } = await makeKey('Example agent', 'Viewer');
    const client = await connectStore({ address: `${platform.base}/v1/stores/${demo}/mcp`, key });
    const tools = await storeTools(client);
    expect(tools).toContainEqual({ name: 'get_products', title: expect.any(String), reads: true });
    expect(tools.find((tool) => tool.name === 'put_apps_by_id_settings')?.reads).toBe(false);

    const found = await callTool(client, 'get_products', { query: { search: 'mug', limit: 5 } });
    expect(found.failed).toBe(false);
    expect(JSON.parse(found.text).items[0].title.en).toContain('mug');
    const refused = await callTool(client, 'post_products', { body: lamp('Not mine') });
    expect(refused).toMatchObject({ failed: true, text: 'There is no tool named post_products for this key.' });
    await client.close();

    await expect(
      connectStore({ address: `${platform.base}/v1/stores/${demo}/mcp`, key: `ak_${'x'.repeat(43)}` }),
    ).rejects.toThrow();
  });

  it('list the tools with nothing but curl, with no session opened first', async () => {
    const { key } = await makeKey('Curl agent', 'Viewer');
    const script = fileURLToPath(new URL('../../examples/agents/tools.sh', import.meta.url));
    const { stdout } = await promisify(execFile)('sh', [script], {
      env: { ...process.env, STORE_MCP_ADDRESS: `${platform.base}/v1/stores/${demo}/mcp`, STORE_AGENT_SECRET: key },
    });
    const answer = JSON.parse(stdout) as { result: { tools: { name: string }[] } };
    expect(answer.result.tools.map((tool) => tool.name)).toContain('get_products');

    const wrong = promisify(execFile)('sh', [script], {
      env: { ...process.env, STORE_MCP_ADDRESS: `${platform.base}/v1/stores/${demo}/mcp`, STORE_AGENT_SECRET: 'ak_x' },
    });
    await expect(wrong).rejects.toMatchObject({ code: 22 });
  });
});
