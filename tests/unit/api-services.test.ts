import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  apiConnector,
  apiFields,
  apiRecipe,
  decimals,
  OutsideCalls,
  runStep,
  sampleInput,
  valueAt,
  type CourierConnector,
  type PaymentConnector,
} from '@commerce/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** What the fake API last received. */
interface Received {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}
let received: Received;
let reply: { status: number; body: string } = { status: 200, body: '{}' };
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      received = { method: request.method!, url: request.url!, headers: request.headers, body };
      response.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const calls = new OutsideCalls({ allowLocal: true, timeoutMs: 1000 });
const shipment = {
  from: { country: 'AE', city: 'Dubai', lines: ['Warehouse 1'] },
  to: { country: 'SA', city: 'Riyadh', lines: ['Street 1', 'Villa 2'] },
  parcels: [{ weightGrams: 1200 }, { weightGrams: 300 }],
  value: { amount: 25000, currency: 'AED' },
};

const courier = (answer: Record<string, unknown> = {}) =>
  apiRecipe.parse({
    kind: 'courier',
    baseUrl: `${base}/`,
    auth: { type: 'header', header: 'X-Api-Key' },
    steps: {
      rates: {
        method: 'GET',
        path: '/v1/rates?to={{to.country}}&city={{to.city}}&kg={{weightKg}}',
        answer: {
          list: 'data.options',
          price: 'fee',
          wholeUnits: true,
          currency: 'cur',
          service: 'code',
          name: 'label',
          daysMin: 'eta.min',
          daysMax: 'eta.max',
          ...answer,
        },
      },
    },
  });

const payments = (auth: object = { type: 'bearer' }) =>
  apiRecipe.parse({
    kind: 'payment',
    baseUrl: base,
    auth,
    steps: {
      start: {
        method: 'POST',
        path: '/payments',
        headers: [{ name: 'Idempotency-Key', value: '{{idempotencyKey}}' }],
        bodyType: 'form',
        body: '{"amount": "{{amount.amount}}", "currency": "{{amount.currency}}", "ref": "Order {{reference}}"}',
        answer: { id: 'id', redirectUrl: 'links.pay' },
      },
      status: {
        method: 'GET',
        path: '/payments/{{id}}',
        answer: {
          state: 'status',
          states: [
            { theirs: 'succeeded', ours: 'paid' },
            { theirs: 'processing', ours: 'pending' },
          ],
        },
      },
    },
  });

describe('steps of a service with an API', () => {
  it('need what their kind needs, and only known blanks', () => {
    const issues = (recipe: object) =>
      apiRecipe.safeParse(recipe).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    expect(issues({ kind: 'payment', baseUrl: base, auth: { type: 'none' }, steps: {} })).toEqual([
      'steps.start: This step is needed',
      'steps.status: This step is needed',
    ]);
    expect(issues({ kind: 'messaging', baseUrl: base, auth: { type: 'none' }, steps: {} })).toContain(
      'channel: Choose what it sends',
    );
    const rates = courier().steps.rates!;
    expect(
      issues({
        kind: 'courier',
        baseUrl: base,
        auth: { type: 'none' },
        steps: { rates: { ...rates, path: '/rates?to={{to.contry}}' } },
      }),
    ).toEqual(['steps.rates.path: {{to.contry}} is not a blank this step has']);
    expect(
      issues({
        kind: 'courier',
        baseUrl: base,
        auth: { type: 'none' },
        steps: { rates: { ...rates, method: 'POST', body: '{"kg": {{weightKg}}}' } },
      }),
    ).toEqual(['steps.rates.body: Write the body as JSON, with each blank in quotes: "{{weightKg}}"']);
    expect(
      issues({
        kind: 'courier',
        baseUrl: base,
        auth: { type: 'none' },
        steps: { rates: { ...rates, bodyType: 'form', body: '{"to": {"country": "{{to.country}}"}}' } },
      }),
    ).toEqual(['steps.rates.body: A form body is one level of names and values']);
    expect(
      issues({
        kind: 'courier',
        baseUrl: base,
        auth: { type: 'none' },
        steps: { rates: { ...rates, answer: { ...rates.answer, price: 'fee()' } } },
      }),
    ).toEqual(['steps.rates.answer.price: Write where the price is, such as data.items[0].price']);
  });

  it('ask the store only for the key their sign-in needs', () => {
    expect(apiFields(courier())).toMatchObject([{ key: 'apiKey', kind: 'secret', label: { en: 'API key' } }]);
    expect(apiFields(payments({ type: 'basic', user: 'shop' }))[0]!.label.en).toBe('Password');
    expect(apiFields(payments({ type: 'none' }))).toEqual([]);
  });
});

describe('reading an answer', () => {
  it('follows a path through the answer’s own values only', () => {
    const answer = { data: { rates: [{ amount: 15 }, { amount: 20 }] }, 'x-y': 1 };
    expect(valueAt(answer, 'data.rates[1].amount')).toBe(20);
    expect(valueAt(answer, 'x-y')).toBe(1);
    expect(valueAt([{ id: 'a' }], '[0].id')).toBe('a');
    expect(valueAt(answer, '')).toBe(answer);
    expect(valueAt(answer, 'data.missing.amount')).toBeUndefined();
    expect(valueAt({}, 'constructor')).toBeUndefined();
    expect(valueAt({}, '__proto__')).toBeUndefined();
  });
  it('knows how many digits each currency has', () => {
    expect([decimals('AED'), decimals('KWD'), decimals('JPY')]).toEqual([2, 3, 0]);
  });
});

describe('running a step', () => {
  it('fills the blanks, signs in, and reads prices in whole units', async () => {
    reply = {
      status: 200,
      body: JSON.stringify({
        data: { options: [{ code: 'std', label: 'Standard', fee: '15.50', cur: 'aed', eta: { min: 1, max: 2 } }] },
      }),
    };
    const trace = await runStep(calls, courier(), { apiKey: 'k-secret' }, 'rates', shipment);
    expect(received.url).toBe('/v1/rates?to=SA&city=Riyadh&kg=1.5');
    expect(received.headers['x-api-key']).toBe('k-secret');
    expect(trace.request.headers['x-api-key']).toBe('••••••');
    expect(JSON.stringify(trace)).not.toContain('k-secret');
    expect(trace.problem).toBeUndefined();
    expect(trace.result).toEqual([
      {
        service: 'std',
        name: { en: 'Standard', ar: 'Standard' },
        price: { amount: 1550, currency: 'AED' },
        days: { min: 1, max: 2 },
      },
    ]);
  });

  it('says what is wrong with an answer, in words', async () => {
    reply = { status: 200, body: JSON.stringify({ data: { options: [{ fee: 15.5 }] } }) };
    const fraction = await runStep(
      calls,
      courier({ wholeUnits: false, currency: '', name: '', service: '', daysMin: '', daysMax: '' }),
      { apiKey: 'k' },
      'rates',
      shipment,
    );
    expect(fraction.problem).toBe('fee has a fraction: tick "in whole units" if it is 15.00, not 1500');
    const missing = await runStep(
      calls,
      courier({ price: 'price', currency: '', name: '', service: '', daysMin: '', daysMax: '' }),
      { apiKey: 'k' },
      'rates',
      shipment,
    );
    expect(missing.problem).toBe('Nothing at price');
    reply = { status: 500, body: 'oops' };
    expect((await runStep(calls, courier(), { apiKey: 'k' }, 'rates', shipment)).problem).toBe('It answered 500');
    reply = { status: 200, body: '<html>' };
    expect((await runStep(calls, courier(), { apiKey: 'k' }, 'rates', shipment)).problem).toBe(
      'Its answer is not JSON',
    );
    expect((await runStep(calls, payments(), {}, 'refund', {})).problem).toBe('This step is not set up');
  });

  it('sends a form with headers, and matches their words to ours', async () => {
    reply = { status: 201, body: JSON.stringify({ id: 'pay_1', links: { pay: 'https://pay.example.com/pay_1' } }) };
    const payment = apiConnector(
      { id: 'own-1', name: { en: 'Gateway', ar: 'البوابة' }, recipe: payments() },
      calls,
    ) as PaymentConnector;
    const started = await payment.start(
      { apiKey: 'tok' },
      {
        reference: '1001',
        amount: { amount: 1050, currency: 'AED' },
        returnUrl: 'https://shop.example/r',
        idempotencyKey: 'idem-1',
      },
    );
    expect(started).toEqual({ id: 'pay_1', redirectUrl: 'https://pay.example.com/pay_1' });
    expect(received.method).toBe('POST');
    expect(received.headers['authorization']).toBe('Bearer tok');
    expect(received.headers['idempotency-key']).toBe('idem-1');
    expect(received.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(received.body).toBe('amount=1050&currency=AED&ref=Order+1001');

    reply = { status: 200, body: JSON.stringify({ status: 'SUCCEEDED' }) };
    expect(await payment.status({ apiKey: 'tok' }, 'pay 1')).toBe('paid');
    expect(received.url).toBe('/payments/pay%201');
    reply = { status: 200, body: JSON.stringify({ status: 'weird' }) };
    await expect(payment.status({ apiKey: 'tok' }, 'pay_1')).rejects.toMatchObject({
      status: 502,
      message: 'Gateway: "weird" at status is not matched to one of our words.',
    });
    await expect(
      payment.refund({}, { id: 'p', amount: { amount: 1, currency: 'AED' }, idempotencyKey: 'k' }),
    ).rejects.toMatchObject({
      code: 'NO_REFUND_STEP',
    });
    expect(await payment.webhook({}, { headers: {}, body: '{}' })).toBeNull();
  });

  it('puts values into JSON as they are, and keys in the address hidden from the trace', async () => {
    const recipe = apiRecipe.parse({
      kind: 'courier',
      baseUrl: base,
      auth: { type: 'query', name: 'key' },
      trackingLink: 'https://track.example.com/{number}',
      steps: {
        rates: {
          method: 'POST',
          path: '/quote',
          body: '{"weight": "{{weightKg}}", "to": {"country": "{{to.country}}", "lines": "{{to.lines}}"}, "note": "{{parcels}} parcels"}',
          answer: { list: '', price: 'total' },
        },
      },
    });
    reply = { status: 200, body: JSON.stringify({ total: 2000 }) };
    const trace = await runStep(calls, recipe, { apiKey: 'q-secret' }, 'rates', shipment);
    expect(JSON.parse(received.body)).toEqual({
      weight: 1.5,
      to: { country: 'SA', lines: ['Street 1', 'Villa 2'] },
      note: '2 parcels',
    });
    expect(received.url).toBe('/quote?key=q-secret');
    expect(trace.request.url).toBe(`${base}/quote?key=••••••`);
    expect(trace.result).toEqual([
      { service: 'rate-1', name: { en: 'Rate 1', ar: 'Rate 1' }, price: { amount: 2000, currency: 'AED' } },
    ]);
    const service = apiConnector({ id: 'own-2', name: { en: 'Q', ar: 'Q' }, recipe }, calls) as CourierConnector;
    expect(service.trackingLink?.({}, 'A 1')).toBe('https://track.example.com/A%201');
    expect(service.track).toBeUndefined();
  });
});

describe('made-up data for the Test button', () => {
  it('is in the store’s country and currency, changed as asked', () => {
    expect(sampleInput('rates', { country: 'KW', currency: 'KWD' }, { weightKg: 2, whole: 12.5 })).toMatchObject({
      to: { country: 'KW' },
      parcels: [{ weightGrams: 2000 }],
      value: { amount: 12500, currency: 'KWD' },
    });
    expect(sampleInput('start', { country: 'AE', currency: 'AED' }, {})).toMatchObject({
      amount: { amount: 1000, currency: 'AED' },
    });
    expect(sampleInput('send', { country: 'AE', currency: 'AED' }, { to: 'a@example.com' })).toMatchObject({
      to: 'a@example.com',
    });
  });
});
