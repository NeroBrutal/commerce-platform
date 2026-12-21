import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { invalid, type PaymentConnector, type PaymentState } from '@commerce/core';

const OUTCOMES = ['paid', 'failed'] as const;
type Outcome = (typeof OUTCOMES)[number];

/** The outcome travels inside the payment's id, so nothing is kept between calls. */
const outcomeOf = (id: string): Outcome | undefined => OUTCOMES.find((outcome) => id.startsWith(`test_${outcome}_`));

/** What a test webhook carries, signed with the store's test key in `x-test-signature`. */
export const signTestWebhook = (body: string, key: string) => createHmac('sha256', key).update(body).digest('hex');

/** A card payment that pays, or fails, at once. It shows the steps a real gateway takes, and a key it checks. */
export const testCard: PaymentConnector = {
  id: 'test-card',
  kind: 'payment',
  test: true,
  name: { en: 'Test card payments', ar: 'دفع تجريبي بالبطاقة' },
  summary: {
    en: 'Customers “pay” and come straight back. Nothing is charged.',
    ar: 'يدفع العميل “شكلياً” ويعود فوراً. لا يُخصم أي مبلغ.',
  },
  settings: [
    {
      key: 'key',
      kind: 'secret',
      required: true,
      label: { en: 'Test key', ar: 'المفتاح التجريبي' },
      hint: { en: 'Any text that starts with test_.', ar: 'أي نص يبدأ بـ test_.' },
    },
    {
      key: 'outcome',
      kind: 'choice',
      default: 'paid',
      label: { en: 'Every payment', ar: 'كل عملية دفع' },
      options: [
        { value: 'paid', label: { en: 'Is paid', ar: 'تنجح' } },
        { value: 'failed', label: { en: 'Fails', ar: 'تفشل' } },
      ],
    },
  ],

  check(settings) {
    if (!String(settings['key']).startsWith('test_')) throw invalid({ key: 'A test key starts with test_' });
    return Promise.resolve();
  },

  start(settings, payment) {
    const id = `test_${String(settings['outcome'])}_${randomUUID()}`;
    const back = new URL(payment.returnUrl);
    back.searchParams.set('payment', id);
    return Promise.resolve({ id, redirectUrl: back.toString() });
  },

  status(_settings, id) {
    const outcome = outcomeOf(id);
    if (!outcome) throw invalid({ id: 'This is not a test payment' });
    return Promise.resolve(outcome);
  },

  refund() {
    return Promise.resolve({ id: `test_refund_${randomUUID()}`, state: 'refunded' as const });
  },

  webhook(settings, { headers, body }) {
    const signature = Buffer.from(headers['x-test-signature'] ?? '', 'hex');
    const expected = Buffer.from(signTestWebhook(body, String(settings['key'])), 'hex');
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return Promise.resolve(null);
    const { id, state } = JSON.parse(body) as { id: string; state: PaymentState };
    return Promise.resolve({ id, state });
  },
};
