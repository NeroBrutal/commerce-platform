import { describe, expect, it } from 'vitest';
import { nextSend, periodOfSend } from '../../packages/core/src/figures/report-schedules.js';
import { reportLink, reportMessage } from '../../packages/core/src/figures/report-sender.js';
import type { ReportAnswer } from '../../packages/core/src/figures/reports.js';

const at = (iso: string) => new Date(iso);

describe('when a schedule goes', () => {
  it('goes at its time on the store’s clock, today if it is still to come', () => {
    const daily = { every: 'day' as const, time: '08:00', weekdays: [] };
    // 07:59 in Dubai is 03:59 UTC.
    expect(nextSend(daily, 'Asia/Dubai', at('2026-12-23T03:59:00Z')).toISOString()).toBe('2026-12-23T04:00:00.000Z');
    expect(nextSend(daily, 'Asia/Dubai', at('2026-12-23T04:00:00Z')).toISOString()).toBe('2026-12-24T04:00:00.000Z');
  });

  it('goes on the chosen weekdays only', () => {
    // 23 December 2026 is a Wednesday; Sunday (0) and Thursday (4) are chosen.
    const weekly = { every: 'week' as const, time: '09:30', weekdays: [0, 4] };
    expect(nextSend(weekly, 'Asia/Dubai', at('2026-12-23T10:00:00Z')).toISOString()).toBe('2026-12-24T05:30:00.000Z');
    expect(nextSend(weekly, 'Asia/Dubai', at('2026-12-24T06:00:00Z')).toISOString()).toBe('2026-12-27T05:30:00.000Z');
  });

  it('goes on the first of each month, past the end of a short one', () => {
    const monthly = { every: 'month' as const, time: '07:00', weekdays: [] };
    expect(nextSend(monthly, 'Asia/Kolkata', at('2027-02-15T00:00:00Z')).toISOString()).toBe(
      '2027-03-01T01:30:00.000Z',
    );
    expect(nextSend(monthly, 'Asia/Kolkata', at('2026-12-01T02:00:00Z')).toISOString()).toBe(
      '2027-01-01T01:30:00.000Z',
    );
  });

  it('keeps to the wall clock when the clocks change', () => {
    const daily = { every: 'day' as const, time: '08:00', weekdays: [] };
    // London: GMT until 28 March 2027, then BST (UTC+1).
    expect(nextSend(daily, 'Europe/London', at('2027-03-27T09:00:00Z')).toISOString()).toBe('2027-03-28T07:00:00.000Z');
    expect(nextSend(daily, 'Europe/London', at('2027-03-26T09:00:00Z')).toISOString()).toBe('2027-03-27T08:00:00.000Z');
  });
});

describe('what a send is about', () => {
  it('is the period that just ended: yesterday, last week Monday to Sunday, or last month', () => {
    // Just after midnight in Dubai on Thursday 24 December.
    const due = at('2026-12-23T20:30:00Z');
    expect(periodOfSend('day', due, 'Asia/Dubai')).toEqual({ period: 'custom', from: '2026-12-23', to: '2026-12-23' });
    expect(periodOfSend('week', due, 'Asia/Dubai')).toEqual({ period: 'custom', from: '2026-12-14', to: '2026-12-20' });
    expect(periodOfSend('month', due, 'Asia/Dubai')).toEqual({ period: 'last-month' });
    // A Monday morning send is about the week that ended the night before.
    expect(periodOfSend('week', at('2026-12-21T04:00:00Z'), 'Asia/Dubai')).toMatchObject({ from: '2026-12-14' });
  });
});

const answer: ReportAnswer = {
  period: 'custom',
  compare: 'earlier',
  timeZone: 'Asia/Dubai',
  currency: 'AED',
  step: 'day',
  from: at('2026-12-21T20:00:00Z'),
  to: at('2026-12-22T20:00:00Z'),
  earlierFrom: at('2026-12-20T20:00:00Z'),
  earlierTo: at('2026-12-21T20:00:00Z'),
  filters: {},
  report: {
    id: 'sales.sales',
    label: { en: 'Sales', ar: 'المبيعات' },
    about: { en: '', ar: '' },
    measures: [
      { id: 'sales', label: { en: 'Sales', ar: 'المبيعات' }, measure: 'money', goodWhen: 'up' },
      { id: 'orders', label: { en: 'Orders', ar: 'الطلبات' }, measure: 'number', goodWhen: 'up' },
    ],
    filters: [],
  },
  group: { id: 'product', label: { en: 'Product', ar: 'المنتج' } },
  rows: [
    {
      key: 'a',
      name: { en: 'Tray', ar: 'صينية' },
      values: { sales: 82500, orders: 3 },
      earlier: { sales: 49500, orders: 2 },
    },
    { key: 'b', name: { en: 'Mug' }, values: { sales: 6500, orders: 1 }, earlier: null },
  ],
  more: 0,
  total: { values: { sales: 89000, orders: 4 }, earlier: { sales: 49500, orders: 2 } },
  unfiltered: [],
  records: { label: { en: 'Orders', ar: 'الطلبات' }, columns: [] },
};
const options = {
  zone: 'Asia/Dubai',
  show: [],
  scheduleName: 'Daily sales',
  storeName: 'Cedar & Salt',
  madeBy: 'Rana',
  link: 'https://dash.example/cedar/reports/sales.sales?period=custom',
  attached: true,
};

describe('the message', () => {
  // Money keeps its currency and amount together with a no-break space, as Intl writes it.
  it('says the period, each total with its change, the biggest rows, the file and why', () => {
    const { subject, text } = reportMessage(answer, { ...options, language: 'en' });
    expect(subject).toBe('Sales · 22 Dec 2026');
    expect(text.split('\n')).toEqual([
      'Sales · 22 Dec 2026',
      'Cedar & Salt · by Product · against 21 Dec 2026',
      '',
      'Sales: AED\u00a0890.00 (+80%, was AED\u00a0495.00)',
      'Orders: 4 (+100%, was 2)',
      '',
      'Biggest by Sales:',
      '1. Tray: AED\u00a0825.00',
      '2. Mug: AED\u00a065.00',
      '',
      'The whole report is in the attached PDF and Excel files.',
      'Open it in the dashboard: https://dash.example/cedar/reports/sales.sales?period=custom',
      '',
      'You get this because Rana added you to “Daily sales” in Cedar & Salt. Ask them to take you off.',
    ]);
  });

  it('speaks Arabic, keeps to the numbers chosen, and leaves out the file line without one', () => {
    const { text } = reportMessage(answer, { ...options, language: 'ar', show: ['orders'], attached: false });
    expect(text).toContain('الطلبات: 4');
    expect(text).not.toContain('المبيعات: ');
    expect(text).toContain('1. صينية: 3');
    // A name without Arabic falls back to English.
    expect(text).toContain('2. Mug: 1');
    expect(text).not.toContain('Excel');
  });

  it('links to the report page showing the same dates, group, numbers and filters', () => {
    const link = reportLink(
      'https://dash.example/',
      'cedar',
      {
        reportId: 'sales.sales',
        view: { group: 'product', show: ['sales'], filters: { 'customers.country': ['AE'] } },
      },
      answer,
      'Asia/Dubai',
    );
    expect(link).toBe(
      'https://dash.example/cedar/reports/sales.sales?period=custom&from=2026-12-22&to=2026-12-22&group=product&show=sales&filter=customers.country%3AAE',
    );
  });
});
