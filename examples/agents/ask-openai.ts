/**
 * Asks an OpenAI model a question about a store, through the Responses API. The model reaches the store's MCP address
 * itself, from OpenAI's servers, so the address must be public. Only the tools that read are offered, so a question
 * never changes the store.
 *
 *   export STORE_MCP_ADDRESS=https://<api>/v1/stores/<store id>/mcp
 *   export STORE_AGENT_SECRET=ak_…
 *   export OPENAI_API_KEY=sk-…
 *   export OPENAI_MODEL=<a model your OpenAI key may use>
 *   node ask-openai.ts "Which orders are waiting to be sent?"
 *
 * The guide is docs/connect-agents.md.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import OpenAI from 'openai';
import type { ResponseCreateParamsNonStreaming } from 'openai/resources/responses/responses.js';
import { pathToFileURL } from 'node:url';

export interface Ask {
  question: string;
  address: string;
  key: string;
  /** What the model calls the store. */
  name: string;
  model: string;
  /** The tools the model may use. Every other tool of the key stays off. */
  tools: string[];
}

export function openAiRequest({ question, address, key, name, model, tools }: Ask): ResponseCreateParamsNonStreaming {
  return {
    model,
    tools: [
      {
        type: 'mcp',
        server_label: name,
        server_url: address,
        authorization: key,
        allowed_tools: tools,
        // Only reading tools are offered, so there is nothing to approve.
        require_approval: 'never',
      },
    ],
    input: question,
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
  const model = process.env['OPENAI_MODEL'];
  const question = process.argv.slice(2).join(' ');
  if (!address || !key || !model || !question) {
    throw new Error('Set STORE_MCP_ADDRESS, STORE_AGENT_SECRET, OPENAI_API_KEY and OPENAI_MODEL, and ask a question.');
  }
  const request = openAiRequest({
    question,
    address,
    key,
    name: process.env['STORE_NAME'] ?? 'store',
    model,
    tools: await readingTools(address, key),
  });
  const answer = await new OpenAI().responses.create(request);
  console.log(answer.output_text);
}
