import { describe, expect, it } from 'vitest';
import { fieldsOf, ownLink, readAnswer } from '../../modules/ai/dashboard/answer.js';
import { z } from 'zod';
import type { Action } from '../../packages/core/src/agents/actions.js';
import { propose, shorten, TOOL_ANSWER_MAX } from '../../modules/ai/server/assistant.js';

const screens = ['/orders', '/products', '/customers'];

describe("the assistant's answers", () => {
  it('reads paragraphs, bold words and links to records', () => {
    const blocks = readAnswer('You had **3 orders** today.\nThe biggest is [Order 1042](/orders/9f1c-22).', screens);
    expect(blocks).toEqual([
      {
        type: 'paragraph',
        lines: [
          [{ text: 'You had ' }, { text: '3 orders', bold: true }, { text: ' today.' }],
          [{ text: 'The biggest is ' }, { text: 'Order 1042', to: '/orders/9f1c-22' }, { text: '.' }],
        ],
      },
    ]);
  });

  it('reads lists and tables', () => {
    const blocks = readAnswer(
      '- Tea\n- Coffee\n\n1. First\n2. Second\n\n| Product | Stock |\n|---|---:|\n| Tea | 4 |\n| Coffee | 0 |',
      screens,
    );
    expect(blocks).toEqual([
      { type: 'list', ordered: false, items: [[{ text: 'Tea' }], [{ text: 'Coffee' }]] },
      { type: 'list', ordered: true, items: [[{ text: 'First' }], [{ text: 'Second' }]] },
      {
        type: 'table',
        head: [[{ text: 'Product' }], [{ text: 'Stock' }]],
        rows: [
          [[{ text: 'Tea' }], [{ text: '4' }]],
          [[{ text: 'Coffee' }], [{ text: '0' }]],
        ],
      },
    ]);
  });

  it('links only to screens the person can open, and nowhere else', () => {
    for (const outside of [
      'https://evil.example/orders/1',
      '//evil.example/orders',
      'javascript:alert(1)',
      '/orders/../team',
      '/orders?x=1',
      '/team/1',
      '/ordersx/1',
    ]) {
      expect(ownLink(outside, screens), outside).toBeUndefined();
      const [block] = readAnswer(`[here](${outside})`, screens);
      expect(block?.type === 'paragraph' && block.lines.flat().some((part) => part.to), outside).toBe(false);
    }
    expect(readAnswer('[here](/team/1)', screens)).toEqual([{ type: 'paragraph', lines: [[{ text: 'here' }]] }]);
    expect(ownLink('/orders', screens)).toBe('/orders');
    expect(ownLink('/products/abc-123', screens)).toBe('/products/abc-123');
  });

  it('never turns words into markup', () => {
    const blocks = readAnswer('<img src=x onerror=alert(1)> `code` # Title', screens);
    expect(blocks).toEqual([{ type: 'paragraph', lines: [[{ text: '<img src=x onerror=alert(1)> code # Title' }]] }]);
    expect(readAnswer('## Today', screens)).toEqual([{ type: 'paragraph', lines: [[{ text: 'Today', bold: true }]] }]);
  });

  it('cuts a long look-up and says so', () => {
    expect(shorten('short')).toBe('short');
    const cut = shorten('x'.repeat(TOOL_ANSWER_MAX + 500));
    expect(cut.length).toBeLessThan(TOOL_ANSWER_MAX + 200);
    expect(cut).toContain('Cut short');
  });
});

describe('a change the assistant proposes', () => {
  const move: Action = {
    name: 'post_orders_by_id_move',
    summary: 'Move an order to its next status',
    method: 'POST',
    path: 'stores/:storeId/orders/:id/move',
    params: ['id'],
    permission: 'orders.edit',
    risk: 'final',
    peopleOnly: false,
    upload: false,
    module: 'sales',
    body: z.object({ status: z.enum(['confirmed', 'shipped']) }),
    query: undefined,
  };
  const store = '01900000-0000-7000-8000-000000000001';
  const order = '01900000-0000-7000-8000-000000000002';

  it('is checked like the action, and goes to the person’s own store', () => {
    const made = propose(move, store, { id: order, storeId: 'elsewhere', body: { status: 'shipped' } });
    expect(made).toMatchObject({
      action: 'post_orders_by_id_move',
      risk: 'final',
      method: 'POST',
      path: `/stores/${store}/orders/${order}/move`,
      body: { status: 'shipped' },
    });
    expect(propose(move, store, { id: order, body: { status: 'lost' } })).toEqual({
      wrong: expect.stringContaining('body is not right'),
    });
    expect(propose(move, store, { body: { status: 'shipped' } })).toEqual({ wrong: 'Give id as an id.' });
  });

  it('shows every value it sends, one line each', () => {
    expect(
      fieldsOf({ title: { en: 'Lamp', ar: '' }, price: 9000, tags: ['brass', 'gift'], description: {}, note: null }),
    ).toEqual([
      ['title.en', 'Lamp'],
      ['title.ar', '—'],
      ['price', '9000'],
      ['tags', 'brass, gift'],
      ['description', '—'],
      ['note', '—'],
    ]);
    expect(fieldsOf(undefined)).toEqual([]);
    expect(fieldsOf({ lines: [{ sku: 'A', quantity: 2 }] })).toEqual([['lines', '[{"sku":"A","quantity":2}]']]);
  });
});
