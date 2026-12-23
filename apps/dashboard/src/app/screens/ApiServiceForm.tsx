import { api, Button, Field, Form, Select, Switch, useDashboard, type ApiError, type Text } from '@commerce/ui';
import { Play, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ApiFill, type Filled } from './ApiFill.js';
import type { ServiceKind as Kind, Service } from './Services.js';

/**
 * Connects a service that has an API, without code: where it is, how it signs in, and for each step of its kind the
 * request to send and where the answer's values are. Each step can be tried on made-up data before saving.
 * The format is packages/core/src/connectors/api-recipe.ts.
 */

type StepName = 'rates' | 'track' | 'start' | 'status' | 'refund' | 'send';
type Method = 'GET' | 'POST' | 'PUT';
type Word = { theirs: string; ours: string };
type Answer = Record<string, string | boolean | Word[]>;

interface StepDraft {
  on: boolean;
  method: Method;
  path: string;
  headers: { name: string; value: string }[];
  body: string;
  bodyType: 'json' | 'form';
  answer: Answer;
}

type Auth =
  | { type: 'none' }
  | { type: 'bearer' }
  | { type: 'header'; header: string }
  | { type: 'query'; name: string }
  | { type: 'basic'; user: string };

interface Draft {
  name: { en: string; ar: string };
  baseUrl: string;
  auth: Auth;
  apiKey: string;
  channel: 'email' | 'sms' | 'whatsapp';
  trackingLink: string;
  steps: Partial<Record<StepName, StepDraft>>;
  /** What each step's test uses, beside the made-up data. */
  samples: Partial<Record<StepName, Record<string, string>>>;
}

interface Trace {
  request: { method: string; url: string; headers: Record<string, string>; body?: string };
  answer?: { status: number; body: string };
  result?: unknown;
  problem?: string;
}

/** The steps of each kind; true when it is needed. */
const STEPS: Record<Kind, [StepName, boolean][]> = {
  payment: [
    ['start', true],
    ['status', true],
    ['refund', false],
  ],
  courier: [
    ['rates', true],
    ['track', false],
  ],
  messaging: [['send', true]],
};

const BLANKS: Record<StepName, string[]> = {
  rates: ['to.country', 'to.city', 'to.postalCode', 'weightKg', 'weightGrams', 'value.whole', 'value.currency'],
  track: ['trackingNumber'],
  start: ['reference', 'amount.whole', 'amount.amount', 'amount.currency', 'returnUrl', 'idempotencyKey'],
  status: ['id'],
  refund: ['id', 'amount.whole', 'amount.amount', 'amount.currency', 'idempotencyKey'],
  send: ['to', 'subject', 'text', 'channel', 'idempotencyKey'],
};

const PAYMENT_WORDS = ['pending', 'paid', 'failed', 'cancelled', 'refunded'];
const REFUND_WORDS = ['pending', 'refunded', 'failed'];
const PARCEL_WORDS = ['created', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'returned'];

/** Where each value is read from, per step. */
interface AnswerField {
  key: string;
  label: Text;
  hint?: Text;
  required?: boolean;
  kind?: 'path' | 'whole' | 'words';
  words?: string[];
}

const text = {
  save: { en: 'Save', ar: 'حفظ' },
  addAndOn: { en: 'Add and switch on', ar: 'إضافة وتشغيل' },
  nameEn: { en: 'Name (English)', ar: 'الاسم (بالإنجليزية)' },
  nameAr: { en: 'Name (Arabic)', ar: 'الاسم (بالعربية)' },
  nameHint: { en: 'What staff and customers see.', ar: 'ما يراه الفريق والعملاء.' },
  baseUrl: { en: 'API address', ar: 'عنوان الواجهة' },
  baseUrlHint: {
    en: 'The start of every request, such as https://api.example.com',
    ar: 'بداية كل طلب، مثل \u2066https://api.example.com\u2069',
  },
  auth: { en: 'How it signs in', ar: 'طريقة الدخول' },
  none: { en: 'No sign-in', ar: 'بلا دخول' },
  header: { en: 'Key in a header', ar: 'مفتاح في ترويسة' },
  bearer: { en: 'Bearer token', ar: 'رمز Bearer' },
  query: { en: 'Key in the address', ar: 'مفتاح في العنوان' },
  basic: { en: 'User name and password', ar: 'اسم المستخدم وكلمة المرور' },
  headerName: { en: 'Header name', ar: 'اسم الترويسة' },
  queryName: { en: 'Name in the address', ar: 'الاسم في العنوان' },
  user: { en: 'User name', ar: 'اسم المستخدم' },
  key: { en: 'Key', ar: 'المفتاح' },
  token: { en: 'Token', ar: 'الرمز' },
  password: { en: 'Password', ar: 'كلمة المرور' },
  keyHint: { en: 'Stored encrypted, never shown again.', ar: 'يُحفظ مشفّراً ولا يُعرض مرة أخرى.' },
  keySaved: {
    en: 'Saved. Type a new one only to change it.',
    ar: 'محفوظ. اكتب قيمة جديدة فقط لتغييره.',
  },
  channel: { en: 'It sends', ar: 'ترسل' },
  email: { en: 'Email', ar: 'البريد الإلكتروني' },
  sms: { en: 'SMS', ar: 'رسائل نصية' },
  whatsapp: { en: 'WhatsApp', ar: 'واتساب' },
  trackingLink: { en: 'Tracking link', ar: 'رابط التتبع' },
  trackingHint: {
    en: 'Optional: the courier’s page for a parcel, with {number} where the tracking number goes.',
    ar: 'اختياري: صفحة الشحنة لدى شركة الشحن، مع {number} مكان رقم التتبع.',
  },
  steps: { en: 'Steps', ar: 'الخطوات' },
  stepsNote: {
    en: 'For each step: the request to send, with blanks such as {{to.country}} where our values go, then where the values we need are in the answer.',
    ar: 'لكل خطوة: الطلب المرسل، مع فراغات مثل {{to.country}} مكان قيمنا، ثم مكان القيم التي نحتاجها في الرد.',
  },
  rates: { en: 'Prices', ar: 'الأسعار' },
  ratesNote: { en: 'What delivery costs for a parcel.', ar: 'تكلفة توصيل طرد.' },
  track: { en: 'Tracking', ar: 'التتبع' },
  trackNote: { en: 'Where a parcel is.', ar: 'مكان الطرد.' },
  start: { en: 'Start a payment', ar: 'بدء الدفع' },
  startNote: { en: 'Gets the page where the customer pays.', ar: 'يجلب الصفحة التي يدفع فيها العميل.' },
  status: { en: 'Payment status', ar: 'حالة الدفع' },
  statusNote: { en: 'Asks where a payment stands.', ar: 'يسأل عن حالة الدفع.' },
  refund: { en: 'Refund', ar: 'الاسترداد' },
  refundNote: { en: 'Gives money back.', ar: 'يعيد المال.' },
  send: { en: 'Send', ar: 'الإرسال' },
  sendNote: { en: 'Sends one message.', ar: 'يرسل رسالة واحدة.' },
  use: { en: 'Use this step', ar: 'استخدام هذه الخطوة' },
  method: { en: 'Method', ar: 'الطريقة' },
  path: { en: 'Path', ar: 'المسار' },
  blanks: { en: 'Blanks:', ar: 'الفراغات:' },
  headers: { en: 'Headers', ar: 'الترويسات' },
  addHeader: { en: 'Add a header', ar: 'إضافة ترويسة' },
  headerValue: { en: 'Value', ar: 'القيمة' },
  removeHeader: { en: 'Remove header', ar: 'حذف الترويسة' },
  body: { en: 'Body', ar: 'المحتوى' },
  bodyHint: {
    en: 'JSON, with each blank in quotes: "{{weightKg}}" becomes 1.5.',
    ar: 'بصيغة JSON، وكل فراغ بين علامتي تنصيص: "{{weightKg}}" تصبح 1.5.',
  },
  sendAs: { en: 'Send it as', ar: 'إرساله بصيغة' },
  json: { en: 'JSON', ar: 'JSON' },
  form: { en: 'A form', ar: 'نموذج' },
  answer: { en: 'In the answer', ar: 'في الرد' },
  day: { en: 'day', ar: 'يوم' },
  days: { en: 'days', ar: 'أيام' },
  listComma: { en: ', ', ar: '، ' },
  theirs: { en: 'Their word', ar: 'كلمتهم' },
  ours: { en: 'Means', ar: 'تعني' },
  addWord: { en: 'Add a word', ar: 'إضافة كلمة' },
  removeWord: { en: 'Remove word', ar: 'حذف الكلمة' },
  test: { en: 'Test', ar: 'تجربة' },
  testNote: {
    en: 'Sends this step on made-up data in your store’s currency.',
    ar: 'يرسل هذه الخطوة ببيانات مُختلقة بعملة متجرك.',
  },
  realCall: {
    en: 'This is a real call: use the service’s test mode.',
    ar: 'هذا طلب حقيقي: استخدم وضع التجربة لدى الخدمة.',
  },
  works: { en: 'It works. What was read:', ar: 'تعمل. ما تمت قراءته:' },
  sent: { en: 'What was sent and received', ar: 'ما أُرسل وما وصل' },
  country: { en: 'To country', ar: 'إلى الدولة' },
  city: { en: 'City', ar: 'المدينة' },
  weight: { en: 'Weight (kg)', ar: 'الوزن (كغ)' },
  trackingNumber: { en: 'Tracking number', ar: 'رقم التتبع' },
  paymentId: { en: 'Payment id', ar: 'رقم الدفعة' },
  amount: { en: 'Amount', ar: 'المبلغ' },
  to: { en: 'To', ar: 'إلى' },
  // Answer fields.
  list: { en: 'The list of prices', ar: 'قائمة الأسعار' },
  listHint: { en: 'Empty when the answer is one price.', ar: 'فارغ إذا كان الرد سعراً واحداً.' },
  price: { en: 'The price', ar: 'السعر' },
  wholeUnits: { en: 'Amounts are in whole units, such as 15.00', ar: 'المبالغ بالوحدات الكاملة، مثل 15.00' },
  currency: { en: 'The currency', ar: 'العملة' },
  currencyHint: { en: 'Empty: the store’s currency.', ar: 'فارغ: عملة المتجر.' },
  serviceCode: { en: 'The service code', ar: 'رمز الخدمة' },
  rateName: { en: 'The name', ar: 'الاسم' },
  daysMin: { en: 'Fewest days', ar: 'أقل عدد من الأيام' },
  daysMax: { en: 'Most days', ar: 'أكثر عدد من الأيام' },
  state: { en: 'The state', ar: 'الحالة' },
  words: { en: 'Their words', ar: 'كلماتهم' },
  events: { en: 'The list of events', ar: 'قائمة الأحداث' },
  eventAt: { en: 'Each event’s time', ar: 'وقت كل حدث' },
  eventState: { en: 'Each event’s state', ar: 'حالة كل حدث' },
  eventPlace: { en: 'Each event’s place', ar: 'مكان كل حدث' },
  id: { en: 'Their id', ar: 'رقمهم' },
  redirectUrl: { en: 'The payment page', ar: 'صفحة الدفع' },
  // Our words.
  pending: { en: 'Waiting', ar: 'قيد الانتظار' },
  paid: { en: 'Paid', ar: 'مدفوع' },
  failed: { en: 'Failed', ar: 'فشل' },
  cancelled: { en: 'Cancelled', ar: 'ملغى' },
  refunded: { en: 'Refunded', ar: 'مسترد' },
  created: { en: 'Created', ar: 'أُنشئت' },
  picked_up: { en: 'Picked up', ar: 'استُلمت' },
  in_transit: { en: 'On the way', ar: 'في الطريق' },
  out_for_delivery: { en: 'Out for delivery', ar: 'خرجت للتوصيل' },
  delivered: { en: 'Delivered', ar: 'وُصّلت' },
  returned: { en: 'Returned', ar: 'أُعيدت' },
} satisfies Record<string, Text>;

const ANSWERS: Record<StepName, AnswerField[]> = {
  rates: [
    { key: 'list', label: text.list, hint: text.listHint },
    { key: 'price', label: text.price, required: true },
    { key: 'wholeUnits', label: text.wholeUnits, kind: 'whole' },
    { key: 'currency', label: text.currency, hint: text.currencyHint },
    { key: 'service', label: text.serviceCode },
    { key: 'name', label: text.rateName },
    { key: 'daysMin', label: text.daysMin },
    { key: 'daysMax', label: text.daysMax },
  ],
  track: [
    { key: 'state', label: text.state, required: true },
    { key: 'states', label: text.words, kind: 'words', words: PARCEL_WORDS },
    { key: 'events', label: text.events },
    { key: 'eventAt', label: text.eventAt },
    { key: 'eventState', label: text.eventState },
    { key: 'eventPlace', label: text.eventPlace },
  ],
  start: [
    { key: 'id', label: text.id, required: true },
    { key: 'redirectUrl', label: text.redirectUrl, required: true },
  ],
  status: [
    { key: 'state', label: text.state, required: true },
    { key: 'states', label: text.words, kind: 'words', words: PAYMENT_WORDS },
  ],
  refund: [
    { key: 'id', label: text.id, required: true },
    { key: 'state', label: text.state, required: true },
    { key: 'states', label: text.words, kind: 'words', words: REFUND_WORDS },
  ],
  send: [{ key: 'id', label: text.id, required: true }],
};

/** What a step's test can change, beside the made-up data. */
const SAMPLES: Record<StepName, { key: string; label: Text; number?: boolean }[]> = {
  rates: [
    { key: 'country', label: text.country },
    { key: 'city', label: text.city },
    { key: 'weightKg', label: text.weight, number: true },
  ],
  track: [{ key: 'trackingNumber', label: text.trackingNumber }],
  start: [{ key: 'whole', label: text.amount, number: true }],
  status: [{ key: 'id', label: text.paymentId }],
  refund: [
    { key: 'id', label: text.paymentId },
    { key: 'whole', label: text.amount, number: true },
  ],
  send: [{ key: 'to', label: text.to }],
};
const REAL_CALL: StepName[] = ['start', 'refund', 'send'];

function emptyStep(name: StepName): StepDraft {
  const answer: Answer = {};
  for (const field of ANSWERS[name]) {
    answer[field.key] =
      field.kind === 'whole' ? false : field.kind === 'words' ? [{ theirs: '', ours: field.words![1]! }] : '';
  }
  const method: Method = name === 'start' || name === 'refund' || name === 'send' ? 'POST' : 'GET';
  return { on: true, method, path: '/', headers: [], body: '', bodyType: 'json', answer };
}

/** A draft from a saved service, or a new one; or from a recipe the AI drafted (`from`). */
function draftOf(kind: Kind, service?: Service, from: Record<string, unknown> | null = service?.recipe ?? null): Draft {
  const recipe = from as
    | (Omit<Draft, 'name' | 'apiKey' | 'samples' | 'steps' | 'channel'> & {
        channel?: Draft['channel'];
        steps: Partial<Record<StepName, Omit<StepDraft, 'on'>>>;
      })
    | null
    | undefined;
  const steps: Draft['steps'] = {};
  for (const [name, needed] of STEPS[kind]) {
    const saved = recipe?.steps[name];
    steps[name] = saved
      ? { ...emptyStep(name), ...saved, answer: { ...emptyStep(name).answer, ...saved.answer }, on: true }
      : { ...emptyStep(name), on: needed };
  }
  return {
    name: service ? { ...service.name } : { en: '', ar: '' },
    baseUrl: recipe?.baseUrl ?? '',
    auth: recipe?.auth ?? { type: 'header', header: 'X-Api-Key' },
    apiKey: '',
    channel: recipe?.channel ?? 'email',
    trackingLink: recipe?.trackingLink ?? '',
    steps,
    samples: {},
  };
}

/** The recipe as the API takes it: only the steps in use, or only `only`. */
function recipeOf(kind: Kind, draft: Draft, only?: StepName) {
  const steps = Object.fromEntries(
    (Object.entries(draft.steps) as [StepName, StepDraft][])
      .filter(([name, step]) => (only ? name === only : step.on))
      .map(([name, { on: _, ...step }]) => [name, step]),
  );
  return {
    kind,
    baseUrl: draft.baseUrl,
    auth: draft.auth,
    ...(kind === 'messaging' ? { channel: draft.channel } : {}),
    ...(kind === 'courier' ? { trackingLink: draft.trackingLink } : {}),
    steps,
  };
}

export function ApiServiceForm({
  kind,
  service,
  picker,
  onCancel,
  onSaved,
}: {
  kind: Kind;
  /** The saved service being changed. Left out to add one. */
  service?: Service;
  /** Above everything: what to add, when adding. */
  picker?: ReactNode;
  onCancel: () => void;
  onSaved: (service: Service) => Promise<void> | void;
}) {
  const { say, at } = useDashboard();
  const [draft, setDraft] = useState<Draft>(() => draftOf(kind, service));
  const [traces, setTraces] = useState<Partial<Record<StepName, Trace>>>({});
  const [testing, setTesting] = useState<StepName>();
  const [testErrors, setTestErrors] = useState<Record<string, string>>({});
  /** What the AI said about each step, after it filled them in. */
  const [aiNotes, setAiNotes] = useState<Partial<Record<StepName, string>>>({});
  const keySaved = service?.settings.secrets['apiKey'] === true;
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const setStep = (name: StepName, change: Partial<StepDraft>) =>
    setDraft((current) => ({
      ...current,
      steps: { ...current.steps, [name]: { ...current.steps[name]!, ...change } },
    }));

  /** A step's test values as the API takes them. */
  const sampleOf = (name: StepName) =>
    Object.fromEntries(
      SAMPLES[name].flatMap(({ key, number }) => {
        const value = draft.samples[name]?.[key]?.trim();
        return value ? [[key, number ? Number(value) : key === 'country' ? value.toUpperCase() : value]] : [];
      }),
    );

  const filled = (from: Filled) => {
    setDraft((current) => ({
      ...draftOf(kind, service, from.recipe),
      name: current.name,
      apiKey: current.apiKey,
      samples: current.samples,
    }));
    setTraces(from.tried);
    setAiNotes(from.notes.steps);
    setTestErrors({});
  };

  const test = async (name: StepName) => {
    setTesting(name);
    setTestErrors({});
    const sample = sampleOf(name);
    try {
      const trace = await api<Trace>('POST', at('/connectors/test-step'), {
        ...(service ? { id: service.id } : {}),
        recipe: recipeOf(kind, draft, name),
        settings: draft.apiKey ? { apiKey: draft.apiKey } : {},
        step: name,
        sample,
      });
      setTraces((current) => ({ ...current, [name]: trace }));
    } catch (error) {
      const problem = error as ApiError;
      setTestErrors(problem.fields ?? {});
      setTraces((current) => ({
        ...current,
        [name]: { request: { method: '', url: '', headers: {} }, problem: problem.message },
      }));
    } finally {
      setTesting(undefined);
    }
  };

  const save = async () => {
    const recipe = recipeOf(kind, draft);
    if (!service) {
      const made = await api<Service>('POST', at('/connectors/api'), {
        name: draft.name,
        recipe,
        settings: draft.apiKey ? { apiKey: draft.apiKey } : {},
      });
      await onSaved(made);
      return;
    }
    await api('PUT', at(`/connectors/${service.id}/steps`), { recipe });
    if (draft.apiKey) await api('PUT', at(`/connectors/${service.id}/settings`), { apiKey: draft.apiKey });
    if (draft.name.en !== service.name.en || draft.name.ar !== service.name.ar) {
      await api('PUT', at(`/connectors/${service.id}`), { name: draft.name });
    }
    await onSaved(await api<Service>('PUT', at(`/connectors/${service.id}`), { enabled: service.enabled }));
  };

  const keyLabel = draft.auth.type === 'basic' ? text.password : draft.auth.type === 'bearer' ? text.token : text.key;

  return (
    <Form saveLabel={say(service ? text.save : text.addAndOn)} onCancel={onCancel} save={save}>
      {(formErrors) => {
        const errors = { ...testErrors, ...formErrors };
        return (
          <>
            {picker}
            <ApiFill
              kind={kind}
              {...(service ? { serviceId: service.id } : {})}
              // Where the person has started, the AI starts from there; an untouched form gives it nothing.
              {...(draft.baseUrl.trim() ? { current: recipeOf(kind, draft) } : {})}
              settings={draft.apiKey ? { apiKey: draft.apiKey } : {}}
              samples={Object.fromEntries(STEPS[kind].map(([name]) => [name, sampleOf(name)]))}
              stepName={(name) => say(text[name])}
              onFilled={filled}
            />
            <Field label={say(text.nameEn)} hint={say(text.nameHint)} error={errors['name.en'] ?? errors['name']}>
              {(props) => (
                <input
                  {...props}
                  dir="ltr"
                  maxLength={60}
                  value={draft.name.en}
                  onChange={(event) => set({ name: { ...draft.name, en: event.target.value } })}
                />
              )}
            </Field>
            <Field label={say(text.nameAr)} error={errors['name.ar']}>
              {(props) => (
                <input
                  {...props}
                  dir="rtl"
                  lang="ar"
                  maxLength={60}
                  value={draft.name.ar}
                  onChange={(event) => set({ name: { ...draft.name, ar: event.target.value } })}
                />
              )}
            </Field>
            <Field label={say(text.baseUrl)} hint={say(text.baseUrlHint)} error={errors['recipe.baseUrl']}>
              {(props) => (
                <input
                  {...props}
                  type="url"
                  inputMode="url"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://"
                  maxLength={300}
                  value={draft.baseUrl}
                  onChange={(event) => set({ baseUrl: event.target.value })}
                />
              )}
            </Field>
            <div className="form-row">
              <Field label={say(text.auth)}>
                {(props) => (
                  <Select
                    {...props}
                    value={draft.auth.type}
                    onChange={(event) => set({ auth: authOf(event.target.value as Auth['type'], draft.auth) })}
                  >
                    {(['header', 'bearer', 'query', 'basic', 'none'] as const).map((type) => (
                      <option key={type} value={type}>
                        {say(text[type])}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {draft.auth.type === 'header' ? (
                <Field label={say(text.headerName)} error={errors['recipe.auth.header']}>
                  {(props) => (
                    <input
                      {...props}
                      dir="ltr"
                      spellCheck={false}
                      value={draft.auth.type === 'header' ? draft.auth.header : ''}
                      onChange={(event) => set({ auth: { type: 'header', header: event.target.value } })}
                    />
                  )}
                </Field>
              ) : null}
              {draft.auth.type === 'query' ? (
                <Field label={say(text.queryName)} error={errors['recipe.auth.name']}>
                  {(props) => (
                    <input
                      {...props}
                      dir="ltr"
                      spellCheck={false}
                      value={draft.auth.type === 'query' ? draft.auth.name : ''}
                      onChange={(event) => set({ auth: { type: 'query', name: event.target.value } })}
                    />
                  )}
                </Field>
              ) : null}
              {draft.auth.type === 'basic' ? (
                <Field label={say(text.user)} error={errors['recipe.auth.user']}>
                  {(props) => (
                    <input
                      {...props}
                      dir="ltr"
                      autoComplete="off"
                      value={draft.auth.type === 'basic' ? draft.auth.user : ''}
                      onChange={(event) => set({ auth: { type: 'basic', user: event.target.value } })}
                    />
                  )}
                </Field>
              ) : null}
            </div>
            {draft.auth.type !== 'none' ? (
              <Field
                label={say(keyLabel)}
                hint={say(keySaved ? text.keySaved : text.keyHint)}
                error={errors['apiKey'] ?? errors['settings.apiKey']}
              >
                {(props) => (
                  <input
                    {...props}
                    type="password"
                    dir="ltr"
                    autoComplete="new-password"
                    placeholder={keySaved ? '••••••••' : ''}
                    value={draft.apiKey}
                    onChange={(event) => set({ apiKey: event.target.value })}
                  />
                )}
              </Field>
            ) : null}
            {kind === 'messaging' ? (
              <Field label={say(text.channel)} error={errors['recipe.channel']}>
                {(props) => (
                  <Select
                    {...props}
                    value={draft.channel}
                    onChange={(event) => set({ channel: event.target.value as Draft['channel'] })}
                  >
                    {(['email', 'sms', 'whatsapp'] as const).map((channel) => (
                      <option key={channel} value={channel}>
                        {say(text[channel])}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
            {kind === 'courier' ? (
              <Field label={say(text.trackingLink)} hint={say(text.trackingHint)} error={errors['recipe.trackingLink']}>
                {(props) => (
                  <input
                    {...props}
                    type="url"
                    dir="ltr"
                    spellCheck={false}
                    placeholder="https://"
                    value={draft.trackingLink}
                    onChange={(event) => set({ trackingLink: event.target.value })}
                  />
                )}
              </Field>
            ) : null}
            <div className="api-steps">
              <p className="legend">{say(text.steps)}</p>
              <p className="soft">{say(text.stepsNote)}</p>
              {STEPS[kind].map(([name, needed]) => (
                <StepEditor
                  key={name}
                  name={name}
                  needed={needed}
                  step={draft.steps[name]!}
                  sample={draft.samples[name] ?? {}}
                  trace={traces[name]}
                  aiNote={aiNotes[name]}
                  testing={testing === name}
                  errors={errors}
                  onChange={(change) => setStep(name, change)}
                  onSample={(sample) => set({ samples: { ...draft.samples, [name]: sample } })}
                  onTest={() => void test(name)}
                />
              ))}
            </div>
          </>
        );
      }}
    </Form>
  );
}

function authOf(type: Auth['type'], current: Auth): Auth {
  if (type === current.type) return current;
  if (type === 'header') return { type, header: 'X-Api-Key' };
  if (type === 'query') return { type, name: 'api_key' };
  if (type === 'basic') return { type, user: '' };
  return { type };
}

function StepEditor({
  name,
  needed,
  step,
  sample,
  trace,
  aiNote,
  testing,
  errors,
  onChange,
  onSample,
  onTest,
}: {
  name: StepName;
  needed: boolean;
  step: StepDraft;
  sample: Record<string, string>;
  trace: Trace | undefined;
  /** What the AI said about this step when it filled it in. */
  aiNote: string | undefined;
  testing: boolean;
  errors: Record<string, string>;
  onChange: (change: Partial<StepDraft>) => void;
  onSample: (sample: Record<string, string>) => void;
  onTest: () => void;
}) {
  const { say } = useDashboard();
  const where = `recipe.steps.${name}`;
  const error = (key: string) => errors[`${where}.${key}`];
  const note = text[`${name}Note` as keyof typeof text];
  const setAnswer = (key: string, value: string | boolean | Word[]) =>
    onChange({ answer: { ...step.answer, [key]: value } });

  return (
    <section className="api-step" aria-label={say(text[name])}>
      <header className="api-step-head">
        <div>
          <strong>{say(text[name])}</strong>
          <p className="soft">{say(note)}</p>
          {aiNote ? (
            <p className="api-step-ai">
              <Sparkles aria-hidden size={14} />
              <span dir="auto">{aiNote}</span>
            </p>
          ) : null}
          {errors[where] ? <p className="list-error">{errors[where]}</p> : null}
        </div>
        {needed ? null : <Switch label={say(text.use)} on={step.on} onChange={(on) => onChange({ on })} />}
      </header>
      {step.on ? (
        <>
          <div className="api-request">
            <Field label={say(text.method)}>
              {(props) => (
                <Select
                  {...props}
                  value={step.method}
                  onChange={(event) => onChange({ method: event.target.value as Method })}
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                </Select>
              )}
            </Field>
            <Field label={say(text.path)} error={error('path')}>
              {(props) => (
                <input
                  {...props}
                  className="code-input"
                  dir="ltr"
                  spellCheck={false}
                  maxLength={500}
                  value={step.path}
                  onChange={(event) => onChange({ path: event.target.value })}
                />
              )}
            </Field>
          </div>
          <p className="api-blanks soft">
            {say(text.blanks)}{' '}
            {BLANKS[name].map((blank) => (
              <code key={blank} dir="ltr">{`{{${blank}}}`}</code>
            ))}
          </p>
          <div className="list-field">
            <p className="legend">{say(text.headers)}</p>
            {step.headers.map((header, index) => (
              <div key={index} className="api-pair">
                <Field label={say(text.headerName)} error={error(`headers.${index}.name`)}>
                  {(props) => (
                    <input
                      {...props}
                      className="code-input"
                      dir="ltr"
                      spellCheck={false}
                      value={header.name}
                      onChange={(event) =>
                        onChange({
                          headers: step.headers.map((each, at) =>
                            at === index ? { ...each, name: event.target.value } : each,
                          ),
                        })
                      }
                    />
                  )}
                </Field>
                <Field label={say(text.headerValue)} error={error(`headers.${index}.value`)}>
                  {(props) => (
                    <input
                      {...props}
                      className="code-input"
                      dir="ltr"
                      spellCheck={false}
                      value={header.value}
                      onChange={(event) =>
                        onChange({
                          headers: step.headers.map((each, at) =>
                            at === index ? { ...each, value: event.target.value } : each,
                          ),
                        })
                      }
                    />
                  )}
                </Field>
                <Button
                  look="quiet"
                  className="api-pair-remove"
                  aria-label={`${say(text.removeHeader)} ${index + 1}`}
                  title={say(text.removeHeader)}
                  onClick={() => onChange({ headers: step.headers.filter((_, at) => at !== index) })}
                >
                  <Trash2 aria-hidden size={16} />
                </Button>
              </div>
            ))}
            <div>
              <Button
                disabled={step.headers.length >= 10}
                onClick={() => onChange({ headers: [...step.headers, { name: '', value: '' }] })}
              >
                <Plus aria-hidden size={16} />
                {say(text.addHeader)}
              </Button>
            </div>
          </div>
          {step.method !== 'GET' ? (
            <>
              <Field label={say(text.body)} hint={say(text.bodyHint)} error={error('body')}>
                {(props) => (
                  <textarea
                    {...props}
                    className="code-input"
                    dir="ltr"
                    spellCheck={false}
                    rows={5}
                    value={step.body}
                    onChange={(event) => onChange({ body: event.target.value })}
                  />
                )}
              </Field>
              <Field label={say(text.sendAs)}>
                {(props) => (
                  <Select
                    {...props}
                    value={step.bodyType}
                    onChange={(event) => onChange({ bodyType: event.target.value as StepDraft['bodyType'] })}
                  >
                    <option value="json">{say(text.json)}</option>
                    <option value="form">{say(text.form)}</option>
                  </Select>
                )}
              </Field>
            </>
          ) : null}
          <p className="legend">{say(text.answer)}</p>
          <div className="api-answer">
            {ANSWERS[name].map((field) =>
              field.kind === 'whole' ? (
                <label key={field.key} className="api-check">
                  <input
                    type="checkbox"
                    checked={step.answer[field.key] === true}
                    onChange={(event) => setAnswer(field.key, event.target.checked)}
                  />
                  {say(field.label)}
                </label>
              ) : field.kind === 'words' ? (
                <WordsField
                  key={field.key}
                  label={say(field.label)}
                  words={step.answer[field.key] as Word[]}
                  ours={field.words!}
                  error={(index, key) => error(`answer.${field.key}.${index}.${key}`)}
                  listError={error(`answer.${field.key}`)}
                  onChange={(words) => setAnswer(field.key, words)}
                />
              ) : (
                <Field
                  key={field.key}
                  label={say(field.label)}
                  {...(field.hint ? { hint: say(field.hint) } : {})}
                  error={error(`answer.${field.key}`)}
                >
                  {(props) => (
                    <input
                      {...props}
                      className="code-input"
                      dir="ltr"
                      spellCheck={false}
                      required={field.required}
                      value={step.answer[field.key] as string}
                      onChange={(event) => setAnswer(field.key, event.target.value)}
                    />
                  )}
                </Field>
              ),
            )}
          </div>
          <div className="api-test">
            <p className="soft">
              {say(text.testNote)} {REAL_CALL.includes(name) ? <strong>{say(text.realCall)}</strong> : null}
            </p>
            <div className="api-samples">
              {SAMPLES[name].map(({ key, label, number }) => (
                <Field key={key} label={say(label)}>
                  {(props) => (
                    <input
                      {...props}
                      dir="ltr"
                      inputMode={number ? 'decimal' : 'text'}
                      maxLength={key === 'country' ? 2 : 200}
                      value={sample[key] ?? ''}
                      onChange={(event) => onSample({ ...sample, [key]: event.target.value })}
                    />
                  )}
                </Field>
              ))}
              <Button busy={testing} onClick={onTest}>
                <Play aria-hidden size={16} />
                {say(text.test)}
              </Button>
            </div>
            {trace ? <TraceView trace={trace} /> : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

function WordsField({
  label,
  words,
  ours,
  error,
  listError,
  onChange,
}: {
  label: string;
  words: Word[];
  ours: string[];
  error: (index: number, key: string) => string | undefined;
  listError: string | undefined;
  onChange: (words: Word[]) => void;
}) {
  const { say } = useDashboard();
  return (
    <div className="list-field">
      <p className="legend">{label}</p>
      {words.map((word, index) => (
        <div key={index} className="api-pair">
          <Field label={say(text.theirs)} error={error(index, 'theirs')}>
            {(props) => (
              <input
                {...props}
                className="code-input"
                dir="ltr"
                spellCheck={false}
                value={word.theirs}
                onChange={(event) =>
                  onChange(words.map((each, at) => (at === index ? { ...each, theirs: event.target.value } : each)))
                }
              />
            )}
          </Field>
          <Field label={say(text.ours)}>
            {(props) => (
              <Select
                {...props}
                value={word.ours}
                onChange={(event) =>
                  onChange(words.map((each, at) => (at === index ? { ...each, ours: event.target.value } : each)))
                }
              >
                {ours.map((each) => (
                  <option key={each} value={each}>
                    {say(text[each as keyof typeof text])}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Button
            look="quiet"
            className="api-pair-remove"
            aria-label={`${say(text.removeWord)} ${index + 1}`}
            title={say(text.removeWord)}
            disabled={words.length === 1}
            onClick={() => onChange(words.filter((_, at) => at !== index))}
          >
            <Trash2 aria-hidden size={16} />
          </Button>
        </div>
      ))}
      {listError ? <p className="list-error">{listError}</p> : null}
      <div>
        <Button disabled={words.length >= 30} onClick={() => onChange([...words, { theirs: '', ours: ours[0]! }])}>
          <Plus aria-hidden size={16} />
          {say(text.addWord)}
        </Button>
      </div>
    </div>
  );
}

/** Prices read from an answer, as staff read them: "Economy: AED 15.00, 2–3 days". */
function PriceLines({ result }: { result: unknown[] }) {
  const { say, money } = useDashboard();
  return (
    <ul className="api-trace-read">
      {result.map((each, index) => {
        const rate = each as {
          name: Text;
          price: { amount: number; currency: string };
          days?: { min: number; max: number };
        };
        const days = rate.days
          ? `${rate.days.min === rate.days.max ? rate.days.min : `${rate.days.min}–${rate.days.max}`} ${say(
              rate.days.max === 1 ? text.day : text.days,
            )}`
          : null;
        return (
          <li key={index}>
            <bdi>{say(rate.name)}</bdi>: <bdi>{money(rate.price.amount, rate.price.currency)}</bdi>
            {days ? (
              <>
                {say(text.listComma)}
                <bdi>{days}</bdi>
              </>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function TraceView({ trace }: { trace: Trace }) {
  const { say } = useDashboard();
  const pretty = (body: string) => {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      return body;
    }
  };
  return (
    <div className="api-trace" role="status">
      {trace.problem ? (
        <p className="api-trace-problem">{trace.problem}</p>
      ) : (
        <>
          <p className="api-trace-works">{say(text.works)}</p>
          {Array.isArray(trace.result) && trace.result.length > 0 ? (
            <PriceLines result={trace.result} />
          ) : (
            <pre dir="ltr">{JSON.stringify(trace.result, null, 2)}</pre>
          )}
        </>
      )}
      {trace.request.url ? (
        <details>
          <summary>{say(text.sent)}</summary>
          <pre dir="ltr">
            {[
              `${trace.request.method} ${trace.request.url}`,
              ...Object.entries(trace.request.headers).map(([key, value]) => `${key}: ${value}`),
              ...(trace.request.body ? ['', trace.request.body] : []),
            ].join('\n')}
          </pre>
          {trace.answer ? (
            <pre dir="ltr">{[`${trace.answer.status}`, '', pretty(trace.answer.body)].join('\n')}</pre>
          ) : null}
        </details>
      ) : null}
    </div>
  );
}
