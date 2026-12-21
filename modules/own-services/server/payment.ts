import { randomUUID } from 'node:crypto';
import type { PaymentConnector, SettingRow } from '@commerce/core';

/**
 * A way to pay outside the platform: cash on delivery, a bank transfer, paying at pickup. The customer is told what to
 * do; the payment stays pending until the store sees the money and marks the order paid.
 */
export const ownPayment: PaymentConnector = {
  id: 'pay-offline',
  kind: 'payment',
  name: { en: 'Your own way to pay', ar: 'طريقة الدفع الخاصة بك' },
  summary: {
    en: 'Cash on delivery, bank transfer, pay at pickup: any way paid outside the platform, in your own words.',
    ar: 'الدفع عند الاستلام أو التحويل البنكي أو الدفع عند الاستلام من المتجر: أي طريقة دفع خارج المنصة، بكلماتك.',
  },
  settings: [
    {
      key: 'instructionsEn',
      kind: 'text',
      multiline: true,
      max: 1000,
      label: { en: 'What the customer is told (English)', ar: 'ما يُقال للعميل (بالإنجليزية)' },
      hint: {
        en: 'Such as: Pay the driver in cash when your order arrives.',
        ar: 'مثل: Pay the driver in cash when your order arrives.',
      },
    },
    {
      key: 'instructionsAr',
      kind: 'text',
      multiline: true,
      max: 1000,
      label: { en: 'What the customer is told (Arabic)', ar: 'ما يُقال للعميل (بالعربية)' },
      hint: { en: 'Such as: ادفع للسائق نقداً عند وصول طلبك.', ar: 'مثل: ادفع للسائق نقداً عند وصول طلبك.' },
    },
    {
      key: 'countries',
      kind: 'list',
      maxRows: 250,
      label: { en: 'Only in these countries', ar: 'في هذه الدول فقط' },
      hint: { en: 'Leave it empty for everywhere.', ar: 'اتركها فارغة ليشمل كل مكان.' },
      columns: [{ key: 'country', kind: 'country', required: true, label: { en: 'Country', ar: 'الدولة' } }],
    },
    { key: 'minAmount', kind: 'money', label: { en: 'Only for orders from', ar: 'للطلبات من' } },
    { key: 'maxAmount', kind: 'money', label: { en: 'Only for orders up to', ar: 'للطلبات حتى' } },
  ],

  accepts(settings, where) {
    const countries = ((settings['countries'] ?? []) as SettingRow[]).map((row) => row['country']);
    if (where.country && countries.length > 0 && !countries.includes(where.country)) return false;
    const amount = where.amount?.amount;
    if (amount !== undefined && settings['minAmount'] !== undefined && amount < Number(settings['minAmount'])) {
      return false;
    }
    return !(amount !== undefined && settings['maxAmount'] !== undefined && amount > Number(settings['maxAmount']));
  },

  instructions(settings, language) {
    const en = settings['instructionsEn'];
    const ar = settings['instructionsAr'];
    return String((language === 'ar' ? (ar ?? en) : (en ?? ar)) ?? '');
  },

  /** Nothing to visit: the customer comes straight back, and the payment waits for the store. */
  start(_settings, payment) {
    const id = `offline_${randomUUID()}`;
    const back = new URL(payment.returnUrl);
    back.searchParams.set('payment', id);
    return Promise.resolve({ id, redirectUrl: back.toString() });
  },

  status() {
    return Promise.resolve('pending' as const);
  },

  /** Money paid outside the platform goes back outside it too: the store hands it back itself. */
  refund() {
    return Promise.resolve({ id: `offline_refund_${randomUUID()}`, state: 'pending' as const });
  },

  webhook() {
    return Promise.resolve(null);
  },
};
