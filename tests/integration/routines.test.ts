import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SecretBox, type TaskTools } from '@commerce/core';
import type { Type } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleEvent } from '../../apps/worker/dist/handle.js';
import { relayEvents, type EventJob } from '../../apps/worker/dist/relay.js';
import type * as Providers from '../../modules/dist/ai/server/providers.js';
import { runDue } from '../../modules/dist/ai/server/routine-runner.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

const GOOD_KEY = 'sk-good-key-for-tests-1234';
let platform: Platform;
let service: Server;
let demo: string;
let other: string;
let admin: ReturnType<Platform['as']>;
let tools: TaskTools;
let providers: Providers.AiProviders;
let asked: Record<string, unknown>[] = [];
/** What the stand-in AI answers, worked out from what it was sent. */
let reply: (body: Record<string, unknown>) => object;

/** Stands in for Anthropic, so that no test ever calls a real AI. */
function standIn() {
  return createServer((request, response) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      const send = (status: number, body: object) =>
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      const key = request.headers['x-api-key'] ?? request.headers.authorization?.replace('Bearer ', '');
      if (key !== GOOD_KEY) return send(401, { error: { type: 'authentication_error' } });
      if (request.url!.includes('/models'))
        return send(200, { data: [{ id: 'claude-opus-5-5', created: 1 }], has_more: false });
      const body = JSON.parse(text) as Record<string, unknown>;
      asked.push(body);
      return send(200, reply(body));
    });
  });
}
const words = (text: string) => ({
  type: 'message',
  role: 'assistant',
  stop_reason: 'end_turn',
  content: [{ type: 'text', text }],
});
const useTools = (...calls: [string, Record<string, unknown>][]) => ({
  type: 'message',
  role: 'assistant',
  stop_reason: 'tool_use',
  content: calls.map(([name, input], index) => ({ type: 'tool_use', id: `tool_${index}`, name, input })),
});
/** Uses the tools first, then reports. */
const thenReport =
  (report: string, ...calls: [string, Record<string, unknown>][]) =>
  (body: Record<string, unknown>) =>
    (body['messages'] as unknown[]).length > 1 ? words(report) : useTools(...calls);
const toolResults = (body: Record<string, unknown>) =>
  (body['messages'] as { content: unknown }[]).at(-1)!.content as { content: string; is_error?: boolean }[];

const roleId = async (name: string, store = demo) =>
  (await admin('GET', `/stores/${store}/roles`)).body.find((role: { name: string }) => role.name === name).id;
const daily = { kind: 'day', time: '08:00' };
async function makeRoutine(name: string, input: Record<string, unknown> = {}, store = demo) {
  const made = await admin('POST', `/stores/${store}/ai/routines`, {
    name,
    instructions: 'List the orders that are not shipped yet.',
    roleId: await roleId('Manager', store),
    timeZone: 'Asia/Dubai',
    trigger: daily,
    ...input,
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return routineNamed(name, store);
}
const routinesOf = async (store = demo) => (await admin('GET', `/stores/${store}/ai/routines`)).body;
const routineNamed = async (name: string, store = demo) =>
  (await routinesOf(store)).routines.find((routine: { name: string }) => routine.name === name);
const runsOf = async (id: string) => (await admin('GET', `/stores/${demo}/ai/routines/${id}/runs`)).body.items;

/** Does what the worker does with the events announced so far. */
async function deliverEvents() {
  const jobs: EventJob[] = [];
  const queue = { addBulk: async (added: { data: EventJob }[]) => void jobs.push(...added.map((job) => job.data)) };
  while ((await relayEvents(platform.everyStore, queue as never, platform.modules)) > 0);
  for (const job of jobs) await handleEvent(platform.db, platform.modules, platform.files, job);
}

beforeAll(async () => {
  platform = await startPlatform();
  service = standIn();
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  const file = pathToFileURL(join(import.meta.dirname, '../../modules/dist/ai/server/providers.js')).href;
  const { AiProviders, AnthropicProvider } = (await import(/* @vite-ignore */ file)) as typeof Providers;
  providers = platform.app.get(AiProviders as Type<Providers.AiProviders>, { strict: false });
  const standInAi = new AnthropicProvider(url);
  providers.get = () => standInAi;
  tools = {
    db: platform.db,
    everyStore: platform.everyStore,
    secrets: platform.app.get(SecretBox),
    apiUrl: platform.base,
  };
  admin = platform.as(ADMIN.email);
  demo = (await admin('GET', '/me')).body.stores[0].id;
  const connected = await admin('PUT', `/stores/${demo}/ai`, {
    provider: 'anthropic',
    key: GOOD_KEY,
    model: 'claude-opus-5-5',
  });
  expect(connected.status, JSON.stringify(connected.body)).toBe(200);
  other = (
    await admin('POST', '/stores', {
      slug: 'routines-other',
      name: 'Other store',
      country: 'KW',
      currency: 'KWD',
      languages: ['ar'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    })
  ).body.id;
  // Events from setting up the demo store are not what these tests are about.
  await deliverEvents();
});
afterAll(async () => {
  service?.close();
  await platform?.stop();
});
beforeEach(() => {
  asked = [];
});

describe('routines', () => {
  it('are made with a key of their own, a role the maker may give, and the next time they run', async () => {
    const routine = await makeRoutine('Morning orders');
    expect(routine).toMatchObject({
      roleName: 'Manager',
      timeZone: 'Asia/Dubai',
      trigger: daily,
      paused: false,
      key: { state: 'active' },
      lastRun: null,
      runsToday: 0,
    });
    // 08:00 in Dubai is 04:00 in UTC, within the next day.
    const next = new Date(routine.nextAt);
    expect(next.getUTCHours()).toBe(4);
    expect(next.getTime() - Date.now()).toBeLessThanOrEqual(24 * 60 * 60_000);
    const keys = (await admin('GET', `/stores/${demo}/agents`)).body.keys;
    expect(keys.find((key: { id: string }) => key.id === routine.key.id)).toMatchObject({
      name: 'Morning orders (routine)',
      roleName: 'Manager',
      state: 'active',
    });
    // Its key is kept locked, never as it is.
    const [saved] = await platform.adminQuery(`select locked_key from routines where id = '${routine.id}'`);
    expect(String(saved!['locked_key'])).not.toMatch(/^ak_/);

    const again = await admin('POST', `/stores/${demo}/ai/routines`, {
      name: 'Morning orders',
      instructions: 'Something else to do.',
      roleId: await roleId('Viewer'),
      timeZone: 'Asia/Dubai',
      trigger: daily,
    });
    expect(again.body.error.fields).toEqual({ name: 'Another routine has this name' });
    const wrong = await admin('POST', `/stores/${demo}/ai/routines`, {
      name: 'Odd one',
      instructions: 'Something else to do.',
      roleId: await roleId('Viewer'),
      timeZone: 'Mars/Olympus',
      trigger: { kind: 'event', event: 'order.placed' },
    });
    expect(Object.keys(wrong.body.error.fields)).toEqual(['timeZone']);
    const nothing = await admin('POST', `/stores/${demo}/ai/routines`, {
      name: 'Odd one',
      instructions: 'Something else to do.',
      roleId: await roleId('Viewer'),
      timeZone: 'Asia/Dubai',
      trigger: { kind: 'event', event: 'files.moving' },
    });
    expect(nothing.body.error.fields).toEqual({ 'trigger.event': 'Choose something that can happen in this store' });
  });

  it('is the owner’s to hand out, and nobody gives a routine more than they hold', async () => {
    const { roles, events } = await routinesOf();
    expect(events.map((event: { type: string }) => event.type).sort()).toEqual([
      'order.moved',
      'order.placed',
      'product.changed',
    ]);
    const manager = (await admin('GET', `/stores/${demo}/roles`)).body.find(
      (role: { name: string }) => role.name === 'Manager',
    );
    expect(manager.permissions).not.toContain('ai.routines');
    expect(manager.permissions).not.toContain('agents.edit');
    expect(roles.map((role: { name: string }) => role.name)).toEqual(expect.arrayContaining(['Owner', 'Manager']));

    const helper = await admin('POST', `/stores/${demo}/roles`, {
      name: 'Routine helper',
      permissions: ['ai.routines', 'products.view'],
    });
    await admin('POST', `/stores/${demo}/members`, { name: 'Rami', email: 'rami@example.com', roleId: helper.body.id });
    const rami = platform.as('rami@example.com');
    const offered = (await rami('GET', `/stores/${demo}/ai/routines`)).body.roles;
    expect(offered.find((role: { name: string }) => role.name === 'Manager').mayGive).toBe(false);
    const refused = await rami('POST', `/stores/${demo}/ai/routines`, {
      name: 'Too strong',
      instructions: 'Do everything a manager can.',
      roleId: await roleId('Manager'),
      timeZone: 'Asia/Dubai',
      trigger: daily,
    });
    expect(refused.status).toBe(403);
    expect((await routineNamed('Too strong')) ?? null).toBeNull();
    // Nor can an agent make one, whatever its role.
    const owner = await admin('POST', `/stores/${demo}/agents`, {
      name: 'Owner bot',
      roleId: await roleId('Owner'),
      days: 7,
    });
    const byAgent = await platform.call('GET', `/stores/${demo}/ai/routines`, {
      authorization: `Bearer ${owner.body.key}`,
    });
    expect(byAgent.body.error.code).toBe('PEOPLE_ONLY');
  });

  it('runs as its own agent: reads, changes what it is told, and leaves money and final actions for approval', async () => {
    const routine = await makeRoutine('Confirm new orders', {
      instructions: 'Confirm every new order and add a draft product called Routine lamp.',
    });
    const order = (await admin('GET', `/stores/${demo}/orders?status=new&limit=1`)).body.items[0];
    reply = thenReport(
      'Asked to confirm **1 order**, and added Routine lamp.',
      ['get_orders', { query: { status: 'new', limit: 5 } }],
      [
        'post_products',
        {
          body: { title: { en: 'Routine lamp', ar: '' }, description: {}, price: 900, status: 'draft', imageUrl: null },
        },
      ],
      ['post_orders_by_id_move', { id: order.id, body: { status: 'confirmed' } }],
    );
    const started = await admin('POST', `/stores/${demo}/ai/routines/${routine.id}/run`);
    expect(started).toMatchObject({ status: 201, body: { state: 'waiting', reason: 'now', startedBy: 'admin' } });
    await runDue(tools, providers, { wait: true });

    const [run] = await runsOf(routine.id);
    expect(run).toMatchObject({ state: 'done', summary: 'Asked to confirm 1 order, and added Routine lamp.' });
    const full = (await admin('GET', `/stores/${demo}/ai/routines/runs/${run.id}`)).body;
    expect(full.steps.map((step: { tool: string }) => step.tool)).toEqual([
      'get_orders',
      'post_products',
      'post_orders_by_id_move',
    ]);
    expect(full.answer).toContain('**1 order**');

    // It was offered what its key's role allows, as any agent with that key, and never what is for people only.
    const names = (asked[0]!['tools'] as { name: string }[]).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['get_orders', 'post_products', 'get_approval']));
    expect(names).not.toContain('post_agents');
    expect(names.some((name) => name.includes('routines'))).toBe(false);
    expect(String(asked[0]!['system'])).toContain('routine');
    expect(JSON.stringify(asked[0]!['messages'])).toContain('Confirm every new order');
    expect(JSON.stringify(asked[0]!['messages'])).toContain('admin started it by hand');

    // The product was added at once, under the routine's name; the final move waits for a person.
    const [result] = toolResults(asked[1]!).slice(2);
    expect(result!.content).toContain('"state":"waiting"');
    expect((await admin('GET', `/stores/${demo}/orders/${order.id}`)).body.status).toBe('new');
    const { requests } = (await admin('GET', `/stores/${demo}/agents/requests`)).body;
    expect(requests[0]).toMatchObject({ action: 'post_orders_by_id_move', keyName: 'Confirm new orders (routine)' });
    const activity = (await admin('GET', `/stores/${demo}/activity?limit=5`)).body.items;
    expect(activity.find((entry: { subject: string }) => entry.subject === 'Routine lamp')).toMatchObject({
      actorName: 'Confirm new orders (routine)',
      byAgent: true,
    });
    const calls = (await admin('GET', `/stores/${demo}/agents/calls?key=${routine.key.id}`)).body.items;
    expect(calls.map((call: { result: string }) => call.result).sort()).toEqual(['done', 'done', 'waiting']);
  });

  it('starts on an event, gathers what happens meanwhile, and never on what it did itself', async () => {
    await deliverEvents();
    const routine = await makeRoutine('Tidy products', {
      instructions: 'Put the word Checked at the end of the description of each product that changed.',
      trigger: { kind: 'event', event: 'product.changed' },
    });
    expect(routine.nextAt).toBeNull();
    const product = (await admin('GET', `/stores/${demo}/products?limit=2`)).body.items;
    await admin('PATCH', `/stores/${demo}/products/${product[0].id}`, { price: 1100 });
    await admin('PATCH', `/stores/${demo}/products/${product[1].id}`, { price: 1200 });
    await deliverEvents();
    // Twice handed over is still once.
    await deliverEvents();
    let [waiting] = await runsOf(routine.id);
    expect(waiting).toMatchObject({ state: 'waiting', reason: 'event', eventCount: 2 });
    expect(new Date(waiting.runAt).getTime()).toBeGreaterThan(Date.now());

    // Not yet: it gathers for a moment first.
    await runDue(tools, providers, { wait: true });
    [waiting] = await runsOf(routine.id);
    expect(waiting.state).toBe('waiting');
    await platform.adminQuery(`update routine_runs set run_at = now() where id = '${waiting.id}'`);
    reply = thenReport('Marked 1 product.', [
      'patch_products_by_id',
      { id: product[0].id, body: { description: { en: 'Checked' } } },
    ]);
    await runDue(tools, providers, { wait: true });
    expect(JSON.stringify(asked[0]!['messages'])).toContain(product[1].id);
    expect((await runsOf(routine.id))[0]).toMatchObject({ state: 'done' });

    // Its own change announced an event, marked with its key: it does not start it again.
    const [event] = await platform.adminQuery(
      `select agent_key_id from events where type = 'product.changed' order by id desc limit 1`,
    );
    expect(event!['agent_key_id']).toBe(routine.key.id);
    await deliverEvents();
    expect(await runsOf(routine.id)).toHaveLength(1);
  });

  it('runs on its schedule once, however many workers look, then waits for the next time', async () => {
    const routine = await makeRoutine('Every hour', { trigger: { kind: 'hour', minute: 15 } });
    expect(new Date(routine.nextAt).getUTCMinutes()).toBe(15);
    await platform.adminQuery(`update routines set next_at = now() - interval '1 minute' where id = '${routine.id}'`);
    reply = () => words('Nothing to report.');
    await Promise.all([runDue(tools, providers, { wait: true }), runDue(tools, providers, { wait: true })]);
    await runDue(tools, providers, { wait: true });
    const runs = await runsOf(routine.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ reason: 'schedule', state: 'done', summary: 'Nothing to report.' });
    expect(JSON.stringify(asked[0]!['messages'])).toContain('It runs on its schedule.');
    const moved = await routineNamed('Every hour');
    expect(new Date(moved.nextAt).getTime()).toBeGreaterThan(Date.now());
    expect(moved.lastRun).toMatchObject({ id: runs[0].id, state: 'done' });
  });

  it('stops when paused or when its key is stopped, and saving it again gives it a new key', async () => {
    const routine = await makeRoutine('Pause me', { trigger: { kind: 'hour', minute: 0 } });
    const input = {
      name: 'Pause me',
      instructions: routine.instructions,
      roleId: routine.roleId,
      timeZone: routine.timeZone,
      trigger: routine.trigger,
    };
    await admin('POST', `/stores/${demo}/ai/routines/${routine.id}/run`);
    await admin('PUT', `/stores/${demo}/ai/routines/${routine.id}`, { ...input, paused: true });
    expect((await routineNamed('Pause me')).nextAt).toBeNull();
    // What was waiting does not run, and its schedule does not come round.
    await platform.adminQuery(`update routines set next_at = now() - interval '1 minute' where id = '${routine.id}'`);
    await runDue(tools, providers, { wait: true });
    expect(await runsOf(routine.id)).toEqual([]);

    // Its key stopped under Agents: the run fails and says what to do.
    await admin('DELETE', `/stores/${demo}/agents/${routine.key.id}`);
    await admin('POST', `/stores/${demo}/ai/routines/${routine.id}/run`);
    await runDue(tools, providers, { wait: true });
    expect((await runsOf(routine.id))[0]).toMatchObject({ state: 'failed', code: 'AGENT_KEY_NOT_ACCEPTED' });
    const saved = await admin('PUT', `/stores/${demo}/ai/routines/${routine.id}`, input);
    expect(saved.status).toBe(204);
    const renewed = await routineNamed('Pause me');
    expect(renewed.key.id).not.toBe(routine.key.id);
    expect(renewed).toMatchObject({ paused: false, key: { state: 'active' } });
    reply = () => words('Back again.');
    await admin('POST', `/stores/${demo}/ai/routines/${routine.id}/run`);
    await runDue(tools, providers, { wait: true });
    expect((await runsOf(routine.id))[0]).toMatchObject({ state: 'done', summary: 'Back again.' });

    // Removed: its key stops for good, and its runs go with it.
    expect((await admin('DELETE', `/stores/${demo}/ai/routines/${routine.id}`)).status).toBe(204);
    const keys = (await admin('GET', `/stores/${demo}/agents`)).body.keys;
    expect(keys.find((key: { id: string }) => key.id === renewed.key.id).state).toBe('cancelled');
    const [left] = await platform.adminQuery(
      `select count(*)::int as n from routine_runs where routine_id = '${routine.id}'`,
    );
    expect(left!['n']).toBe(0);
  });

  it('keeps to its limits: routines a store, and runs a day', async () => {
    const routine = await makeRoutine('Busy one');
    await platform.adminQuery(
      `insert into routine_runs (store_id, routine_id, reason, state)
       select '${demo}', '${routine.id}', 'schedule', 'done' from generate_series(1, 48)`,
    );
    const refused = await admin('POST', `/stores/${demo}/ai/routines/${routine.id}/run`);
    expect(refused).toMatchObject({ status: 429, body: { error: { code: 'TOO_MANY_RUNS' } } });

    const have = (await routinesOf()).routines.length;
    for (let i = have; i < 10; i++) await makeRoutine(`Filler ${i}`);
    const eleventh = await admin('POST', `/stores/${demo}/ai/routines`, {
      name: 'One too many',
      instructions: 'List the orders that are not shipped yet.',
      roleId: await roleId('Viewer'),
      timeZone: 'Asia/Dubai',
      trigger: daily,
    });
    expect(eleventh.body.error.code).toBe('TOO_MANY_ROUTINES');
  });

  it('stays in its own store', async () => {
    const mine = await routineNamed('Morning orders');
    expect((await admin('GET', `/stores/${other}/ai/routines/${mine.id}/runs`)).status).toBe(404);
    expect((await admin('POST', `/stores/${other}/ai/routines/${mine.id}/run`)).status).toBe(404);
    expect((await admin('DELETE', `/stores/${other}/ai/routines/${mine.id}`)).status).toBe(404);
    expect((await routinesOf(other)).routines).toEqual([]);
    // A routine of the other store sees that store only.
    await admin('PUT', `/stores/${other}/ai`, { provider: 'anthropic', key: GOOD_KEY, model: 'claude-opus-5-5' });
    const theirs = await makeRoutine('Other orders', {}, other);
    reply = thenReport('Done.', ['get_orders', {}]);
    await admin('POST', `/stores/${other}/ai/routines/${theirs.id}/run`);
    await runDue(tools, providers, { wait: true });
    const [result] = toolResults(asked[1]!);
    expect(result!.content).not.toContain(demo);
    const [run] = (await admin('GET', `/stores/${other}/ai/routines/${theirs.id}/runs`)).body.items;
    expect(run.state).toBe('done');
  });
});
