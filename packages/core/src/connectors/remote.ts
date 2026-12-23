import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AppError, invalid } from '../errors.js';
import { OutsideCallError, type OutsideAnswer, type OutsideCalls } from '../http/outside-calls.js';
import { checkFields, FIELD_KINDS, type SettingField, type SettingValues } from '../settings/fields.js';
import { SERVICE_KINDS, type Connector, type PaymentState, type ServiceKind } from './contracts.js';

/**
 * A developer's service on their own server. The platform reads what it is from `GET <address>/manifest`, then calls
 * `POST <address>/<call>` with JSON, signed with a key only that store's connection and the developer have. The
 * developer's guide is docs/remote-services.md; examples/remote-courier is a working one.
 */

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" with the signing key>` on every call, both ways. */
export const SIGNATURE_HEADER = 'x-platform-signature';
/** Which connection is calling, so one server can serve many stores, each with its own key. */
export const SERVICE_HEADER = 'x-platform-service';
/** How old a signed call may be, so a recorded one cannot be sent again later. */
const SIGNATURE_AGE_SECONDS = 300;

export const newSigningKey = () => `sk_${randomBytes(32).toString('base64url')}`;

const hmac = (key: string, at: number, body: string) => createHmac('sha256', key).update(`${at}.${body}`).digest('hex');

export function signBody(key: string, body: string, at = Math.floor(Date.now() / 1000)): string {
  return `t=${at},v1=${hmac(key, at, body)}`;
}

export function verifySignature(
  key: string,
  header: string | undefined,
  body: string,
  now = Math.floor(Date.now() / 1000),
): boolean {
  const parts = Object.fromEntries((header ?? '').split(',').map((part) => part.trim().split('=', 2)));
  const at = Number(parts['t']);
  const given = parts['v1'];
  if (!Number.isInteger(at) || typeof given !== 'string' || Math.abs(now - at) > SIGNATURE_AGE_SECONDS) return false;
  const expected = Buffer.from(hmac(key, at, body));
  const received = Buffer.from(given);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

// What a service says about itself ------------------------------------------------------------------------------------

/** Arabic is optional for a developer: the English shows where it is missing. */
const words = (max: number) =>
  z
    .object({ en: z.string().trim().min(1).max(max), ar: z.string().trim().max(max).optional() })
    .transform((text) => ({ en: text.en, ar: text.ar || text.en }));
const cell = z.union([z.string().max(500), z.number(), z.boolean()]);
const simpleKinds = FIELD_KINDS.filter((kind) => kind !== 'secret' && kind !== 'list');
const simpleField = z.object({
  key: z.string().max(40),
  kind: z.enum(simpleKinds),
  label: words(80),
  hint: words(300).optional(),
  required: z.boolean().optional(),
  default: cell.optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  whole: z.boolean().optional(),
  multiline: z.boolean().optional(),
  options: z
    .array(z.object({ value: z.string().max(60), label: words(80) }))
    .max(50)
    .optional(),
});
const field = simpleField
  .extend({
    kind: z.enum(FIELD_KINDS),
    columns: z.array(simpleField).min(1).max(10).optional(),
    maxRows: z.number().int().min(1).max(200).optional(),
  })
  .superRefine((each, context) => {
    if (each.kind === 'choice' && !each.options?.length) context.addIssue({ code: 'custom', message: 'needs options' });
    if (each.kind === 'list' && !each.columns) context.addIssue({ code: 'custom', message: 'needs columns' });
  });

export const remoteManifest = z
  .object({
    kind: z.enum(SERVICE_KINDS),
    name: words(60),
    summary: words(200).optional(),
    settings: z.array(field).max(30).default([]),
    /** Where it works. Left out: everywhere. */
    countries: z
      .array(z.string().regex(/^[A-Z]{2}$/))
      .max(250)
      .optional(),
    currencies: z
      .array(z.string().regex(/^[A-Z]{3}$/))
      .max(200)
      .optional(),
    /** Messages: which ones it sends. */
    channels: z
      .array(z.enum(['email', 'sms', 'whatsapp']))
      .min(1)
      .optional(),
    /** Delivery: the courier's page for a parcel, with {number} where the tracking number goes. */
    trackingLink: z
      .url()
      .max(500)
      .refine((link) => link.startsWith('https://') && link.includes('{number}'))
      .optional(),
    /** It answers `check`, to try a store's settings before they are saved. */
    checksSettings: z.boolean().default(false),
    /** Delivery: it answers `track`. */
    tracks: z.boolean().default(false),
  })
  .superRefine((manifest, context) => {
    if (manifest.kind === 'messaging' && !manifest.channels) {
      context.addIssue({ code: 'custom', path: ['channels'], message: 'say which messages it sends' });
    }
    try {
      checkFields('the service', manifest.settings as SettingField[]);
    } catch (error) {
      context.addIssue({ code: 'custom', path: ['settings'], message: (error as Error).message });
    }
  });
export type RemoteManifest = z.output<typeof remoteManifest>;

/** Reads what the service at an address is. Each problem comes back as a message for the address field. */
export async function readManifest(calls: OutsideCalls, address: string): Promise<RemoteManifest> {
  const refused = calls.refuses(address);
  if (refused) throw invalid({ url: refused });
  let answer: OutsideAnswer;
  try {
    answer = await calls.request(`${address}/manifest`, { method: 'GET' });
  } catch (problem) {
    if (!(problem instanceof OutsideCallError)) throw problem;
    throw invalid({ url: problem.problem === 'address' ? 'Use a public address' : `This address ${problem.message}` });
  }
  if (answer.status !== 200) throw invalid({ url: `This address answered ${answer.status} at /manifest` });
  const read = remoteManifest.safeParse(parse(answer.body));
  if (!read.success) {
    const first = read.error.issues[0]!;
    const where = first.path.length > 0 ? ` (${first.path.join('.')})` : '';
    throw invalid({ url: `Its /manifest is not in the expected shape${where}: ${first.message}` });
  }
  return read.data;
}

/** "https://x.example/api/" and "https://x.example/api" are one address. */
export const plainAddress = (address: string) => address.trim().replace(/\/+$/, '');

// Making it a service --------------------------------------------------------------------------------------------------

const money = z.object({ amount: z.number().int().min(0), currency: z.string().regex(/^[A-Z]{3}$/) });
const paymentState = z.enum(['pending', 'paid', 'failed', 'cancelled', 'refunded']);
const parcelState = z.enum(['created', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'returned']);
const answers = {
  hello: z.object({ ok: z.literal(true) }),
  check: z.object({ fields: z.record(z.string().max(40), z.string().max(200)).optional() }),
  start: z.object({ id: z.string().min(1).max(200), redirectUrl: z.url() }),
  status: z.object({ state: paymentState }),
  refund: z.object({ id: z.string().min(1).max(200), state: z.enum(['pending', 'refunded', 'failed']) }),
  rates: z.object({
    rates: z
      .array(
        z.object({
          service: z.string().min(1).max(100),
          name: words(100),
          price: money,
          days: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }).optional(),
        }),
      )
      .max(50),
  }),
  track: z.object({
    state: parcelState,
    events: z
      .array(
        z.object({ at: z.iso.datetime({ offset: true }), state: parcelState, place: z.string().max(200).optional() }),
      )
      .max(200),
  }),
  send: z.object({ id: z.string().min(1).max(200) }),
};
type Call = keyof typeof answers;
const paymentUpdate = z.object({ id: z.string().min(1).max(200), state: paymentState });

export interface RemoteService {
  /** own-<id>, sent with every call. */
  id: string;
  url: string;
  name: { en: string; ar: string };
  manifest: RemoteManifest;
  signingKey: string;
}

/** One signed call. An answer that is not 2xx JSON in the call's shape is the service failing. */
async function signedCall<C extends Call>(
  calls: OutsideCalls,
  service: RemoteService,
  name: C,
  payload: object,
): Promise<z.output<(typeof answers)[C]>> {
  const failed = (why: string) =>
    new AppError(502, 'SERVICE_FAILED', `${service.name.en} did not answer as expected: ${why}.`);
  const body = JSON.stringify(payload);
  let answer: OutsideAnswer;
  try {
    answer = await calls.request(`${service.url}/${name}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SIGNATURE_HEADER]: signBody(service.signingKey, body),
        [SERVICE_HEADER]: service.id,
      },
      body,
    });
  } catch (problem) {
    if (!(problem instanceof OutsideCallError)) throw problem;
    throw new AppError(502, 'SERVICE_FAILED', `${service.name.en} ${problem.message}.`);
  }
  if (answer.status === 401 || answer.status === 403) {
    throw failed('it refused our signature, so give its developer the newest signing key');
  }
  if (answer.status < 200 || answer.status > 299) throw failed(`it answered ${answer.status} to ${name}`);
  const read = answers[name].safeParse(parse(answer.body));
  if (!read.success) throw failed(`its answer to ${name} is not in the expected shape`);
  return read.data as z.output<(typeof answers)[C]>;
}

/** The service, in the same shape as the ones modules bring: business code cannot tell them apart. */
export function remoteConnector(service: RemoteService, calls: OutsideCalls): Connector {
  const { manifest } = service;
  const call = <C extends Call>(name: C, payload: object) => signedCall(calls, service, name, payload);

  const base = {
    id: service.id,
    name: service.name,
    summary: manifest.summary ?? { en: service.url, ar: service.url },
    settings: manifest.settings as SettingField[],
    ...(manifest.countries ? { countries: manifest.countries } : {}),
    ...(manifest.currencies ? { currencies: manifest.currencies } : {}),
    ...(manifest.checksSettings
      ? {
          async check(settings: SettingValues) {
            const { fields } = await call('check', { settings });
            const declared = new Set(manifest.settings.map((each) => each.key));
            const known = Object.entries(fields ?? {}).filter(([key]) => declared.has(key));
            if (known.length > 0) throw invalid(Object.fromEntries(known));
            if (fields && Object.keys(fields).length > 0) throw invalid({ settings: Object.values(fields)[0]! });
          },
        }
      : {}),
  };

  const kind: ServiceKind = manifest.kind;
  switch (kind) {
    case 'payment':
      return {
        ...base,
        kind,
        start: (settings, payment) => call('start', { settings, payment }),
        status: async (settings, id) => (await call('status', { settings, id })).state,
        refund: (settings, refund) => call('refund', { settings, refund }),
        // The service tells us about a payment with a call signed the same way.
        webhook(_settings, { headers, body }) {
          if (!verifySignature(service.signingKey, headers[SIGNATURE_HEADER], body)) return Promise.resolve(null);
          const read = paymentUpdate.safeParse(parse(body));
          return Promise.resolve(read.success ? { id: read.data.id, state: read.data.state as PaymentState } : null);
        },
      };
    case 'courier':
      return {
        ...base,
        kind,
        rates: async (settings, shipment) => (await call('rates', { settings, shipment })).rates,
        ...(manifest.trackingLink
          ? {
              trackingLink: (_settings, number) =>
                manifest.trackingLink!.replace('{number}', encodeURIComponent(number)),
            }
          : {}),
        ...(manifest.tracks
          ? {
              async track(settings: SettingValues, trackingNumber: string) {
                const found = await call('track', { settings, trackingNumber });
                return { ...found, events: found.events.map((event) => ({ ...event, at: new Date(event.at) })) };
              },
            }
          : {}),
      };
    case 'messaging':
      return {
        ...base,
        kind,
        channels: manifest.channels ?? [],
        send: (settings, { attachments: _files, ...message }) => call('send', { settings, message }),
      };
  }
}

/** Says hello with the signing key: proves the address answers and the developer has the right key. */
export async function sayHello(service: RemoteService, calls: OutsideCalls): Promise<void> {
  await signedCall(calls, service, 'hello', {});
}

function parse(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}
