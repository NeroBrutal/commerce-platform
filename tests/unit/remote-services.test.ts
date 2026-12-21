import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  isPublicAddress,
  OutsideCalls,
  remoteConnector,
  remoteManifest,
  signBody,
  verifySignature,
  type MessageConnector,
  type PaymentConnector,
  type RemoteService,
} from '@commerce/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { manifest as sampleManifest, signedByPlatform } from '../../examples/remote-courier/server.js';

describe('addresses the platform calls', () => {
  it('are public ones only', () => {
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isPublicAddress(address)).toBe(true);
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '::',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      'not an address',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it('start with https, carry no password, and are not this machine', () => {
    const calls = new OutsideCalls();
    expect(calls.refuses('https://pay.example.com/api')).toBeNull();
    expect(calls.refuses('http://pay.example.com')).toBe('Use an address starting with https://');
    expect(calls.refuses('pay.example.com')).toBe('Use a full address, starting with https://');
    expect(calls.refuses('https://me:secret@pay.example.com')).toBe('Leave the name and password out of the address');
    for (const address of ['https://localhost', 'https://api.localhost', 'https://127.0.0.1:5100', 'https://[::1]/']) {
      expect(calls.refuses(address), address).toBe('Use a public address');
    }
    expect(new OutsideCalls({ allowLocal: true }).refuses('http://127.0.0.1:8080')).toBeNull();
  });

  it('are refused before anything is sent', async () => {
    await expect(new OutsideCalls().request('https://10.0.0.1/', { method: 'GET' })).rejects.toMatchObject({
      problem: 'address',
    });
  });
});

describe('calls to an address', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/moved') return void response.writeHead(302, { location: 'http://10.0.0.1/' }).end();
      if (request.url === '/large') return void response.end('x'.repeat(5000));
      if (request.url === '/slow') return void setTimeout(() => response.end('late'), 1000);
      response.end('fine');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());
  const calls = new OutsideCalls({ allowLocal: true, timeoutMs: 200, maxBytes: 1000 });

  it('get the answer', async () => {
    expect(await calls.request(`${base}/`, { method: 'GET' })).toEqual({ status: 200, body: 'fine' });
  });
  it('never follow a redirect, stop at the size limit, and give up after the time limit', async () => {
    await expect(calls.request(`${base}/moved`, { method: 'GET' })).rejects.toMatchObject({ problem: 'redirect' });
    await expect(calls.request(`${base}/large`, { method: 'GET' })).rejects.toMatchObject({ problem: 'size' });
    await expect(calls.request(`${base}/slow`, { method: 'GET' })).rejects.toMatchObject({
      problem: 'timeout',
      message: 'did not answer within 0.2 seconds',
    });
  });
});

describe('signed calls', () => {
  const key = 'sk_test';
  const body = '{"a":1}';
  it('are checked with the key, the body and the time', () => {
    const header = signBody(key, body);
    expect(verifySignature(key, header, body)).toBe(true);
    expect(verifySignature('sk_other', header, body)).toBe(false);
    expect(verifySignature(key, header, '{"a":2}')).toBe(false);
    expect(verifySignature(key, undefined, body)).toBe(false);
    const old = Math.floor(Date.now() / 1000) - 600;
    expect(verifySignature(key, signBody(key, body, old), body)).toBe(false);
  });
  it("match the example's own check, which developers copy", () => {
    expect(signedByPlatform(key, signBody(key, body), body)).toBe(true);
    expect(signedByPlatform(key, signBody('sk_other', body), body)).toBe(false);
  });
});

describe('what a service says it is', () => {
  it('is read from the example as it is, Arabic filled from English where missing', () => {
    const read = remoteManifest.parse(sampleManifest);
    expect(read).toMatchObject({ kind: 'courier', checksSettings: true, tracks: true });
    const english = remoteManifest.parse({ kind: 'courier', name: { en: 'Fast' } });
    expect(english.name).toEqual({ en: 'Fast', ar: 'Fast' });
    expect(english.settings).toEqual([]);
  });
  it('is refused when it would not work', () => {
    expect(remoteManifest.safeParse({ kind: 'messaging', name: { en: 'Texts' } }).success).toBe(false);
    expect(remoteManifest.safeParse({ kind: 'payment', name: { en: '' } }).success).toBe(false);
    const listOfSecrets = {
      kind: 'payment',
      name: { en: 'Pay' },
      settings: [
        {
          key: 'keys',
          kind: 'list',
          label: { en: 'Keys' },
          columns: [{ key: 'key', kind: 'secret', label: { en: 'Key' } }],
        },
      ],
    };
    expect(remoteManifest.safeParse(listOfSecrets).success).toBe(false);
    const choiceWithout = { key: 'mode', kind: 'choice', label: { en: 'Mode' } };
    expect(remoteManifest.safeParse({ kind: 'payment', name: { en: 'Pay' }, settings: [choiceWithout] }).success).toBe(
      false,
    );
    expect(
      remoteManifest.safeParse({ kind: 'courier', name: { en: 'C' }, trackingLink: 'http://x.example/{number}' })
        .success,
    ).toBe(false);
  });
});

describe('a payment or message service on its own server', () => {
  const key = 'sk_unit';
  let answer: (path: string, body: Record<string, unknown>) => [number, unknown];
  const seen: { path: string; signed: boolean; service: string | undefined }[] = [];
  let server: Server;
  let service: RemoteService;
  const read = (request: IncomingMessage) =>
    new Promise<string>((done) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => done(body));
    });
  beforeAll(async () => {
    server = createServer((request: IncomingMessage, response: ServerResponse) => {
      void read(request).then((body) => {
        const path = request.url ?? '';
        const signed = verifySignature(key, request.headers['x-platform-signature'] as string, body);
        seen.push({ path, signed, service: request.headers['x-platform-service'] as string | undefined });
        const [status, reply] = answer(path, JSON.parse(body) as Record<string, unknown>);
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    service = {
      id: 'own-unit',
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      name: { en: 'Our gateway', ar: 'بوابتنا' },
      manifest: remoteManifest.parse({ kind: 'payment', name: { en: 'Gateway' } }),
      signingKey: key,
    };
  });
  afterAll(() => server.close());
  const calls = new OutsideCalls({ allowLocal: true, timeoutMs: 1000 });

  it('is called signed, with the settings and the input, and its answer is checked', async () => {
    const payment = remoteConnector(service, calls) as PaymentConnector;
    answer = (path, body) =>
      path === '/start'
        ? [
            200,
            {
              id: 'p_1',
              redirectUrl: 'https://pay.example.com/p_1',
              extra: (body['payment'] as { reference: string }).reference,
            },
          ]
        : [200, { state: 'paid' }];
    const start = {
      reference: '1001',
      amount: { amount: 5000, currency: 'AED' },
      returnUrl: 'https://shop.example/r',
      idempotencyKey: 'k1',
    };
    expect(await payment.start({ merchant: 'm-1' }, start)).toEqual({
      id: 'p_1',
      redirectUrl: 'https://pay.example.com/p_1',
    });
    expect(await payment.status({}, 'p_1')).toBe('paid');
    expect(seen).toEqual([
      { path: '/start', signed: true, service: 'own-unit' },
      { path: '/status', signed: true, service: 'own-unit' },
    ]);

    answer = () => [200, { id: 'p_1' }];
    await expect(payment.start({}, start)).rejects.toMatchObject({
      status: 502,
      code: 'SERVICE_FAILED',
      message: 'Our gateway did not answer as expected: its answer to start is not in the expected shape.',
    });
    answer = () => [401, { error: 'bad signature' }];
    await expect(payment.status({}, 'p_1')).rejects.toMatchObject({
      message:
        'Our gateway did not answer as expected: it refused our signature, so give its developer the newest signing key.',
    });
    answer = () => [500, {}];
    await expect(payment.status({}, 'p_1')).rejects.toMatchObject({
      message: 'Our gateway did not answer as expected: it answered 500 to status.',
    });
  });

  it('tells us about a payment with a call signed the same way, and anything else is ignored', async () => {
    const payment = remoteConnector(service, calls) as PaymentConnector;
    const body = JSON.stringify({ id: 'p_1', state: 'paid' });
    expect(await payment.webhook({}, { headers: { 'x-platform-signature': signBody(key, body) }, body })).toEqual({
      id: 'p_1',
      state: 'paid',
    });
    expect(await payment.webhook({}, { headers: { 'x-platform-signature': signBody('sk_x', body) }, body })).toBeNull();
    const odd = JSON.stringify({ id: 'p_1', state: 'gone' });
    expect(
      await payment.webhook({}, { headers: { 'x-platform-signature': signBody(key, odd) }, body: odd }),
    ).toBeNull();
  });

  it('sends messages on the channels it names', async () => {
    const texts = remoteConnector(
      { ...service, manifest: remoteManifest.parse({ kind: 'messaging', name: { en: 'Texts' }, channels: ['sms'] }) },
      calls,
    ) as MessageConnector;
    expect(texts.channels).toEqual(['sms']);
    answer = () => [200, { id: 'm_1' }];
    expect(await texts.send({}, { channel: 'sms', to: '+971500000000', text: 'Hi', idempotencyKey: 'k' })).toEqual({
      id: 'm_1',
    });
  });
});
