import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import type { Type } from '@nestjs/common';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type * as Providers from '../../modules/dist/ai/server/providers.js';
import { writeOrders } from './orders.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

const GOOD_KEY = 'sk-good-key-for-tests-1234';
let platform: Platform;
let service: Server;
let store: string;
let admin: ReturnType<Platform['as']>;
let asked: { path: string; body: Record<string, unknown> }[] = [];
type Reply = { status: number; body: object };
/** What the stand-in answers to a question: always the same, or worked out from what it was sent. */
let reply: Reply | ((body: Record<string, unknown>) => Reply);

/** Stands in for both AI services, so that no test ever calls a real one. */
function standIn() {
  return createServer((request, response) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      const key = request.headers['x-api-key'] ?? request.headers.authorization?.replace('Bearer ', '');
      const send = (status: number, body: object) =>
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (key !== GOOD_KEY) return send(401, { error: { type: 'authentication_error', message: 'no' } });
      if (request.url!.includes('/models')) {
        const ids = ['claude-opus-5-5', 'some-model', 'text-embedding-3'];
        return send(200, { data: ids.map((id, created) => ({ id, created })), has_more: false });
      }
      const body = JSON.parse(text) as Record<string, unknown>;
      asked.push({ path: request.url!, body });
      const answer = typeof reply === 'function' ? reply(body) : reply;
      return send(answer.status, answer.body);
    });
  });
}

beforeAll(async () => {
  platform = await startPlatform();
  service = standIn();
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  const file = pathToFileURL(join(import.meta.dirname, '../../modules/dist/ai/server/providers.js')).href;
  const { AiProviders, AnthropicProvider, OpenAiProvider } = (await import(
    /* @vite-ignore */ file
  )) as typeof Providers;
  const providers = platform.app.get(AiProviders as Type<Providers.AiProviders>, { strict: false });
  const standIns = { anthropic: new AnthropicProvider(url), openai: new OpenAiProvider(url) };
  providers.get = (id) => standIns[id];
  admin = platform.as(ADMIN.email);
  store = `/stores/${(await admin('GET', '/me')).body.stores[0].id}`;
});
afterAll(async () => {
  service?.close();
  await platform?.stop();
});
beforeEach(() => {
  asked = [];
});

describe('AI with the store’s own key', () => {
  it('refuses a wrong key at its field, and a question before there is a key', async () => {
    const wrong = await admin('POST', `${store}/ai/models`, {
      provider: 'anthropic',
      key: 'sk-wrong-key-for-tests-99',
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.fields.key).toContain('Anthropic');
    expect((await admin('POST', `${store}/ai/ask`, { question: 'Hello?' })).body.error.code).toBe('AI_NOT_CONNECTED');
  });

  it('connects Anthropic, suggests its model, and answers', async () => {
    const check = await admin('POST', `${store}/ai/models`, { provider: 'anthropic', key: GOOD_KEY });
    expect(check.body.suggested).toBe('claude-opus-5-5');
    const connected = await admin('PUT', `${store}/ai`, {
      provider: 'anthropic',
      key: GOOD_KEY,
      model: 'claude-opus-5-5',
    });
    expect(connected.body.connection).toEqual({ provider: 'anthropic', model: 'claude-opus-5-5', keyEnding: '1234' });

    reply = {
      status: 200,
      body: { type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Yes.' }] },
    };
    expect((await admin('POST', `${store}/ai/ask`, { question: 'Do mugs sell?' })).body).toEqual({ answer: 'Yes.' });
    expect(asked[0]!.body['model']).toBe('claude-opus-5-5');
  });

  it('switches to OpenAI, lists only models that answer in words, and answers', async () => {
    const check = await admin('POST', `${store}/ai/models`, { provider: 'openai', key: GOOD_KEY });
    expect(check.body.models).toEqual(['some-model', 'claude-opus-5-5']);
    await admin('PUT', `${store}/ai`, { provider: 'openai', key: GOOD_KEY, model: 'some-model' });
    const content = [{ type: 'output_text', text: 'Sometimes.', annotations: [] }];
    reply = {
      status: 200,
      body: { object: 'response', status: 'completed', output: [{ type: 'message', role: 'assistant', content }] },
    };
    expect((await admin('POST', `${store}/ai/ask`, { question: 'Do mugs sell?' })).body).toEqual({
      answer: 'Sometimes.',
    });
    expect(asked[0]!.body).toMatchObject({ model: 'some-model', store: false });
  });

  it('never repeats what the service said, or shows the key', async () => {
    reply = { status: 400, body: { error: { message: `Bad request about ${GOOD_KEY}` } } };
    const failed = await admin('POST', `${store}/ai/ask`, { question: 'Hello?' });
    expect(failed.status).toBe(502);
    const [saved] = await platform.adminQuery('select * from ai_connections');
    const activity = (await admin('GET', `${store}/activity`)).body;
    for (const place of [failed.body, saved, activity, (await admin('GET', `${store}/ai`)).body]) {
      expect(JSON.stringify(place)).not.toContain(GOOD_KEY);
    }
  });
});

/** Anthropic's answers: words, or a wish to use tools. */
const words = (text: string) => ({
  status: 200,
  body: { type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] },
});
const useTools = (...calls: [string, Record<string, unknown>][]) => ({
  status: 200,
  body: {
    type: 'message',
    role: 'assistant',
    stop_reason: 'tool_use',
    content: calls.map(([name, input], index) => ({ type: 'tool_use', id: `tool_${index}`, name, input })),
  },
});
/** What the tools answered, in the last message sent to Anthropic. */
const toolResults = (body: Record<string, unknown>) =>
  ((body['messages'] as { content: unknown }[]).at(-1)!.content as { content: string; is_error?: boolean }[]) ?? [];
const toolNames = (body: Record<string, unknown>) => (body['tools'] as { name: string }[]).map((tool) => tool.name);

type Line = { type: string; tool?: string; summary?: string; text?: string; code?: string; body?: unknown };
/** Asks the assistant as a person, and reads its lines as they come. */
async function assistant(email: string, question: string, at = store) {
  const response = await fetch(`${platform.base}/v1${at}/ai/assistant`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await platform.token(email)}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      turns: [{ role: 'user', text: question }],
      screens: [
        { path: '/products', label: 'Products' },
        { path: '/orders', label: 'Orders' },
      ],
    }),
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

describe('the assistant', () => {
  let productId: string;
  beforeAll(async () => {
    await admin('PUT', `${store}/ai`, { provider: 'anthropic', key: GOOD_KEY, model: 'claude-opus-5-5' });
    const made = await admin('POST', `${store}/products`, {
      title: { en: 'Brass lamp', ar: '' },
      description: {},
      price: 12000,
      status: 'draft',
      imageUrl: null,
    });
    productId = made.body.id;
  });

  it('answers from the store’s own data, showing each step as it goes', async () => {
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words(`You have [Brass lamp](/products/${productId}).`)
        : useTools(['get_products', { query: { search: 'Brass' } }]);
    const { status, lines } = await assistant(ADMIN.email, 'Which lamps do we sell?');
    expect(status).toBe(200);
    expect(lines).toEqual([
      { type: 'step', tool: 'get_products', summary: expect.any(String) },
      { type: 'answer', text: `You have [Brass lamp](/products/${productId}).` },
    ]);
    // What the tool read is what the store holds, read as the person asking.
    const [result] = toolResults(asked[1]!.body);
    expect(result!.content).toContain('Brass lamp');
    expect(result!.is_error).toBeUndefined();
    // Reading and proposing; never the AI app itself, people-only actions or uploads.
    const names = toolNames(asked[0]!.body);
    expect(names).toEqual(
      expect.arrayContaining(['get_products', 'get_orders', 'get_customers', 'post_products', 'patch_products_by_id']),
    );
    for (const never of ['post_members', 'post_agents', 'post_websites', 'post_pictures', 'post_ai_assistant']) {
      expect(names, never).not.toContain(never);
    }
    expect(names.some((name) => /_ai(_|$)/.test(name))).toBe(false);
    expect(asked[0]!.body['tool_choice']).toEqual({ type: 'auto' });
    expect(asked[0]!.body['system']).toContain('/products (Products)');
  });

  it('proposes a change, and changes nothing until the person confirms it', async () => {
    const before = (await admin('GET', `${store}/products`)).body.items.length;
    const lamp = {
      title: { en: 'Proposed lamp', ar: '' },
      description: {},
      price: 9000,
      status: 'draft',
      imageUrl: null,
    };
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words('Confirm it below.')
        : useTools(['post_products', { body: lamp }]);
    const { lines } = await assistant(ADMIN.email, 'Add a draft product called Proposed lamp at 90.');
    expect(lines).toEqual([
      {
        type: 'proposal',
        id: expect.stringMatching(/^[\da-f-]{36}$/),
        action: 'post_products',
        summary: expect.any(String),
        risk: 'change',
        method: 'POST',
        path: `${store}/products`,
        body: lamp,
      },
      { type: 'answer', text: 'Confirm it below.' },
    ]);
    const [told] = toolResults(asked[1]!.body);
    expect(told!.is_error).toBeUndefined();
    expect(told!.content).toContain('NOT been done');
    expect((await admin('GET', `${store}/products`)).body.items.length).toBe(before);

    // Confirmed: the dashboard sends exactly that, as the person, and Activity says it came through the assistant.
    const sent = await platform.call(
      'POST',
      `${store}/products`,
      { authorization: `Bearer ${await platform.token(ADMIN.email)}`, 'x-through': 'assistant' },
      lines[0]!.body,
    );
    expect(sent.status).toBe(201);
    const [entry] = (await admin('GET', `${store}/activity?limit=1`)).body.items;
    expect(entry).toMatchObject({ subject: 'Proposed lamp', byAgent: false, details: { throughAssistant: true } });
    // An agent's key cannot wear the mark.
    const owner = (await admin('GET', `${store}/roles`)).body.find((role: { name: string }) => role.name === 'Owner');
    const { key } = (await admin('POST', `${store}/agents`, { name: 'Marker', roleId: owner.id, days: 7 })).body;
    await platform.call(
      'POST',
      `${store}/products`,
      { authorization: `Bearer ${key}`, 'x-through': 'assistant' },
      {
        ...lamp,
        title: { en: 'Agent lamp', ar: '' },
      },
    );
    const [byAgent] = (await admin('GET', `${store}/activity?limit=1`)).body.items;
    expect(byAgent).toMatchObject({ subject: 'Agent lamp', byAgent: true });
    expect(byAgent.details.throughAssistant).toBeUndefined();
  });

  it('checks a proposal the way the action would, in this store only, and marks what cannot be undone', async () => {
    const order = (await admin('GET', `${store}/orders`)).body.items[0];
    const other = '01900000-0000-7000-8000-0000000000ff';
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words('Done proposing.')
        : useTools(
            ['post_products', { body: { title: 'not right' } }],
            ['patch_products_by_id', { body: {} }],
            ['post_orders_by_id_move', { id: order.id, storeId: other, body: { status: 'shipped' } }],
          );
    const { lines } = await assistant(ADMIN.email, 'Do three things.');
    const [wrongBody, wrongId, move] = toolResults(asked[1]!.body);
    expect(wrongBody).toMatchObject({ is_error: true, content: expect.stringContaining('body is not right') });
    expect(wrongId).toMatchObject({ is_error: true, content: expect.stringContaining('id') });
    expect(move!.is_error).toBeUndefined();
    const proposals = lines.filter((line) => line.type === 'proposal');
    expect(proposals).toEqual([
      expect.objectContaining({
        action: 'post_orders_by_id_move',
        risk: 'final',
        path: `${store}/orders/${order.id}/move`,
        body: { status: 'shipped' },
      }),
    ]);
    expect((await admin('GET', `${store}/orders/${order.id}`)).body.status).toBe(order.status);
  });

  it('proposes at most five changes in one answer', async () => {
    const lamp = { title: { en: 'Many', ar: '' }, description: {}, price: 100, status: 'draft', imageUrl: null };
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words('That is all.')
        : useTools(
            ...Array.from({ length: 7 }, (): [string, Record<string, unknown>] => ['post_products', { body: lamp }]),
          );
    const { lines } = await assistant(ADMIN.email, 'Add seven lamps.');
    expect(lines.filter((line) => line.type === 'proposal')).toHaveLength(5);
    const refused = toolResults(asked[1]!.body).filter((result) => result.is_error);
    expect(refused).toHaveLength(2);
    expect(refused[0]!.content).toContain('At most 5');
  });

  it('sees only what the person’s role lets them see, and only in this store', async () => {
    const role = await admin('POST', `${store}/roles`, {
      name: 'Product helper',
      permissions: ['ai.use', 'products.view'],
    });
    await admin('POST', `${store}/members`, { name: 'Lena', email: 'lena@example.com', roleId: role.body.id });
    const other = await admin('POST', '/stores', {
      slug: 'assistant-other',
      name: 'Other store',
      country: 'KW',
      currency: 'KWD',
      languages: ['ar'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    });
    const elsewhere = await admin('POST', `/stores/${other.body.id}/products`, {
      title: { en: 'Secret chair', ar: '' },
      description: {},
      price: 5000,
      status: 'draft',
      imageUrl: null,
    });
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words('Done.')
        : useTools(['get_orders', {}], ['get_products_by_id', { id: elsewhere.body.id, storeId: other.body.id }]);
    const { lines } = await assistant('lena@example.com', 'Show me the orders and that chair.');
    const names = toolNames(asked[0]!.body);
    expect(names).toContain('get_products');
    // Her role only reads products: no change to them can be proposed.
    expect(names.filter((name) => name.includes('products') && !name.startsWith('get_'))).toEqual([]);
    expect(names.some((name) => name.startsWith('get_orders') || name.startsWith('get_customers'))).toBe(false);
    const [orders, chair] = toolResults(asked[1]!.body);
    expect(orders).toMatchObject({ is_error: true, content: expect.stringContaining('no tool') });
    expect(chair!.is_error).toBe(true);
    expect(chair!.content).not.toContain('Secret chair');
    expect(lines.at(-1)).toEqual({ type: 'answer', text: 'Done.' });
    // Nor can she ask in a store she is not part of: to her, it is not there.
    expect((await assistant('lena@example.com', 'Hello?', `/stores/${other.body.id}`)).status).toBe(404);
  });

  it('must answer after a limited number of look-ups', async () => {
    reply = (body) =>
      (body['tool_choice'] as { type: string }).type === 'none'
        ? words('Here is what I found.')
        : useTools(['get_products', {}]);
    const { lines } = await assistant(ADMIN.email, 'Look at everything, forever.');
    expect(asked).toHaveLength(9);
    expect(asked.at(-1)!.body['tool_choice']).toEqual({ type: 'none' });
    expect(lines.filter((line) => line.type === 'step')).toHaveLength(8);
    expect(lines.at(-1)).toEqual({ type: 'answer', text: 'Here is what I found.' });
  });

  it('cuts a look-up that is too long before the AI is given it', async () => {
    await platform.adminQuery(
      `update products set description = jsonb_build_object('en', repeat('long words ', 3000)) where id = '${productId}'`,
    );
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words('Long.')
        : useTools(['get_products', { query: { limit: 50 } }]);
    await assistant(ADMIN.email, 'Describe everything.');
    const [result] = toolResults(asked[1]!.body);
    expect(result!.content.length).toBeLessThan(25_000);
    expect(result!.content).toContain('Cut short');
  });

  it('works the same with OpenAI', async () => {
    await admin('PUT', `${store}/ai`, { provider: 'openai', key: GOOD_KEY, model: 'some-model' });
    reply = (body) => {
      const input = body['input'] as { type?: string; output?: string }[];
      const answered = input.find((item) => item.type === 'function_call_output');
      const output = answered
        ? [
            {
              type: 'message',
              role: 'assistant',
              content: [
                { type: 'output_text', text: `Found: ${answered.output!.includes('Brass lamp')}`, annotations: [] },
              ],
            },
          ]
        : [
            {
              type: 'function_call',
              id: 'fc_1',
              call_id: 'call_1',
              name: 'get_products',
              arguments: '{}',
              status: 'completed',
            },
          ];
      return { status: 200, body: { object: 'response', status: 'completed', output } };
    };
    const { lines } = await assistant(ADMIN.email, 'Do we sell lamps?');
    expect(lines.at(-1)).toEqual({ type: 'answer', text: 'Found: true' });
    expect(asked[0]!.body).toMatchObject({ store: false, tool_choice: 'auto' });
    expect(asked[0]!.body['include']).toBeUndefined();
    await admin('PUT', `${store}/ai`, { provider: 'anthropic', key: GOOD_KEY, model: 'claude-opus-5-5' });
  });

  it('says plainly when the AI service fails, without its words', async () => {
    reply = { status: 400, body: { error: { message: `Bad request about ${GOOD_KEY}` } } };
    const { status, lines } = await assistant(ADMIN.email, 'Hello?');
    expect(status).toBe(200);
    expect(lines).toEqual([{ type: 'error', code: 'AI_UNAVAILABLE', message: expect.any(String) }]);
    expect(JSON.stringify(lines)).not.toContain(GOOD_KEY);
  });

  it('is for people, not agents', async () => {
    const owner = (await admin('GET', `${store}/roles`)).body.find((role: { name: string }) => role.name === 'Owner');
    const { key } = (await admin('POST', `${store}/agents`, { name: 'Asker', roleId: owner.id, days: 7 })).body;
    const asked = await platform.call(
      'POST',
      `${store}/ai/assistant`,
      { authorization: `Bearer ${key}` },
      {
        turns: [{ role: 'user', text: 'Hello?' }],
      },
    );
    expect(asked.body.error.code).toBe('PEOPLE_ONLY');
  });

  it('answers nothing while the AI is not connected, or its app is off', async () => {
    await admin('DELETE', `${store}/ai`);
    const missing = await assistant(ADMIN.email, 'Hello?');
    expect(missing.status).toBe(409);
    expect(missing.body.error.code).toBe('AI_NOT_CONNECTED');
    await admin('PUT', `${store}/apps/ai`, { enabled: false });
    expect((await assistant(ADMIN.email, 'Hello?')).body.error.code).toBe('APP_IS_OFF');
    await admin('PUT', `${store}/apps/ai`, { enabled: true });
  });
});

describe('charts in the assistant', () => {
  let shop: string;
  /** November in Dubai, and the 30 days before it, which it is set beside. */
  const NOVEMBER = { period: 'custom', from: '2026-11-01', to: '2026-11-30' };
  const at = (day: string) => new Date(`${day}T08:00:00Z`);
  const dubai = { report: 'sales.sales', measures: ['sales', 'orders'], group: 'product', ...NOVEMBER };
  const chartLines = (lines: Line[]) => lines.filter((line) => line.type === 'chart') as unknown as Chart[];
  type Chart = {
    report: { id: string };
    measures: { id: string }[];
    show: string;
    group: { id: string };
    filters: { id: string; label: { en: string }; values: { en: string }[] }[];
    rows: { key: string; name?: { en?: string }; values: Record<string, number | null> }[];
    total: { values: Record<string, number | null>; earlier: Record<string, number | null> | null };
    more: number;
    link: string;
  };

  beforeAll(async () => {
    await admin('PUT', `${store}/apps/ai`, { enabled: true });
    const made = await admin('POST', '/stores', {
      slug: 'chart-shop',
      name: 'Chart shop',
      country: 'AE',
      currency: 'AED',
      languages: ['en', 'ar'],
      brand: { logoUrl: null, color: '#222222', tagline: {} },
    });
    shop = `/stores/${made.body.id}`;
    await admin('PUT', `${shop}/apps/ai`, { enabled: true });
    await admin('PUT', `${shop}/ai`, { provider: 'anthropic', key: GOOD_KEY, model: 'claude-opus-5-5' });
    // Trays are the even orders, mugs the odd ones.
    await writeOrders(platform, made.body.id, [
      { at: at('2026-11-10'), total: 10000, city: 'Dubai' },
      { at: at('2026-11-12'), total: 3000, city: 'dubai ' },
      { at: at('2026-11-15'), total: 2000, city: 'Abu Dhabi' },
      { at: at('2026-10-20'), total: 4000, city: 'Dubai' },
      { at: at('2026-11-20'), total: 5000, city: 'Dubai', status: 'cancelled' },
    ]);
    // Another store's Dubai sales count for nothing here.
    await writeOrders(platform, (await admin('GET', '/me')).body.stores[0].id, [
      { at: at('2026-11-11'), total: 777700, city: 'Dubai' },
    ]);
  });

  it('draws what sold best in Dubai with the numbers the store works out, not the AI', async () => {
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words('Trays sold best in Dubai in November.')
        : useTools(['show_chart', { ...dubai, filters: { 'customers.city': ['Dubai'] } }]);
    const { lines } = await assistant(ADMIN.email, 'What sold best in Dubai last month?', shop);
    expect(lines.map((line) => line.type)).toEqual(['step', 'chart', 'answer']);
    expect(lines[0]).toMatchObject({ tool: 'get_reports_by_id' });
    const [chart] = chartLines(lines);
    expect(chart).toMatchObject({
      report: { id: 'sales.sales' },
      measures: [{ id: 'sales' }, { id: 'orders' }],
      show: 'chart',
      group: { id: 'product' },
      // "Dubai" and "dubai " are one city, named as most wrote it.
      filters: [{ id: 'customers.city', label: { en: 'City' }, keys: ['Dubai'], values: [{ en: 'Dubai' }] }],
      total: { values: { sales: 13000, orders: 2 }, earlier: { sales: 4000, orders: 1 } },
      more: 0,
    });
    expect(chart!.rows.map((row) => [row.name?.en, row.values['sales']])).toEqual([
      ['Tray', 10000],
      ['Mug', 3000],
    ]);
    expect(chart!.link).toBe(
      '/reports/sales.sales?period=custom&from=2026-11-01&to=2026-11-30&group=product&show=sales%2Corders&filter=customers.city%3ADubai',
    );
    // The AI is told the same numbers, to describe.
    const [told] = toolResults(asked[1]!.body);
    expect(told!.is_error).toBeUndefined();
    expect(JSON.parse(told!.content)).toMatchObject({ total: { values: { sales: 13000 } }, rowsNotShown: 0 });
    // Offered beside the look-ups, and told to the AI.
    expect(toolNames(asked[0]!.body)).toEqual(
      expect.arrayContaining(['show_chart', 'get_reports', 'get_figures_catalog']),
    );
    expect(asked[0]!.body['system']).toContain('Asia/Dubai');
  });

  it('groups and narrows sales by city in the report itself, as on the report page', async () => {
    const byCity = await admin(
      'GET',
      `${shop}/reports/sales.sales?period=custom&from=2026-11-01&to=2026-11-30&group=city`,
    );
    expect(
      byCity.body.rows.map((row: { key: string; name: { en: string }; values: { sales: number } }) => [
        row.key,
        row.name.en,
        row.values.sales,
      ]),
    ).toEqual([
      ['dubai', 'Dubai', 13000],
      ['abu dhabi', 'Abu Dhabi', 2000],
    ]);
    expect(byCity.body.link).toBe(
      'https://dashboard.test/chart-shop/reports/sales.sales?period=custom&from=2026-11-01&to=2026-11-30&group=city',
    );
    const catalog = await admin('GET', `${shop}/figures/catalog`);
    const city = catalog.body.filters.find((filter: { id: string }) => filter.id === 'customers.city');
    expect(city.choices).toEqual([
      { key: 'abu dhabi', name: { en: 'Abu Dhabi', ar: 'Abu Dhabi' } },
      { key: 'dubai', name: { en: 'Dubai', ar: 'Dubai' } },
    ]);
    const records = await admin(
      'GET',
      `${shop}/reports/sales.sales/records?period=custom&from=2026-11-01&to=2026-11-30&group=city&key=dubai`,
    );
    expect(records.body.items.map((item: { values: { city: string } }) => item.values.city)).toEqual([
      'dubai',
      'Dubai',
    ]);
  });

  it('shows one number alone, or over time', async () => {
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words('Here.')
        : useTools(
            ['show_chart', { ...dubai, measures: ['sales'], show: 'numbers', group: undefined }],
            ['show_chart', { ...dubai, measures: ['sales'], group: 'week' }],
          );
    const [numbers, weekly] = chartLines((await assistant(ADMIN.email, 'How much, and each week?', shop)).lines);
    expect(numbers).toMatchObject({ show: 'numbers', total: { values: { sales: 15000 } } });
    expect(weekly).toMatchObject({ show: 'chart', group: { id: 'week' } });
    expect(weekly!.rows.reduce((sum, row) => sum + (row.values['sales'] ?? 0), 0)).toBe(15000);
  });

  it('refuses what the report does not have, any other store, and more than three charts', async () => {
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1
        ? words('Done.')
        : useTools(
            ['show_chart', { ...dubai, measures: ['profit'] }],
            ['show_chart', { ...dubai, storeId: store.slice(8) }],
            ['show_chart', { ...dubai, report: 'sales.nothing' }],
            ['show_chart', dubai],
            ['show_chart', dubai],
            ['show_chart', dubai],
            ['show_chart', dubai],
          );
    const { lines } = await assistant(ADMIN.email, 'Many charts', shop);
    const results = toolResults(asked[1]!.body);
    expect(results[0]).toMatchObject({
      is_error: true,
      content: expect.stringContaining('Its numbers are: sales, orders'),
    });
    expect(results[1]).toMatchObject({ is_error: true, content: expect.stringContaining('not right') });
    expect(results[2]!.is_error).toBe(true);
    expect(results[6]).toMatchObject({ is_error: true, content: expect.stringContaining('At most 3 charts') });
    const charts = chartLines(lines);
    expect(charts).toHaveLength(3);
    // Every chart is this store's: the other store's Dubai sale is in none of them.
    for (const chart of charts) expect(chart.total.values['sales']).toBe(15000);
  });

  it('draws nothing a person’s role cannot read', async () => {
    const role = await admin('POST', `${shop}/roles`, {
      name: 'Chart helper',
      permissions: ['ai.use', 'products.view'],
    });
    await admin('POST', `${shop}/members`, { name: 'Sami', email: 'sami@example.com', roleId: role.body.id });
    reply = (body) =>
      (body['messages'] as unknown[]).length > 1 ? words('I cannot.') : useTools(['show_chart', dubai]);
    const { lines } = await assistant('sami@example.com', 'What sold best?', shop);
    expect(chartLines(lines)).toEqual([]);
    const [result] = toolResults(asked[1]!.body);
    expect(result!.is_error).toBe(true);
    expect(result!.content).not.toContain('13000');
  });
});
