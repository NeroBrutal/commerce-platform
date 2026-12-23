/**
 * Connects to a store's MCP address with an agent key, lists the tools the key may use, and calls one.
 *
 *   export STORE_MCP_ADDRESS=https://<api>/v1/stores/<store id>/mcp
 *   export STORE_AGENT_SECRET=ak_…
 *   node store.ts                                    lists the tools
 *   node store.ts get_products '{"query":{"limit":5}}'  calls one
 *
 * The guide is docs/connect-agents.md.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { pathToFileURL } from 'node:url';

export interface Store {
  address: string;
  key: string;
}

export interface StoreTool {
  name: string;
  title: string;
  /** Whether the tool only reads. Tools that change the store show in its Activity under the key's name. */
  reads: boolean;
}

/** An MCP client for the store. The address keeps nothing between calls, so there is no session to end. */
export async function connectStore({ address, key }: Store): Promise<Client> {
  const client = new Client({ name: 'sample-agent', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(address), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    }),
  );
  return client;
}

export async function storeTools(client: Client): Promise<StoreTool[]> {
  const { tools } = await client.listTools();
  return tools.map((tool) => ({
    name: tool.name,
    title: tool.title ?? tool.description ?? '',
    reads: tool.annotations?.readOnlyHint === true,
  }));
}

/** Calls a tool and gives back its text: the API's answer as JSON, or what went wrong. */
export async function callTool(client: Client, name: string, input: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: input });
  const content = (result.content ?? []) as { type: string; text?: string }[];
  return {
    failed: result.isError === true,
    text: content.map((part) => part.text ?? '').join('\n'),
  };
}

export function storeFromEnvironment(): Store {
  const address = process.env['STORE_MCP_ADDRESS'];
  const key = process.env['STORE_AGENT_SECRET'];
  if (!address || !key) throw new Error('Set STORE_MCP_ADDRESS and STORE_AGENT_SECRET first.');
  return { address, key };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = await connectStore(storeFromEnvironment());
  const [name, input] = process.argv.slice(2);
  if (name) {
    const answer = await callTool(client, name, input ? (JSON.parse(input) as Record<string, unknown>) : {});
    console.log(answer.text);
    process.exitCode = answer.failed ? 1 : 0;
  } else {
    for (const tool of await storeTools(client)) {
      console.log(`${tool.reads ? 'reads  ' : 'changes'}  ${tool.name}  ${tool.title}`);
    }
  }
  await client.close();
}
