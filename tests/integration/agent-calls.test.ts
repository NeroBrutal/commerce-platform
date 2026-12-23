import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forgetOldAgentCalls } from '../../apps/worker/dist/relay.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let demo: string;
let other: string;

interface Call {
  id: string;
  keyId: string;
  keyName: string;
  action: string;
  summary: string;
  risk: string;
  params: Record<string, string>;
  result: string;
  status: number | null;
  code: string | null;
  requestId: string | null;
  agentRequestId: string | null;
  agentRequestStatus: string | null;
  ms: number;
  at: string;
}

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
  other = (
    await admin('POST', '/stores', {
      slug: 'calls-other',
      name: 'Other store',
      country: 'KW',
      currency: 'KWD',
      languages: ['ar'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    })
  ).body.id;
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
  return { key: made.body.key as string, id: made.body.agent.id as string };
}

const agent = (key: string) => (method: string, path: string, body?: unknown) =>
  platform.call(method, path, { authorization: `Bearer ${key}` }, body);

async function connect(key: string) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${platform.base}/v1/stores/${demo}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    }),
  );
  return client;
}

/** A key's calls, newest first, once as many as expected are recorded: a call is recorded after its answer. */
async function callsOf(keyId: string, expected: number, store = demo): Promise<Call[]> {
  for (let tries = 0; ; tries++) {
    const calls = (await admin('GET', `/stores/${store}/agents/calls?key=${keyId}`)).body.items as Call[];
    if (calls.length >= expected || tries === 40) return calls;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('the record of agents’ calls', () => {
  it('keeps every call: which key, which action, when, and how it ended', async () => {
    const { key, id } = await makeKey('Recorder', 'Manager');
    const call = agent(key);
    const made = await call('POST', `/stores/${demo}/products`, lamp('Recorded lamp'));
    expect(made.status).toBe(201);
    await call('GET', `/stores/${demo}/products/${made.body.id}`);
    expect((await call('POST', `/stores/${demo}/products`, { title: 'not right' })).status).toBe(422);
    const client = await connect(key);
    expect((await client.callTool({ name: 'get_orders', arguments: {} })).isError).toBeFalsy();
    await client.close();

    const calls = await callsOf(id, 4);
    expect(calls.map((each) => `${each.action} ${each.result} ${each.status}`)).toEqual([
      'get_orders done 200',
      'post_products failed 422',
      'get_products_by_id done 200',
      'post_products done 201',
    ]);
    expect(calls[1]).toMatchObject({ code: 'INVALID_INPUT', keyName: 'Recorder', risk: 'change' });
    expect(calls[2]).toMatchObject({ params: { id: made.body.id }, summary: expect.any(String), code: null });
    for (const each of calls) {
      expect(each.requestId).toMatch(/^[\da-f-]{36}$/);
      expect(each.ms).toBeGreaterThanOrEqual(0);
    }
    // Its MCP address is not an action: only the tool's call is kept.
    expect(calls.some((each) => each.action.includes('mcp'))).toBe(false);
    // The key shows how much it was used.
    const keys = (await admin('GET', `/stores/${demo}/agents`)).body.keys;
    expect(keys.find((each: { id: string }) => each.id === id).callsToday).toBe(4);
  });

  it('keeps refusals with their reason', async () => {
    const viewer = await makeKey('Refused viewer', 'Viewer', demo, { callsPerHour: 10 });
    const owner = await makeKey('Refused owner', 'Owner');
    const manager = await makeKey('Refused manager', 'Manager');
    expect((await agent(viewer.key)('POST', `/stores/${demo}/products`, lamp('No'))).status).toBe(403);
    expect((await agent(owner.key)('POST', `/stores/${demo}/members`, {})).body.error.code).toBe('PEOPLE_ONLY');
    const order = (await admin('GET', `/stores/${demo}/orders`)).body.items[0];
    const move = await agent(manager.key)('POST', `/stores/${demo}/orders/${order.id}/move`, { status: 'shipped' });
    expect(move.body.error.code).toBe('NEEDS_APPROVAL');
    await admin('PUT', `/stores/${demo}/apps/sales`, { enabled: false });
    expect((await agent(manager.key)('GET', `/stores/${demo}/orders`)).body.error.code).toBe('APP_IS_OFF');
    await admin('PUT', `/stores/${demo}/apps/sales`, { enabled: true });
    // The refused call above counts toward the key's hour too: nine more reach its ten.
    for (let i = 0; i < 9; i++) await agent(viewer.key)('GET', `/stores/${demo}/products`);
    expect((await agent(viewer.key)('GET', `/stores/${demo}/products`)).status).toBe(429);

    const codes = (calls: Call[]) => calls.filter((each) => each.result === 'refused').map((each) => each.code);
    expect(codes(await callsOf(viewer.id, 11))).toEqual(['TOO_MANY_CALLS', 'FORBIDDEN']);
    expect(codes(await callsOf(owner.id, 1))).toEqual(['PEOPLE_ONLY']);
    expect(codes(await callsOf(manager.id, 2))).toEqual(['APP_IS_OFF', 'NEEDS_APPROVAL']);
    const refused = await admin('GET', `/stores/${demo}/agents/calls?result=refused&limit=100`);
    expect(refused.body.items.every((each: Call) => each.result === 'refused')).toBe(true);
    // A made-up key belongs to no store and no key: nothing to keep.
    const before = (await platform.adminQuery('select count(*)::int as n from agent_calls'))[0]!['n'];
    await agent(`ak_${'x'.repeat(43)}`)('GET', `/stores/${demo}/products`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await platform.adminQuery('select count(*)::int as n from agent_calls'))[0]!['n']).toBe(before);
  });

  it('keeps a request saved for a person as waiting, and its approved run with it', async () => {
    const { key, id } = await makeKey('Asking bot', 'Manager');
    const client = await connect(key);
    const order = (await admin('GET', `/stores/${demo}/orders?status=new`)).body.items[0];
    await platform.adminQuery(`update orders set status = 'new' where id = '${order.id}'`);
    const asked = await client.callTool({
      name: 'post_orders_by_id_move',
      arguments: { id: order.id, body: { status: 'confirmed' } },
    });
    const { requestId } = JSON.parse((asked.content as { text: string }[])[0]!.text);
    let [waiting] = await callsOf(id, 1);
    expect(waiting).toMatchObject({
      action: 'post_orders_by_id_move',
      risk: 'final',
      result: 'waiting',
      status: null,
      params: { id: order.id },
      agentRequestId: requestId,
      agentRequestStatus: 'waiting',
    });

    await admin('POST', `/stores/${demo}/agents/requests/${requestId}/approve`);
    await client.callTool({ name: 'get_approval', arguments: { requestId } });
    const calls = await callsOf(id, 3);
    expect(calls.map((each) => `${each.action} ${each.result}`)).toEqual([
      'get_approval done',
      'post_orders_by_id_move done',
      'post_orders_by_id_move waiting',
    ]);
    expect(calls[1]).toMatchObject({ agentRequestId: requestId, status: 200 });
    [, , waiting] = calls;
    expect(waiting!.agentRequestStatus).toBe('done');
    await client.close();
  });

  it('leads from a change to exactly what it changed in Activity', async () => {
    const { key, id } = await makeKey('Changer', 'Manager');
    await agent(key)('POST', `/stores/${demo}/products`, lamp('Traced lamp'));
    const [made] = await callsOf(id, 1);
    const changed = (await admin('GET', `/stores/${demo}/activity?request=${made!.requestId}`)).body.items;
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ actorName: 'Changer', byAgent: true, subject: 'Traced lamp' });
  });

  it('keeps nothing that was sent or answered', async () => {
    const { key, id } = await makeKey('Private bot', 'Manager');
    const made = await agent(key)('POST', `/stores/${demo}/products`, lamp('Secret name 7731'));
    await agent(key)('GET', `/stores/${demo}/products/${made.body.id}`);
    await callsOf(id, 2);
    const rows = await platform.adminQuery(`select * from agent_calls where key_id = '${id}'`);
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain('Secret name 7731');
    expect(JSON.stringify(rows)).not.toContain('12000');
  });

  it('stays in its store, and only for people who manage agents', async () => {
    const theirs = await makeKey('Their bot', 'Manager', other);
    await agent(theirs.key)('GET', `/stores/${other}/products`);
    expect(await callsOf(theirs.id, 1, other)).toHaveLength(1);
    // Not among this store's calls, even when asked for by its key.
    expect((await admin('GET', `/stores/${demo}/agents/calls?key=${theirs.id}`)).body.items).toEqual([]);
    const all = (await admin('GET', `/stores/${demo}/agents/calls?limit=100`)).body.items as Call[];
    expect(all.some((each) => each.keyName === 'Their bot')).toBe(false);

    await admin('POST', `/stores/${demo}/members`, {
      name: 'Vera',
      email: 'vera@example.com',
      roleId: await roleId('Viewer'),
    });
    expect((await platform.as('vera@example.com')('GET', `/stores/${demo}/agents/calls`)).status).toBe(403);
    // Nor can the API change or remove a call.
    const owner = await platform.adminQuery(
      "select has_table_privilege('commerce_api', 'agent_calls', 'UPDATE') as up, has_table_privilege('commerce_api', 'agent_calls', 'DELETE') as del",
    );
    expect(owner[0]).toEqual({ up: false, del: false });
  });

  it('forgets calls after 90 days', async () => {
    const { key, id } = await makeKey('Old bot', 'Viewer');
    await agent(key)('GET', `/stores/${demo}/products`);
    await agent(key)('GET', `/stores/${demo}/products`);
    const [newer, older] = await callsOf(id, 2);
    await platform.adminQuery(`update agent_calls set at = now() - interval '91 days' where id = '${older!.id}'`);
    await forgetOldAgentCalls(platform.everyStore);
    expect((await callsOf(id, 1)).map((each) => each.id)).toEqual([newer!.id]);
  });
});
