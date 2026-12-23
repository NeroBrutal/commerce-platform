import { z } from 'zod';
import { AppError } from '../errors.js';
import { OutsideCallError, type OutsideCalls } from '../http/outside-calls.js';
import type { SettingField, SettingValues } from '../settings/fields.js';
import {
  SERVICE_KINDS,
  type Connector,
  type CourierRate,
  type Money,
  type ParcelState,
  type PaymentStart,
  type PaymentState,
  type Shipment,
} from './contracts.js';

/**
 * A service a store connects to an API without code: for each step of its kind, the request to send, with blanks where
 * our values go, and where the values we need are in the answer. Blanks and paths only read values: nothing in a
 * recipe runs. Written by staff in the dashboard, and later by an agent from the API's documentation.
 */

// Steps -----------------------------------------------------------------------------------------------------------------

export const STEPS = {
  payment: { start: true, status: true, refund: false },
  courier: { rates: true, track: false },
  messaging: { send: true },
} as const;
export type StepName = 'rates' | 'track' | 'start' | 'status' | 'refund' | 'send';

/** The blanks each step can use, such as {{to.country}}. */
export const BLANKS: Record<StepName, readonly string[]> = {
  rates: [
    'to.country',
    'to.city',
    'to.postalCode',
    'to.lines',
    'from.country',
    'from.city',
    'from.postalCode',
    'weightGrams',
    'weightKg',
    'parcels',
    'value.amount',
    'value.whole',
    'value.currency',
  ],
  track: ['trackingNumber'],
  start: [
    'reference',
    'amount.amount',
    'amount.whole',
    'amount.currency',
    'returnUrl',
    'idempotencyKey',
    'customer.name',
    'customer.email',
  ],
  status: ['id'],
  refund: ['id', 'amount.amount', 'amount.whole', 'amount.currency', 'idempotencyKey'],
  send: ['channel', 'to', 'subject', 'text', 'idempotencyKey'],
};

const BLANK = /\{\{\s*([\w.]+)\s*\}\}/g;
const ONLY_BLANK = /^\{\{\s*([\w.]+)\s*\}\}$/;
/** `data.rates[0].amount`, `[0].id`, or empty for the whole answer. */
const PATH = /^(?:(?:[A-Za-z_$][\w$-]*|\[\d+\])(?:\.[A-Za-z_$][\w$-]*|\[\d+\])*)?$/;

const path = (what: string) =>
  z
    .string()
    .trim()
    .max(200, 'Use at most 200 characters')
    .regex(PATH, `Write where ${what} is, such as data.items[0].${what.split(' ').at(-1)}`);
const requiredPath = (what: string) => path(what).min(1, 'Fill this in');

const PAYMENT_STATES = ['pending', 'paid', 'failed', 'cancelled', 'refunded'] as const;
const REFUND_STATES = ['pending', 'refunded', 'failed'] as const;
const PARCEL_STATES = ['created', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'returned'] as const;
const words = <T extends readonly [string, ...string[]]>(ours: T) =>
  z
    .array(z.object({ theirs: z.string().trim().min(1, 'Fill this in').max(100), ours: z.enum(ours) }))
    .min(1, 'Match at least one of their words')
    .max(30);

const request = {
  method: z.enum(['GET', 'POST', 'PUT']),
  path: z
    .string()
    .trim()
    .max(500, 'Use at most 500 characters')
    .regex(/^\/\S*$/, 'Start with /, such as /v1/rates'),
  headers: z
    .array(
      z.object({
        name: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9-]{1,60}$/, 'Use a header name, such as Idempotency-Key'),
        value: z.string().trim().max(500),
      }),
    )
    .max(10)
    .default([]),
  body: z.string().max(10_000, 'Use at most 10,000 characters').default(''),
  /** JSON, or a form (name=value&…) as some payment APIs want. */
  bodyType: z.enum(['json', 'form']).default('json'),
};

const amountRead = {
  /** The amount is in whole units (15.00), not the smallest unit (1500). */
  wholeUnits: z.boolean().default(false),
};

const stepSchemas = {
  rates: z.object({
    ...request,
    answer: z.object({
      /** Where the list of rates is. Empty: the answer is one rate. */
      list: path('the list').default(''),
      price: requiredPath('the price'),
      ...amountRead,
      currency: path('the currency').default(''),
      service: path('the service code').default(''),
      name: path('the name').default(''),
      daysMin: path('the fewest days').default(''),
      daysMax: path('the most days').default(''),
    }),
  }),
  track: z.object({
    ...request,
    answer: z.object({
      state: requiredPath('the state'),
      states: words(PARCEL_STATES),
      events: path('the list of events').default(''),
      eventAt: path('the time').default(''),
      eventState: path('the state').default(''),
      eventPlace: path('the place').default(''),
    }),
  }),
  start: z.object({
    ...request,
    answer: z.object({ id: requiredPath('the id'), redirectUrl: requiredPath('the payment page') }),
  }),
  status: z.object({
    ...request,
    answer: z.object({ state: requiredPath('the state'), states: words(PAYMENT_STATES) }),
  }),
  refund: z.object({
    ...request,
    answer: z.object({ id: requiredPath('the id'), state: requiredPath('the state'), states: words(REFUND_STATES) }),
  }),
  send: z.object({ ...request, answer: z.object({ id: requiredPath('the id') }) }),
};
type Steps = { [S in StepName]?: z.output<(typeof stepSchemas)[S]> };

const recipeShape = z.object({
  kind: z.enum(SERVICE_KINDS),
  baseUrl: z
    .string()
    .trim()
    .min(1, 'Fill this in')
    .max(300, 'Use at most 300 characters')
    .transform((url) => url.replace(/\/+$/, '')),
  auth: z.discriminatedUnion('type', [
    z.object({ type: z.literal('none') }),
    z.object({ type: z.literal('bearer') }),
    z.object({
      type: z.literal('header'),
      header: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9-]{1,60}$/, 'Use a header name, such as X-Api-Key'),
    }),
    z.object({
      type: z.literal('query'),
      name: z
        .string()
        .trim()
        .regex(/^[\w.-]{1,60}$/, 'Use a name, such as api_key'),
    }),
    z.object({ type: z.literal('basic'), user: z.string().trim().min(1, 'Fill this in').max(200) }),
  ]),
  /** Messages: what it sends. */
  channel: z.enum(['email', 'sms', 'whatsapp']).optional(),
  /** Delivery: the courier's page for a parcel, with {number} where the tracking number goes. */
  trackingLink: z
    .string()
    .trim()
    .max(500)
    .refine((link) => link === '' || (link.startsWith('https://') && link.includes('{number}')), {
      message: 'Use an https:// address with {number} where the tracking number goes',
    })
    .default(''),
  steps: z.object({
    rates: stepSchemas.rates.optional(),
    track: stepSchemas.track.optional(),
    start: stepSchemas.start.optional(),
    status: stepSchemas.status.optional(),
    refund: stepSchemas.refund.optional(),
    send: stepSchemas.send.optional(),
  }),
});

/** Checks a recipe. A draft, being tried one step at a time, may leave out steps its kind needs. */
const checked = (whole: boolean) => (recipe: z.output<typeof recipeShape>, context: z.RefinementCtx) => {
  const offered = STEPS[recipe.kind] as Record<string, boolean>;
  for (const [name, required] of Object.entries(offered)) {
    if (whole && required && !recipe.steps[name as StepName]) {
      context.addIssue({ code: 'custom', path: ['steps', name], message: 'This step is needed' });
    }
  }
  const track = recipe.steps.track?.answer;
  if (track?.events && !track.eventAt) {
    context.addIssue({ code: 'custom', path: ['steps', 'track', 'answer', 'eventAt'], message: 'Fill this in' });
  }
  if (recipe.kind === 'messaging' && !recipe.channel) {
    context.addIssue({ code: 'custom', path: ['channel'], message: 'Choose what it sends' });
  }
  for (const [name, step] of Object.entries(recipe.steps) as [StepName, NonNullable<Steps[StepName]>][]) {
    if (!step) continue;
    if (!(name in offered)) {
      context.addIssue({ code: 'custom', path: ['steps', name], message: 'This kind of service has no such step' });
      continue;
    }
    const wrong = (where: (string | number)[], text: string) => {
      const unknown = [...text.matchAll(BLANK)]
        .map((found) => found[1]!)
        .find((blank) => !BLANKS[name].includes(blank));
      if (unknown) {
        context.addIssue({
          code: 'custom',
          path: ['steps', name, ...where],
          message: `{{${unknown}}} is not a blank this step has`,
        });
      }
    };
    wrong(['path'], step.path);
    step.headers.forEach((header, index) => wrong(['headers', index, 'value'], header.value));
    if (step.body.trim() !== '') {
      const parsed = readJson(step.body);
      if (parsed === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['steps', name, 'body'],
          message: 'Write the body as JSON, with each blank in quotes: "{{weightKg}}"',
        });
      } else if (step.bodyType === 'form' && !isFlat(parsed)) {
        context.addIssue({
          code: 'custom',
          path: ['steps', name, 'body'],
          message: 'A form body is one level of names and values',
        });
      } else wrong(['body'], step.body);
    }
  }
};
export const apiRecipe = recipeShape.superRefine(checked(true));
export const apiRecipeDraft = recipeShape.superRefine(checked(false));
export type ApiRecipe = z.output<typeof apiRecipe>;

/** What a store fills in for the recipe's sign-in: its key, token or password, stored encrypted. */
export function apiFields(recipe: ApiRecipe): SettingField[] {
  if (recipe.auth.type === 'none') return [];
  const label =
    recipe.auth.type === 'basic'
      ? { en: 'Password', ar: 'كلمة المرور' }
      : recipe.auth.type === 'bearer'
        ? { en: 'Token', ar: 'الرمز' }
        : { en: 'API key', ar: 'مفتاح الواجهة' };
  return [{ key: 'apiKey', kind: 'secret', label, required: true }];
}

// Running a step ----------------------------------------------------------------------------------------------------------

/** What a step sent and got back, for the Test button. Keys are hidden. */
export interface StepTrace {
  request: { method: string; url: string; headers: Record<string, string>; body?: string };
  answer?: { status: number; body: string };
  /** What was read from the answer. */
  result?: unknown;
  /** Why the step failed, in words. */
  problem?: string;
}

const HIDDEN = '••••••';
const TRACE_MAX = 20_000;

/** Runs one step with its input and gives back the whole trace. It never throws for the service's sake. */
export async function runStep(
  calls: OutsideCalls,
  recipe: ApiRecipe,
  settings: SettingValues,
  name: StepName,
  input: Record<string, unknown>,
): Promise<StepTrace> {
  const step = recipe.steps[name];
  if (!step) return { request: { method: '', url: '', headers: {} }, problem: 'This step is not set up' };
  const values = blanks(name, input);
  const secret = String(settings['apiKey'] ?? '');

  let url = recipe.baseUrl + step.path.replace(BLANK, (_all, blank: string) => encodeURIComponent(text(values[blank])));
  let shownUrl = url;
  const headers: Record<string, string> = { accept: 'application/json' };
  const shownHeaders: Record<string, string> = { accept: 'application/json' };
  for (const header of step.headers) {
    const value = header.value.replace(BLANK, (_all, blank: string) => text(values[blank])).replace(/[\r\n]/g, ' ');
    headers[header.name.toLowerCase()] = value;
    shownHeaders[header.name.toLowerCase()] = value;
  }
  const auth = recipe.auth;
  if (auth.type === 'bearer') {
    headers['authorization'] = `Bearer ${secret}`;
    shownHeaders['authorization'] = `Bearer ${HIDDEN}`;
  } else if (auth.type === 'basic') {
    headers['authorization'] = `Basic ${Buffer.from(`${auth.user}:${secret}`).toString('base64')}`;
    shownHeaders['authorization'] = `Basic ${HIDDEN}`;
  } else if (auth.type === 'header') {
    headers[auth.header.toLowerCase()] = secret;
    shownHeaders[auth.header.toLowerCase()] = HIDDEN;
  } else if (auth.type === 'query') {
    const join = url.includes('?') ? '&' : '?';
    url += `${join}${encodeURIComponent(auth.name)}=${encodeURIComponent(secret)}`;
    shownUrl += `${join}${encodeURIComponent(auth.name)}=${HIDDEN}`;
  }
  let body: string | undefined;
  if (step.method !== 'GET' && step.body.trim() !== '') {
    const filled = fillJson(readJson(step.body), values);
    if (step.bodyType === 'form') {
      body = new URLSearchParams(
        Object.entries(filled as Record<string, unknown>)
          .filter(([, value]) => value !== null && value !== undefined)
          .map(([key, value]) => [key, text(value)]),
      ).toString();
      headers['content-type'] = shownHeaders['content-type'] = 'application/x-www-form-urlencoded';
    } else {
      body = JSON.stringify(filled);
      headers['content-type'] = shownHeaders['content-type'] = 'application/json';
    }
  }

  const trace: StepTrace = {
    request: { method: step.method, url: shownUrl, headers: shownHeaders, ...(body === undefined ? {} : { body }) },
  };
  try {
    const answer = await calls.request(url, { method: step.method, headers, ...(body === undefined ? {} : { body }) });
    // A service that says the key back, as some do in an error, never shows it in a trace.
    const said = secret.length >= 4 ? answer.body.replaceAll(secret, HIDDEN) : answer.body;
    trace.answer = { status: answer.status, body: said.length > TRACE_MAX ? `${said.slice(0, TRACE_MAX)}…` : said };
    if (answer.status < 200 || answer.status > 299) return { ...trace, problem: `It answered ${answer.status}` };
    const json = said.trim() === '' ? {} : readJson(said);
    if (json === undefined) return { ...trace, problem: 'Its answer is not JSON' };
    trace.result = read(name, step as never, json, input);
    return trace;
  } catch (problem) {
    if (problem instanceof OutsideCallError) {
      return {
        ...trace,
        problem: problem.problem === 'address' ? 'Its address is not public' : `It ${problem.message}`,
      };
    }
    if (problem instanceof ReadProblem) return { ...trace, problem: problem.message };
    throw problem;
  }
}

/** The service, in the same shape as the ones modules bring. */
export function apiConnector(
  service: { id: string; name: { en: string; ar: string }; recipe: ApiRecipe },
  calls: OutsideCalls,
): Connector {
  const { recipe } = service;
  const run = async <T>(settings: SettingValues, name: StepName, input: Record<string, unknown>): Promise<T> => {
    const trace = await runStep(calls, recipe, settings, name, input);
    if (trace.problem) throw new AppError(502, 'SERVICE_FAILED', `${service.name.en}: ${trace.problem}.`);
    return trace.result as T;
  };
  const base = {
    id: service.id,
    name: service.name,
    summary: { en: recipe.baseUrl, ar: recipe.baseUrl },
    settings: apiFields(recipe),
  };
  switch (recipe.kind) {
    case 'payment':
      return {
        ...base,
        kind: 'payment',
        start: (settings, payment) => run(settings, 'start', { ...payment }),
        status: (settings, id) => run(settings, 'status', { id }),
        refund: (settings, refund) =>
          recipe.steps.refund
            ? run(settings, 'refund', { ...refund })
            : Promise.reject(new AppError(409, 'NO_REFUND_STEP', `${service.name.en} has no refund step.`)),
        // An API connected this way cannot tell us about a payment: its status is asked instead.
        webhook: () => Promise.resolve(null),
      };
    case 'courier':
      return {
        ...base,
        kind: 'courier',
        rates: (settings, shipment) => run(settings, 'rates', { ...shipment }),
        ...(recipe.trackingLink
          ? { trackingLink: (_settings, number) => recipe.trackingLink.replace('{number}', encodeURIComponent(number)) }
          : {}),
        ...(recipe.steps.track
          ? { track: (settings: SettingValues, trackingNumber: string) => run(settings, 'track', { trackingNumber }) }
          : {}),
      } as Connector;
    case 'messaging':
      return {
        ...base,
        kind: 'messaging',
        channels: recipe.channel ? [recipe.channel] : [],
        // Steps send what can be written into a request: files are not, and the service does not say it takes them.
        send: (settings, { attachments: _files, ...message }) => run(settings, 'send', { ...message }),
      };
  }
}

// Sample input, for the Test button -------------------------------------------------------------------------------------

/** What staff may change in a test, beside the samples. */
export const sampleChange = z
  .object({
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    city: z.string().max(100).optional(),
    weightKg: z.number().min(0).max(1000).optional(),
    trackingNumber: z.string().max(100).optional(),
    id: z.string().max(200).optional(),
    whole: z.number().min(0).max(1_000_000).optional(),
    to: z.string().max(200).optional(),
  })
  .default({});
export type SampleChange = z.output<typeof sampleChange>;

/** A made-up shipment, payment or message in the store's country and currency, changed as staff asked. */
export function sampleInput(
  name: StepName,
  store: { country: string; currency: string },
  change: SampleChange,
): Record<string, unknown> {
  const money = (whole: number): Money => ({
    amount: Math.round(whole * 10 ** decimals(store.currency)),
    currency: store.currency,
  });
  switch (name) {
    case 'rates': {
      const shipment: Shipment = {
        from: { country: store.country, city: change.city ?? '', lines: ['Sample warehouse'] },
        to: { country: change.country ?? store.country, city: change.city ?? '', lines: ['Sample street 1'] },
        parcels: [{ weightGrams: Math.round((change.weightKg ?? 1) * 1000) }],
        value: money(change.whole ?? 100),
      };
      return { ...shipment };
    }
    case 'track':
      return { trackingNumber: change.trackingNumber ?? 'TEST123' };
    case 'start': {
      const payment: PaymentStart = {
        reference: 'TEST-1001',
        amount: money(change.whole ?? 10),
        returnUrl: 'https://example.com/return',
        idempotencyKey: `test-${Date.now()}`,
        customer: { name: 'Sample customer', email: 'customer@example.com' },
      };
      return { ...payment };
    }
    case 'status':
      return { id: change.id ?? '' };
    case 'refund':
      return { id: change.id ?? '', amount: money(change.whole ?? 10), idempotencyKey: `test-${Date.now()}` };
    case 'send':
      return {
        channel: 'email',
        to: change.to ?? '',
        subject: 'Test',
        text: 'A test message.',
        idempotencyKey: `test-${Date.now()}`,
      };
  }
}

// Inside ----------------------------------------------------------------------------------------------------------------

class ReadProblem extends Error {}

/** How many digits after the point a currency has: 2 for AED, 3 for KWD, 0 for JPY. */
export function decimals(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

const whole = (money: Money | undefined) =>
  money ? Number((money.amount / 10 ** decimals(money.currency)).toFixed(decimals(money.currency))) : undefined;

/** The values a step's blanks are filled with. */
function blanks(name: StepName, input: Record<string, unknown>): Record<string, unknown> {
  if (name === 'rates') {
    const shipment = input as unknown as Shipment;
    const grams = shipment.parcels.reduce((sum, parcel) => sum + parcel.weightGrams, 0);
    return {
      'to.country': shipment.to.country,
      'to.city': shipment.to.city,
      'to.postalCode': shipment.to.postalCode,
      'to.lines': shipment.to.lines,
      'from.country': shipment.from.country,
      'from.city': shipment.from.city,
      'from.postalCode': shipment.from.postalCode,
      weightGrams: grams,
      weightKg: grams / 1000,
      parcels: shipment.parcels.length,
      'value.amount': shipment.value.amount,
      'value.whole': whole(shipment.value),
      'value.currency': shipment.value.currency,
    };
  }
  const flat: Record<string, unknown> = {};
  for (const blank of BLANKS[name]) flat[blank] = valueAt(input, blank);
  for (const money of ['amount'] as const) {
    if (BLANKS[name].includes(`${money}.whole`)) flat[`${money}.whole`] = whole(input[money] as Money | undefined);
  }
  return flat;
}

const text = (value: unknown): string =>
  value === undefined || value === null ? '' : Array.isArray(value) ? value.map(text).join(', ') : String(value);

/** Fills a JSON template: a string that is one blank becomes its value as it is (a number stays a number). */
function fillJson(template: unknown, values: Record<string, unknown>): unknown {
  if (typeof template === 'string') {
    const only = ONLY_BLANK.exec(template);
    if (only) return values[only[1]!] ?? null;
    return template.replace(BLANK, (_all, blank: string) => text(values[blank]));
  }
  if (Array.isArray(template)) return template.map((each) => fillJson(each, values));
  if (template && typeof template === 'object') {
    return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fillJson(value, values)]));
  }
  return template;
}

const isFlat = (value: unknown) =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value).every((each) => each === null || typeof each !== 'object');

function readJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

/** The value at a path, reading only the answer's own properties. */
export function valueAt(value: unknown, where: string): unknown {
  if (where === '') return value;
  let current = value;
  for (const part of where.match(/[^.[\]]+|\[\d+\]/g) ?? []) {
    if (current === null || typeof current !== 'object') return undefined;
    if (part.startsWith('[')) {
      if (!Array.isArray(current)) return undefined;
      current = current[Number(part.slice(1, -1))];
    } else {
      if (!Object.hasOwn(current, part)) return undefined;
      current = (current as Record<string, unknown>)[part];
    }
  }
  return current;
}

function need(value: unknown, where: string): unknown {
  const found = valueAt(value, where);
  if (found === undefined || found === null || found === '') throw new ReadProblem(`Nothing at ${where || 'the top'}`);
  return found;
}

function textAt(value: unknown, where: string): string {
  const found = need(value, where);
  if (typeof found !== 'string' && typeof found !== 'number') throw new ReadProblem(`${where} is not a text`);
  return String(found);
}

function amountAt(value: unknown, where: string, wholeUnits: boolean, currency: string): number {
  const found = Number(need(value, where));
  if (!Number.isFinite(found) || found < 0) throw new ReadProblem(`${where} is not an amount`);
  const amount = wholeUnits ? Math.round(found * 10 ** decimals(currency)) : found;
  if (!Number.isInteger(amount)) {
    throw new ReadProblem(`${where} has a fraction: tick "in whole units" if it is 15.00, not 1500`);
  }
  return amount;
}

function matched<T extends string>(value: unknown, where: string, words: { theirs: string; ours: T }[]): T {
  const theirs = textAt(value, where);
  const found = words.find((word) => word.theirs.toLowerCase() === theirs.toLowerCase());
  if (!found) throw new ReadProblem(`"${theirs}" at ${where} is not matched to one of our words`);
  return found.ours;
}

/** Reads what a step's answer means. */
function read(name: StepName, step: NonNullable<Steps[StepName]>, json: unknown, input: Record<string, unknown>) {
  switch (name) {
    case 'rates': {
      const answer = (step as NonNullable<Steps['rates']>).answer;
      const fallback = (input as unknown as Shipment).value.currency;
      const items = answer.list === '' ? [json] : need(json, answer.list);
      if (!Array.isArray(items)) throw new ReadProblem(`${answer.list} is not a list`);
      return items.slice(0, 50).map((item, index): CourierRate => {
        const currency = answer.currency ? textAt(item, answer.currency).toUpperCase() : fallback;
        const label = answer.name ? textAt(item, answer.name) : `Rate ${index + 1}`;
        const days = (where: string) => (where ? Math.round(Number(need(item, where))) : undefined);
        const min = days(answer.daysMin);
        const max = days(answer.daysMax) ?? min;
        return {
          service: answer.service ? textAt(item, answer.service) : `rate-${index + 1}`,
          name: { en: label, ar: label },
          price: { amount: amountAt(item, answer.price, answer.wholeUnits, currency), currency },
          ...(min !== undefined && max !== undefined && Number.isFinite(min) && Number.isFinite(max)
            ? { days: { min, max } }
            : {}),
        };
      });
    }
    case 'track': {
      const answer = (step as NonNullable<Steps['track']>).answer;
      const state = matched<ParcelState>(json, answer.state, answer.states);
      const list = answer.events ? need(json, answer.events) : [];
      if (!Array.isArray(list)) throw new ReadProblem(`${answer.events} is not a list`);
      const events = list.slice(0, 200).map((event) => {
        const when = new Date(textAt(event, answer.eventAt));
        if (Number.isNaN(when.getTime())) throw new ReadProblem(`${answer.eventAt} is not a time`);
        const place = answer.eventPlace ? valueAt(event, answer.eventPlace) : undefined;
        return {
          at: when,
          state: answer.eventState ? matched<ParcelState>(event, answer.eventState, answer.states) : state,
          ...(typeof place === 'string' && place ? { place } : {}),
        };
      });
      return { state, events };
    }
    case 'start': {
      const answer = (step as NonNullable<Steps['start']>).answer;
      const redirectUrl = textAt(json, answer.redirectUrl);
      if (!/^https:\/\/\S+$/.test(redirectUrl)) throw new ReadProblem(`${answer.redirectUrl} is not an https address`);
      return { id: textAt(json, answer.id), redirectUrl };
    }
    case 'status': {
      const answer = (step as NonNullable<Steps['status']>).answer;
      return matched<PaymentState>(json, answer.state, answer.states);
    }
    case 'refund': {
      const answer = (step as NonNullable<Steps['refund']>).answer;
      return { id: textAt(json, answer.id), state: matched(json, answer.state, answer.states) };
    }
    case 'send':
      return { id: textAt(json, (step as NonNullable<Steps['send']>).answer.id) };
  }
}
