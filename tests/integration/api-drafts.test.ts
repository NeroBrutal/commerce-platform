import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Type } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type * as Providers from '../../modules/dist/ai/server/providers.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

const GOOD_KEY = 'sk-good-key-for-tests-1234';
const SERVICE_KEY = 'live-key-0f3a9c';
let platform: Platform;
let ai: Server;
let service: Server;
let address: string;
let demo: string;
/** A second store, with no AI account at first. */
let other: string;
let admin: ReturnType<Platform['as']>;
/** Every request the stand-in AI was sent. */
let asked: Record<string, unknown>[] = [];
/** What the stand-in AI answers, from what it was sent. */
let reply: (body: Record<string, unknown>, round: number) => object;
/** The calls that reached the service's API, as `METHOD /path`. */
let calls: string[] = [];

const DOCS = `<!doctype html><html><head><title>Swift Couriers API</title><style>body{color:red}</style>
<script>window.track = 'secret-script';</script></head><body><nav>Home | Pricing</nav><main>
<h1>Swift Couriers API</h1><p>Send your key in the <code>X-Api-Key</code> header.</p>
<h2>Quotes</h2><p>GET /v2/rates?to=&lt;country&gt; answers:</p>
<pre><code>{"quotes": [{"id": "eco", "title": "Economy", "amount": 12.5}]}</code></pre>
<p>Amounts are in AED, with decimals.</p></main></body></html>`;

/** Stands in for Anthropic, so that no test ever calls a real AI. */
function standInAi() {
  return createServer((request, response) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      const send = (status: number, body: object) =>
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      const key = request.headers['x-api-key'] ?? request.headers.authorization?.replace('Bearer ', '');
      if (key !== GOOD_KEY) return send(401, { error: { type: 'authentication_error' } });
      if (request.url!.includes('/models')) {
        return send(200, { data: [{ id: 'claude-opus-5-5', created: 1 }], has_more: false });
      }
      const body = JSON.parse(text) as Record<string, unknown>;
      asked.push(body);
      const round = (body['messages'] as { role: string }[]).filter((message) => message.role === 'assistant').length;
      return send(200, reply(body, round));
    });
  });
}

/** A courier and payment gateway's API, with its documentation page. It says the key back in its errors. */
function standInService() {
  return createServer((request, response) => {
    const url = new URL(request.url!, 'http://here');
    if (url.pathname === '/docs') return void response.writeHead(200, { 'content-type': 'text/html' }).end(DOCS);
    if (url.pathname === '/moved') return void response.writeHead(301, { location: '/docs' }).end();
    calls.push(`${request.method} ${url.pathname}`);
    const key = request.headers['x-api-key'];
    const answer = (status: number, body: object) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (key !== SERVICE_KEY) return answer(401, { error: `The key ${String(key)} is not valid` });
    if (url.pathname === '/v2/rates') {
      return answer(200, { quotes: [{ id: 'eco', title: 'Economy', amount: 12.5 }] });
    }
    if (url.pathname === '/v2/payments' && request.method === 'POST') {
      return answer(201, { id: 'pay_1', url: 'https://pay.example.com/pay_1' });
    }
    return answer(404, { error: `No such path, for key ${key}` });
  });
}

const words = (text: string) => ({
  type: 'message',
  role: 'assistant',
  stop_reason: 'end_turn',
  content: [{ type: 'text', text }],
});
const use = (name: string, input: Record<string, unknown>) => ({
  type: 'message',
  role: 'assistant',
  stop_reason: 'tool_use',
  content: [{ type: 'tool_use', id: `tool_${name}_${Math.random().toString(36).slice(2, 8)}`, name, input }],
});
/** The AI's turns, one a round, then a last word. */
const script =
  (...turns: [string, Record<string, unknown>][]) =>
  (_body: Record<string, unknown>, round: number) =>
    round < turns.length ? use(...turns[round]!) : words('Handed in.');
const lastResult = (body: Record<string, unknown>) =>
  ((body['messages'] as { content: unknown }[]).at(-1)!.content as { content: string; is_error?: boolean }[])[0]!;

const courier = (path: string) => ({
  baseUrl: address,
  auth: { type: 'header', header: 'X-Api-Key' },
  steps: {
    rates: {
      method: 'GET',
      path,
      answer: { list: 'quotes', price: 'amount', wholeUnits: true, service: 'id', name: 'title' },
    },
  },
});

type Line = { type: string; step?: string; trace?: { problem?: string; result?: unknown }; [key: string]: unknown };
/** Asks for a draft as a person, and reads its lines. */
async function draft(body: Record<string, unknown>, email = ADMIN.email, store = demo) {
  const response = await fetch(`${platform.base}/v1/stores/${store}/ai/api-draft`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await platform.token(email)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ settings: { apiKey: SERVICE_KEY }, ...body }),
  });
  const text = await response.text();
  const lines = response.headers.get('content-type')?.includes('ndjson')
    ? text
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Line)
    : [];
  return { status: response.status, lines, body: lines.length ? null : JSON.parse(text || 'null') };
}

const apiServices = async () =>
  (await admin('GET', `/stores/${demo}/connectors?kind=courier`)).body.filter(
    (each: { recipe: unknown }) => each.recipe,
  ).length;

beforeAll(async () => {
  platform = await startPlatform();
  ai = standInAi();
  service = standInService();
  await new Promise<void>((resolve) => ai.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  const file = pathToFileURL(join(import.meta.dirname, '../../modules/dist/ai/server/providers.js')).href;
  const { AiProviders, AnthropicProvider } = (await import(/* @vite-ignore */ file)) as typeof Providers;
  const providers = platform.app.get(AiProviders as Type<Providers.AiProviders>, { strict: false });
  const standIn = new AnthropicProvider(`http://127.0.0.1:${(ai.address() as AddressInfo).port}`);
  providers.get = () => standIn;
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
      slug: 'drafts-other',
      name: 'Other store',
      country: 'KW',
      currency: 'KWD',
      languages: ['ar'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    })
  ).body.id;
});
afterAll(async () => {
  ai?.close();
  service?.close();
  await platform?.stop();
});

describe('drafting a service with an API from its documentation', () => {
  it('reads the page, tries each step, fixes what failed, and shows the draft without saving it', async () => {
    asked = [];
    calls = [];
    const before = await apiServices();
    reply = script(
      ['try_step', { recipe: courier('/rates?to={{to.country}}'), step: 'rates' }],
      ['try_step', { recipe: courier('/v2/rates?to={{to.country}}'), step: 'rates' }],
      [
        'hand_in',
        {
          recipe: courier('/v2/rates?to={{to.country}}'),
          general: 'Check the prices are in AED.',
          steps: { rates: 'Tried: it works.' },
        },
      ],
    );
    const answer = await draft({ kind: 'courier', docsUrl: `${address}/docs` });
    expect(answer.status).toBe(200);
    expect(answer.lines.map((line) => line.type)).toEqual(['read', 'trying', 'tried', 'trying', 'tried', 'draft']);

    // The page reaches the AI as text: no scripts, styles or menus, the code kept.
    const docs = (asked[0]!['messages'] as { content: string }[])[0]!.content;
    expect(docs).toContain('# Swift Couriers API');
    expect(docs).toContain('GET /v2/rates?to=<country>');
    expect(docs).toContain('{"quotes": [{"id": "eco"');
    expect(docs).not.toMatch(/secret-script|color:red|Home \| Pricing|<p>/);
    // Each round is cached up to its end, so the documentation is paid in full once.
    expect(asked[0]!['cache_control']).toEqual({ type: 'ephemeral' });

    // The first try failed, and the AI saw why: with the key hidden, even where the service said it back.
    expect(answer.lines[2]!.trace!.problem).toBe('It answered 404');
    const failed = lastResult(asked[1]!);
    expect(failed.content).toContain('No such path, for key ••••••');
    expect(answer.lines[4]!.trace!.result).toEqual([
      { service: 'eco', name: { en: 'Economy', ar: 'Economy' }, price: { amount: 1250, currency: 'AED' } },
    ]);
    expect(calls).toEqual(['GET /rates', 'GET /v2/rates']);
    expect(JSON.stringify(asked)).not.toContain(SERVICE_KEY);

    const handed = answer.lines.at(-1)!;
    expect(handed).toMatchObject({
      whole: true,
      notes: { general: 'Check the prices are in AED.', steps: { rates: 'Tried: it works.' } },
      recipe: { kind: 'courier', steps: { rates: { path: '/v2/rates?to={{to.country}}' } } },
    });
    // The last try is shown with the step, as it is exactly what the draft has.
    expect(Object.keys(handed['tried'] as object)).toEqual(['rates']);
    expect(await apiServices()).toBe(before);
  });

  it('sends a wrong draft back to be put right, and says when a needed step is missing', async () => {
    asked = [];
    const noRates = { baseUrl: address, auth: { type: 'header', header: 'X-Api-Key' }, steps: {} };
    reply = script(
      ['try_step', { recipe: courier('/v2/rates?to={{orderId}}'), step: 'rates' }],
      ['hand_in', { recipe: noRates, general: 'The documentation has no prices.' }],
      ['hand_in', { recipe: noRates, general: 'The documentation has no prices.' }],
    );
    const answer = await draft({ kind: 'courier', docsText: 'Swift Couriers: tracking only.' });
    expect(answer.lines.map((line) => line.type)).toEqual(['read', 'draft']);
    const wrong = lastResult(asked[1]!);
    expect(wrong.is_error).toBe(true);
    expect(wrong.content).toContain('{{orderId}} is not a blank this step has');
    const missing = lastResult(asked[2]!);
    expect(missing.content).toContain('needs these');
    expect(answer.lines[1]).toMatchObject({ whole: false, tried: {} });
  });

  it('tries starting a payment only when the person allows it', async () => {
    const payment = {
      baseUrl: address,
      auth: { type: 'header', header: 'X-Api-Key' },
      steps: {
        start: {
          method: 'POST',
          path: '/v2/payments',
          body: '{"amount": "{{amount.amount}}", "currency": "{{amount.currency}}"}',
          answer: { id: 'id', redirectUrl: 'url' },
        },
      },
    };
    const run = (mayAct: boolean) => {
      asked = [];
      calls = [];
      reply = script(
        ['try_step', { recipe: payment, step: 'start' }],
        ['hand_in', { recipe: payment, general: 'Add the status step.' }],
        ['hand_in', { recipe: payment, general: 'Add the status step.' }],
      );
      return draft({ kind: 'payment', docsText: 'POST /v2/payments starts a payment.', mayAct });
    };

    const notAllowed = await run(false);
    expect(lastResult(asked[1]!)).toMatchObject({ is_error: true, content: expect.stringContaining('Not tried') });
    expect(calls).toEqual([]);
    expect(notAllowed.lines.map((line) => line.type)).toEqual(['read', 'draft']);

    const allowed = await run(true);
    expect(calls).toEqual(['POST /v2/payments']);
    expect(allowed.lines.find((line) => line.type === 'tried')!.trace!.result).toEqual({
      id: 'pay_1',
      redirectUrl: 'https://pay.example.com/pay_1',
    });
  });

  it('is refused before anything starts: no documentation, a link that moves, no AI account, or no permission', async () => {
    reply = () => words('Unused.');
    const nothing = await draft({ kind: 'courier' });
    expect(nothing.body.error.fields).toHaveProperty('docsUrl');
    const moved = await draft({ kind: 'courier', docsUrl: `${address}/moved` });
    expect(moved.body.error.fields.docsUrl).toContain('leads to another address');

    const noAi = await draft({ kind: 'courier', docsText: 'Docs.' }, ADMIN.email, other);
    expect(noAi.status).toBe(409);
    expect(noAi.body.error.code).toBe('AI_NOT_CONNECTED');

    const role = await admin('POST', `/stores/${demo}/roles`, {
      name: 'Services, no AI',
      permissions: ['connectors.edit'],
    });
    await admin('POST', `/stores/${demo}/members`, { name: 'Omar', email: 'omar@example.com', roleId: role.body.id });
    const noAiUse = await draft({ kind: 'courier', docsText: 'Docs.' }, 'omar@example.com');
    expect(noAiUse.status).toBe(403);
    const viewer = (await admin('GET', `/stores/${demo}/roles`)).body.find(
      (each: { name: string }) => each.name === 'Viewer',
    );
    await admin('POST', `/stores/${demo}/members`, { name: 'Lina', email: 'lina@example.com', roleId: viewer.id });
    expect((await draft({ kind: 'courier', docsText: 'Docs.' }, 'lina@example.com')).status).toBe(403);
  });

  it('never tries with another store’s saved key', async () => {
    const made = await admin('POST', `/stores/${demo}/connectors/api`, {
      name: { en: 'Swift', ar: '' },
      recipe: { kind: 'courier', ...courier('/v2/rates?to={{to.country}}') },
      settings: { apiKey: SERVICE_KEY },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    await admin('PUT', `/stores/${other}/ai`, { provider: 'anthropic', key: GOOD_KEY, model: 'claude-opus-5-5' });
    asked = [];
    calls = [];
    reply = script(
      ['try_step', { recipe: courier('/v2/rates?to={{to.country}}'), step: 'rates' }],
      ['hand_in', { recipe: courier('/v2/rates?to={{to.country}}'), general: '' }],
    );
    await draft({ kind: 'courier', docsText: 'Docs.', id: made.body.id, settings: {} }, ADMIN.email, other);
    expect(lastResult(asked[1]!)).toMatchObject({ is_error: true, content: expect.stringContaining('Not tried') });
    expect(calls).toEqual([]);
    await admin('DELETE', `/stores/${demo}/connectors/${made.body.id}`);
  });
});
