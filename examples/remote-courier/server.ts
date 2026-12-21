/**
 * A delivery service on its own server, which a store connects in Services → Delivery → Add your own → "A service on
 * its own server". No packages: Node 24 runs it as it is.
 *
 *   SIGNING_KEY=sk_… PORT=8080 node server.ts
 *
 * The platform shows the signing key once, when the service is connected. The guide is docs/remote-services.md.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';

/** What the platform reads at GET /manifest: what this service is and what a store fills in to use it. */
export const manifest = {
  kind: 'courier',
  name: { en: 'Sample couriers', ar: 'شركة الشحن النموذجية' },
  summary: {
    en: 'Delivery across the Gulf, priced by weight. A sample service on its own server.',
    ar: 'توصيل في دول الخليج حسب الوزن. خدمة نموذجية على خادمها الخاص.',
  },
  settings: [
    {
      key: 'account',
      kind: 'text',
      label: { en: 'Account number', ar: 'رقم الحساب' },
      hint: { en: 'Your account with us, such as ACC-1234.', ar: 'حسابك لدينا، مثل ACC-1234.' },
      required: true,
    },
    {
      key: 'nextDay',
      kind: 'yes-no',
      label: { en: 'Offer next-day delivery', ar: 'عرض التوصيل في اليوم التالي' },
      default: false,
    },
  ],
  countries: ['AE', 'SA', 'OM', 'KW', 'BH', 'QA'],
  trackingLink: 'https://track.example.com/{number}',
  checksSettings: true,
  tracks: true,
};

/** How old a signed call may be, in seconds. */
const MAX_AGE = 300;

/** Checks `x-platform-signature: t=<seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. */
export function signedByPlatform(key: string, header: string | undefined, body: string): boolean {
  const parts = Object.fromEntries((header ?? '').split(',').map((part) => part.trim().split('=', 2)));
  const at = Number(parts['t']);
  if (!Number.isInteger(at) || Math.abs(Date.now() / 1000 - at) > MAX_AGE || typeof parts['v1'] !== 'string') {
    return false;
  }
  const expected = Buffer.from(createHmac('sha256', key).update(`${at}.${body}`).digest('hex'));
  const given = Buffer.from(parts['v1']);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

interface Shipment {
  to: { country: string };
  parcels: { weightGrams: number }[];
  value: { currency: string };
}

/** The answer to each call. `settings` are what the store filled in. */
const calls: Record<string, (input: Record<string, unknown>, settings: Record<string, unknown>) => unknown> = {
  hello: () => ({ ok: true }),

  check: (_input, settings) =>
    String(settings['account'] ?? '').startsWith('ACC-')
      ? {}
      : { fields: { account: 'Use your account number with us, such as ACC-1234' } },

  rates: (input, settings) => {
    const shipment = input['shipment'] as Shipment;
    if (!manifest.countries.includes(shipment.to.country)) return { rates: [] };
    const kilos = Math.max(1, Math.ceil(shipment.parcels.reduce((sum, parcel) => sum + parcel.weightGrams, 0) / 1000));
    const price = 1500 + (kilos - 1) * 200;
    const currency = shipment.value.currency;
    const rates = [
      {
        service: 'standard',
        name: { en: 'Standard', ar: 'عادي' },
        price: { amount: price, currency },
        days: { min: 2, max: 3 },
      },
    ];
    if (settings['nextDay'] === true) {
      rates.push({
        service: 'next-day',
        name: { en: 'Next day', ar: 'اليوم التالي' },
        price: { amount: price * 2, currency },
        days: { min: 1, max: 1 },
      });
    }
    return { rates };
  },

  track: () => {
    const day = 86_400_000;
    const now = Date.now();
    return {
      state: 'in_transit',
      events: [
        { at: new Date(now - 2 * day).toISOString(), state: 'created' },
        { at: new Date(now - day).toISOString(), state: 'picked_up', place: 'Dubai' },
        { at: new Date(now).toISOString(), state: 'in_transit', place: 'Abu Dhabi' },
      ],
    };
  },
};

/** `keyFor` gives the signing key of a connection (`x-platform-service`), as one server can serve many stores. */
export function sampleCourier(keyFor: (service: string) => string | undefined): Server {
  return createServer((request, response) => {
    void answer(request, response, keyFor).catch(() => send(response, 500, { error: 'Something went wrong' }));
  });
}

async function answer(
  request: IncomingMessage,
  response: ServerResponse,
  keyFor: (service: string) => string | undefined,
): Promise<void> {
  const path = new URL(request.url ?? '/', 'http://here').pathname.replace(/^\//, '');
  if (request.method === 'GET' && path === 'manifest') return send(response, 200, manifest);
  const call = calls[path];
  if (request.method !== 'POST' || !call) return send(response, 404, { error: 'No such call' });

  const body = await read(request);
  if (body === null) return send(response, 413, { error: 'Too large' });
  const key = keyFor(String(request.headers['x-platform-service'] ?? ''));
  const signature = request.headers['x-platform-signature'];
  if (!key || !signedByPlatform(key, typeof signature === 'string' ? signature : undefined, body)) {
    return send(response, 401, { error: 'Not signed by the platform' });
  }
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return send(response, 400, { error: 'Not JSON' });
  }
  send(response, 200, call(input, (input['settings'] as Record<string, unknown> | undefined) ?? {}));
}

function read(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 100_000) {
        resolve(null);
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

// Started from the command line, not imported by a test.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = process.env['SIGNING_KEY'];
  const port = Number(process.env['PORT'] ?? 8080);
  sampleCourier(() => key).listen(port, () => {
    console.log(`Sample couriers on http://localhost:${port}${key ? '' : ' (set SIGNING_KEY to answer calls)'}`);
  });
}
