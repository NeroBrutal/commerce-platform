import { describe, expect, it } from 'vitest';
import {
  chartForAi,
  chartInput,
  chartOf,
  chartQuery,
  filterNamesOf,
  MOST_BARS,
  type ReportReply,
} from '../../modules/ai/server/charts.js';

const money = { id: 'sales', label: { en: 'Sales', ar: 'المبيعات' }, measure: 'money', goodWhen: 'up' } as const;
const count = { id: 'orders', label: { en: 'Orders', ar: 'الطلبات' }, measure: 'number', goodWhen: 'up' } as const;

/** A sales report grouped by product: 15 products, the nth selling n × 100. */
function reply(change: Partial<ReportReply> = {}): ReportReply {
  return {
    report: { id: 'sales.sales', label: { en: 'Sales', ar: 'المبيعات' }, measures: [money, count] },
    period: 'custom',
    compare: 'earlier',
    timeZone: 'Asia/Dubai',
    currency: 'AED',
    from: '2026-10-31T20:00:00.000Z',
    to: '2026-11-30T20:00:00.000Z',
    earlierFrom: '2026-10-01T20:00:00.000Z',
    earlierTo: '2026-10-31T20:00:00.000Z',
    filters: { 'customers.city': ['dubai'], 'sales.payment': ['card'] },
    group: { id: 'product', label: { en: 'Product', ar: 'المنتج' } },
    rows: Array.from({ length: 15 }, (_, n) => ({
      key: `p${n + 1}`,
      name: { en: `Product ${n + 1}` },
      values: { sales: (n + 1) * 100, orders: 1, items: 9 },
      earlier: { sales: 50, orders: 1, items: 9 },
    })),
    more: 0,
    total: { values: { sales: 12000, orders: 15, items: 135 }, earlier: { sales: 750, orders: 15, items: 135 } },
    unfiltered: ['sales.payment'],
    ...change,
  };
}

const names = filterNamesOf({
  filters: [
    {
      id: 'customers.city',
      label: { en: 'City', ar: 'المدينة' },
      choices: [{ key: 'dubai', name: { en: 'Dubai' } }],
    },
  ],
});

const asked = (input: Record<string, unknown>) => chartInput.parse({ report: 'sales.sales', ...input });

describe('charts the assistant shows', () => {
  it('draws the biggest rows by the first number, with only the numbers asked for', () => {
    const chart = chartOf(asked({ measures: ['orders', 'sales'], group: 'product' }), reply(), names);
    if ('wrong' in chart) throw new Error(chart.wrong);
    expect(chart.measures.map((measure) => measure.id)).toEqual(['orders', 'sales']);
    expect(chart.rows).toHaveLength(MOST_BARS);
    expect(chart.more).toBe(15 - MOST_BARS);
    expect(chart.rows[0]).toEqual({
      key: 'p1',
      name: { en: 'Product 1' },
      values: { orders: 1, sales: 100 },
      earlier: { orders: 1, sales: 50 },
    });
    const bySales = chartOf(asked({ measures: ['sales'] }), reply(), names);
    if ('wrong' in bySales) throw new Error(bySales.wrong);
    expect(bySales.rows.map((row) => row.key).slice(0, 3)).toEqual(['p15', 'p14', 'p13']);
    expect(bySales.total).toEqual({ values: { sales: 12000 }, earlier: { sales: 750 } });
  });

  it('keeps every date, oldest first, for a date group', () => {
    const days = Array.from({ length: 30 }, (_, n) => ({
      key: `2026-11-${String(n + 1).padStart(2, '0')}`,
      values: { sales: n },
      earlier: null,
    }));
    const chart = chartOf(
      asked({ measures: ['sales'], group: 'day' }),
      reply({ group: { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' }, rows: days }),
      names,
    );
    if ('wrong' in chart) throw new Error(chart.wrong);
    expect(chart.rows.map((row) => row.key)).toEqual(days.map((row) => row.key));
    expect(chart.more).toBe(0);
  });

  it('names the filters used, leaves out those the report cannot use, and links to the same view', () => {
    const chart = chartOf(asked({ measures: ['sales', 'orders'] }), reply(), names);
    if ('wrong' in chart) throw new Error(chart.wrong);
    expect(chart.filters).toEqual([
      {
        id: 'customers.city',
        label: { en: 'City', ar: 'المدينة' },
        keys: ['dubai'],
        values: [{ en: 'Dubai', ar: 'Dubai' }],
      },
    ]);
    // The days in the store's time zone, fixed, so the link shows the same later.
    expect(chart.link).toBe(
      '/reports/sales.sales?period=custom&from=2026-11-01&to=2026-11-30&group=product&show=sales%2Corders&filter=customers.city%3Adubai',
    );
  });

  it('refuses a number the report does not have, saying which it has', () => {
    expect(chartOf(asked({ measures: ['profit'] }), reply(), names)).toEqual({
      wrong: 'The report sales.sales has no number "profit". Its numbers are: sales, orders.',
    });
  });

  it('takes only what a chart needs, never an address or another store', () => {
    expect(chartInput.safeParse({ report: 'sales.sales', measures: ['sales'], storeId: 'x' }).success).toBe(false);
    expect(chartInput.safeParse({ report: 'sales.sales', measures: [] }).success).toBe(false);
    expect(chartQuery(asked({ measures: ['sales'], filters: { 'customers.city': ['dubai', 'sharjah'] } }))).toEqual({
      period: '30d',
      compare: 'earlier',
      filter: ['customers.city:dubai,sharjah'],
    });
  });

  it('tells the AI the same numbers it drew', () => {
    const chart = chartOf(asked({ measures: ['sales'] }), reply(), names);
    if ('wrong' in chart) throw new Error(chart.wrong);
    const told = JSON.parse(chartForAi(chart, reply()));
    expect(told).toMatchObject({
      total: { values: { sales: 12000 }, earlier: { sales: 750 } },
      filters: [{ filter: 'City', values: ['Dubai'] }],
      notNarrowedBy: ['sales.payment'],
      rowsNotShown: 3,
    });
    expect(told.rows[0]).toEqual({ name: 'Product 15', values: { sales: 1500 }, earlier: { sales: 50 } });
  });
});
