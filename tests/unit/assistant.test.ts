import { describe, expect, it } from 'vitest';
import { ownLink, readAnswer } from '../../modules/ai/dashboard/answer.js';
import { shorten, TOOL_ANSWER_MAX } from '../../modules/ai/server/assistant.js';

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
