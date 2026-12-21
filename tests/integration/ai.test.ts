import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import type { Type } from '@nestjs/common';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type * as Providers from '../../modules/dist/ai/server/providers.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

const GOOD_KEY = 'sk-good-key-for-tests-1234';
let platform: Platform;
let service: Server;
let store: string;
let admin: ReturnType<Platform['as']>;
let asked: { path: string; body: Record<string, unknown> }[] = [];
/** What the stand-in answers to a question. */
let reply: { status: number; body: object };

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
      asked.push({ path: request.url!, body: JSON.parse(text) });
      return send(reply.status, reply.body);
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
