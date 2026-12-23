import { describe, expect, it } from 'vitest';
import { apiDraftRequest, docsAsText, DOCS_MAX } from '../../modules/ai/server/api-drafts.js';

describe('a documentation page, read for the AI', () => {
  it('keeps the words, headings, lists, tables and code, and drops scripts, styles, menus and markup', () => {
    const page = `<!DOCTYPE html><html><head><style>p { color: red }</style><script>track()</script></head><body>
      <nav><a href="/">Home</a></nav><header><a href="/">Logo</a></header>
      <article><h2 id="auth">Signing in</h2><p>Send <code>Authorization: Bearer &lt;token&gt;</code> &amp; nothing else.</p>
      <ul><li>Test: <b>https://sandbox.example.com</b></li><li>Live: https://api.example.com</li></ul>
      <table><tr><th>Field</th><th>Meaning</th></tr><tr><td>amount</td><td>In cents</td></tr></table>
      <pre class="language-json"><code><span class="k">{"id"</span>: "pay_1",
  "status": "succeeded"}</code></pre>
      <!-- an old note --></article><footer>© 2026</footer></body></html>`;
    const text = docsAsText(page);
    expect(text).toContain('## Signing in');
    expect(text).toContain('Send `Authorization: Bearer <token>` & nothing else.');
    expect(text).toContain('- Test: https://sandbox.example.com');
    expect(text).toContain('amount | In cents |');
    expect(text).toContain('```\n{"id": "pay_1",\n  "status": "succeeded"}\n```');
    expect(text).not.toMatch(/track\(\)|color: red|Home|Logo|old note|© 2026|<\/?(p|b|li|span|code|pre|table)\b|&amp;/);
    expect(text).not.toMatch(/\n{3,}/);
  });

  it('leaves an OpenAPI file, JSON or YAML, as it is', () => {
    const json = '{"openapi": "3.1.0", "paths": {"/rates": {}}}';
    expect(docsAsText(json)).toBe(json);
    const yaml = 'openapi: 3.1.0\npaths:\n  /rates:\n    get: {}';
    expect(docsAsText(`\n${yaml}\n`)).toBe(yaml);
  });
});

describe('asking for a draft', () => {
  it('needs a link or the documentation, and no more of it than the AI reads', () => {
    const none = apiDraftRequest.safeParse({ kind: 'courier' });
    expect(none.success).toBe(false);
    expect(none.error!.issues[0]!.path).toEqual(['docsUrl']);
    expect(apiDraftRequest.safeParse({ kind: 'courier', docsText: 'x'.repeat(DOCS_MAX + 1) }).success).toBe(false);
    const asked = apiDraftRequest.parse({ kind: 'payment', docsUrl: 'https://docs.example.com/api' });
    expect(asked).toMatchObject({ mayAct: false, settings: {}, samples: {}, docsText: '' });
  });
});
