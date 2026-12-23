/**
 * Asks Claude a question about a store. Claude reaches the store's MCP address itself, from Anthropic's servers, so
 * the address must be public. Only the tools that read are offered, so a question never changes the store.
 *
 *   export STORE_MCP_ADDRESS=https://<api>/v1/stores/<store id>/mcp
 *   export STORE_AGENT_SECRET=ak_…
 *   export ANTHROPIC_API_KEY=sk-ant-…
 *   node ask-claude.ts "Which orders are waiting to be sent?"
 *
 * The guide is docs/connect-agents.md.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { pathToFileURL } from 'node:url';

const MCP_BETA = 'mcp-client-2026-11-21';

export interface Ask {
  question: string;
  address: string;
  key: string;
  /** What Claude calls the store: ASCII letters, digits, hyphens and underscores. */
  name: string;
  model: string;
  /** The tools Claude may use. Every other tool of the key stays off. */
  tools: string[];
}

export function claudeRequest({ question, address, key, name, model, tools }: Ask): MessageCreateParamsNonStreaming {
  return {
    model,
    max_tokens: 4000,
    betas: [MCP_BETA],
    mcp_servers: [{ type: 'url', name, url: address, authorization_token: key }],
    tools: [
      {
        type: 'mcp_toolset',
        mcp_server_name: name,
        default_config: { enabled: false },
        configs: Object.fromEntries(tools.map((tool) => [tool, { enabled: true }])),
      },
    ],
    messages: [{ role: 'user', content: question }],
  };
}

/** The names of the key's tools that only read. */
async function readingTools(address: string, key: string): Promise<string[]> {
  const client = new Client({ name: 'sample-agent', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(address), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    }),
  );
  const { tools } = await client.listTools();
  await client.close();
  return tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const address = process.env['STORE_MCP_ADDRESS'];
  const key = process.env['STORE_AGENT_SECRET'];
  const question = process.argv.slice(2).join(' ');
  if (!address || !key || !question) {
    throw new Error('Set STORE_MCP_ADDRESS, STORE_AGENT_SECRET and ANTHROPIC_API_KEY, and ask a question.');
  }
  const request = claudeRequest({
    question,
    address,
    key,
    name: process.env['STORE_NAME'] ?? 'store',
    model: process.env['CLAUDE_MODEL'] ?? 'claude-opus-5-5',
    tools: await readingTools(address, key),
  });
  const answer = await new Anthropic().beta.messages.create(request);
  for (const block of answer.content) if (block.type === 'text') console.log(block.text);
}
