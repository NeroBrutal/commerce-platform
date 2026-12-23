import type { Text } from '@commerce/ui';

/**
 * How to connect the common agents to a store's MCP address: the steps the Agents screen shows, with the store's own
 * address, and its new key right after it is made. docs/connect-agents.md gives the same steps with placeholders, and
 * a test keeps the two the same.
 */
export const AGENTS = [
  'claude-ai',
  'chatgpt',
  'claude-code',
  'cursor',
  'vscode',
  'codex',
  'claude-api',
  'openai-api',
  'other',
] as const;
export type AgentId = (typeof AGENTS)[number];

/** Agents that sign in (OAuth): given only the address, they send a person to the dashboard to allow them. No key. */
export const SIGNS_IN: readonly AgentId[] = ['claude-ai', 'chatgpt'];

export interface Step {
  note: Text;
  code: string;
}

export interface Connection {
  /** The store's MCP address. */
  address: string;
  /** What the agent calls the store: the store's handle, in the letters every agent accepts. */
  name: string;
  /** The key, when it has just been made; otherwise the agent is shown where it goes. */
  key?: string;
}

/** The one environment variable every guide keeps the key in. Cursor skips names ending in _KEY or _TOKEN. */
export const SECRET = 'STORE_AGENT_SECRET';
export const KEY_PLACEHOLDER = 'ak_…';

export const agentNames: Record<AgentId, string> = {
  'claude-ai': 'Claude',
  chatgpt: 'ChatGPT',
  'claude-code': 'Claude Code',
  cursor: 'Cursor',
  vscode: 'VS Code',
  codex: 'Codex',
  'claude-api': 'Claude API',
  'openai-api': 'OpenAI API',
  other: 'curl',
};

/** A store handle as a name an agent accepts: ASCII letters, digits, hyphens and underscores. */
export function serverName(handle: string): string {
  const name = handle
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return name || 'store';
}

/** Keeps the key out of the agent's settings, which are often shared: the app, if one, reads it when it opens. */
const keepKey = (key: string, app?: string): Step => ({
  note: app
    ? {
        en: `Keep the key in your environment, for example in \`~/.zshrc\`, then open ${app} again so it sees it.`,
        ar: `احفظ المفتاح في متغيرات البيئة، مثلاً في \`~/.zshrc\`، ثم افتح ${app} من جديد ليراه.`,
      }
    : {
        en: 'Keep the key in the environment where your code runs, never in the code itself.',
        ar: 'احفظ المفتاح في متغيرات البيئة حيث تعمل شيفرتك، لا في الشيفرة نفسها.',
      },
  code: `export ${SECRET}="${key}"`,
});

/** JSON as people write it, and as Prettier keeps it: a list of plain values stays on one line. */
const json = (value: unknown) =>
  JSON.stringify(value, null, 2).replace(
    /\[\n\s+([^[\]{}]*?)\n\s*\]/g,
    (_, items: string) => `[${items.split(/,\n\s+/).join(', ')}]`,
  );

export function connectSteps(agent: AgentId, { address, name, key = KEY_PLACEHOLDER }: Connection): Step[] {
  switch (agent) {
    case 'claude-ai':
      return [
        {
          note: {
            en: 'In Claude, on the web, the desktop app or the phone app, add a custom connector with this address. Claude sends you here to sign in and choose the role it may have: no key is needed. The address must be public, as Claude reaches it from Anthropic’s servers.',
            ar: 'في Claude، على الويب أو تطبيق الحاسوب أو الهاتف، أضف موصلاً مخصصاً بهذا العنوان. يرسلك Claude إلى هنا لتسجيل الدخول واختيار الدور المسموح له: لا حاجة إلى مفتاح. يجب أن يكون العنوان عاماً، لأن Claude يصل إليه من خوادم Anthropic.',
          },
          code: address,
        },
      ];
    case 'chatgpt':
      return [
        {
          note: {
            en: 'In ChatGPT, add this address as a custom MCP connector that signs in with OAuth. ChatGPT sends you here to sign in and choose the role it may have: no key is needed. The address must be public, as ChatGPT reaches it from OpenAI’s servers.',
            ar: 'في ChatGPT، أضف هذا العنوان كموصل MCP مخصص يسجّل الدخول عبر OAuth. يرسلك ChatGPT إلى هنا لتسجيل الدخول واختيار الدور المسموح له: لا حاجة إلى مفتاح. يجب أن يكون العنوان عاماً، لأن ChatGPT يصل إليه من خوادم OpenAI.',
          },
          code: address,
        },
      ];
    case 'claude-code':
      return [
        {
          note: {
            en: 'Run this in a terminal, in your project’s folder. Add `--scope user` to have the store in every project.',
            ar: 'شغّل هذا في الطرفية داخل مجلد مشروعك. أضف `--scope user` ليكون المتجر في كل مشاريعك.',
          },
          code: `claude mcp add --transport http ${name} ${address} --header "Authorization: Bearer ${key}"`,
        },
      ];
    case 'cursor':
      return [
        keepKey(key, 'Cursor'),
        {
          note: {
            en: 'Add this to `~/.cursor/mcp.json` for every project, or to `.cursor/mcp.json` in one project.',
            ar: 'أضف هذا إلى `~/.cursor/mcp.json` لكل المشاريع، أو إلى `.cursor/mcp.json` في مشروع واحد.',
          },
          code: json({
            mcpServers: { [name]: { url: address, headers: { Authorization: `Bearer \${env:${SECRET}}` } } },
          }),
        },
      ];
    case 'vscode':
      return [
        keepKey(key, 'VS Code'),
        {
          note: {
            en: 'Add this to `~/.copilot/mcp-config.json`, then choose the store’s tools in Copilot’s agent mode.',
            ar: 'أضف هذا إلى `~/.copilot/mcp-config.json`، ثم اختر أدوات المتجر في وضع الوكيل في Copilot.',
          },
          code: json({
            mcpServers: {
              [name]: {
                type: 'http',
                url: address,
                headers: { Authorization: `Bearer \${${SECRET}}` },
                tools: ['*'],
              },
            },
          }),
        },
      ];
    case 'codex':
      return [
        keepKey(key, 'Codex'),
        {
          note: { en: 'Add this to `~/.codex/config.toml`.', ar: 'أضف هذا إلى `~/.codex/config.toml`.' },
          code: [`[mcp_servers.${name}]`, `url = "${address}"`, `bearer_token_env_var = "${SECRET}"`].join('\n'),
        },
      ];
    case 'claude-api':
      return [
        keepKey(key),
        {
          note: {
            en: 'In your code, with the Anthropic SDK. Claude calls the store from Anthropic’s servers, so the address must be public.',
            ar: 'في شيفرتك، بحزمة Anthropic. يتصل Claude بالمتجر من خوادم Anthropic، لذا يجب أن يكون العنوان عاماً.',
          },
          code: [
            `import Anthropic from '@anthropic-ai/sdk';`,
            ``,
            `const answer = await new Anthropic().beta.messages.create({`,
            `  model: 'claude-opus-5-5',`,
            `  max_tokens: 4000,`,
            `  betas: ['mcp-client-2026-11-21'],`,
            `  mcp_servers: [`,
            `    {`,
            `      type: 'url',`,
            `      name: '${name}',`,
            `      url: '${address}',`,
            `      authorization_token: process.env.${SECRET},`,
            `    },`,
            `  ],`,
            `  tools: [{ type: 'mcp_toolset', mcp_server_name: '${name}' }],`,
            `  messages: [{ role: 'user', content: 'Which orders are waiting to be sent?' }],`,
            `});`,
            `for (const block of answer.content) if (block.type === 'text') console.log(block.text);`,
          ].join('\n'),
        },
      ];
    case 'openai-api':
      return [
        keepKey(key),
        {
          note: {
            en: 'In your code, with the OpenAI SDK. The model calls the store from OpenAI’s servers, so the address must be public.',
            ar: 'في شيفرتك، بحزمة OpenAI. يتصل النموذج بالمتجر من خوادم OpenAI، لذا يجب أن يكون العنوان عاماً.',
          },
          code: [
            `import OpenAI from 'openai';`,
            ``,
            `const answer = await new OpenAI().responses.create({`,
            `  model: process.env.OPENAI_MODEL!,`,
            `  tools: [`,
            `    {`,
            `      type: 'mcp',`,
            `      server_label: '${name}',`,
            `      server_url: '${address}',`,
            `      authorization: process.env.${SECRET},`,
            `      require_approval: 'never',`,
            `    },`,
            `  ],`,
            `  input: 'Which orders are waiting to be sent?',`,
            `});`,
            `console.log(answer.output_text);`,
          ].join('\n'),
        },
      ];
    case 'other':
      return [
        keepKey(key),
        {
          note: {
            en: 'Any agent or code that speaks MCP over HTTP works the same way. This lists the tools the key may use.',
            ar: 'أي وكيل أو شيفرة تتحدث MCP عبر HTTP تعمل بالطريقة نفسها. هذا يعرض الأدوات التي يمكن للمفتاح استخدامها.',
          },
          code: [
            `curl ${address} \\`,
            `  -H "Authorization: Bearer $${SECRET}" \\`,
            `  -H "Content-Type: application/json" \\`,
            `  -H "Accept: application/json, text/event-stream" \\`,
            `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
          ].join('\n'),
        },
      ];
  }
}
