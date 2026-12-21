import { Controller, Delete, Get, Inject, Post, Req, Res } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { Staff } from '../access/callers.js';
import { Database } from '../db/database.js';
import { storeModules } from '../db/schema.js';
import { CurrentStaff, Endpoint, type CommerceRequest } from '../http/endpoint.js';
import { actionInput, allowedToAgents, ActionCatalog, type Action } from './actions.js';

/** A path blank an agent fills in: an id or a name, never anything that could reach another address. */
const BLANK = /^[\w-]{1,200}$/;
const INSTRUCTIONS =
  "Each tool is one action in one store, with the key's role. Tools that read are free to use; tools that change " +
  'data change the live store and show in its activity log under this key’s name. Actions that move money or cannot ' +
  'be undone need a person and are not offered here. Money is in the currency’s smallest unit (1050 is 10.50).';

/**
 * The store's MCP address. Its tools are the store's actions that the key's role allows, in the apps switched on.
 * A tool call is sent to the API itself with the same key, so it passes exactly the checks the dashboard's calls do:
 * the key, the role, the app being on, the input, and the store.
 */
@ApiTags('Agents')
@Controller('stores/:storeId/mcp')
export class McpController {
  constructor(
    @Inject(ActionCatalog) private readonly actions: ActionCatalog,
    @Inject(Database) private readonly db: Database,
  ) {}

  @Post()
  @Endpoint({
    summary: "The store's MCP address (streamable HTTP): its actions as tools, for an agent with one of its keys",
    access: 'agent',
  })
  async call(@CurrentStaff() agent: Staff, @Req() request: CommerceRequest, @Res() response: Response) {
    const tools = await this.toolsFor(agent);
    const server = new McpServer(
      { name: 'store', version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
    );
    server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: tools.map(asTool) }));
    server.server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
      const action = tools.find((each) => each.name === params.name);
      if (!action) return failed(`There is no tool named ${params.name} for this key.`);
      return this.take(action, agent, params.arguments ?? {}, request);
    });
    // One request, one server: nothing is kept between calls, so any instance can answer the next one.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    response.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request, response, request.body);
  }

  @Get()
  @ApiExcludeEndpoint()
  @Endpoint({ summary: 'Not used: every call is a POST', access: 'agent' })
  stream(@Res() response: Response) {
    notAllowed(response);
  }

  @Delete()
  @ApiExcludeEndpoint()
  @Endpoint({ summary: 'Not used: there are no sessions to end', access: 'agent' })
  end(@Res() response: Response) {
    notAllowed(response);
  }

  private async toolsFor(agent: Staff): Promise<Action[]> {
    const on = await this.db.inStore(agent.storeId, (tx) =>
      tx.select({ module: storeModules.module, enabled: storeModules.enabled }).from(storeModules),
    );
    const appsOn = new Set(on.filter((row) => row.enabled).map((row) => row.module));
    return this.actions.all.filter((action) => allowedToAgents(action, agent.permissions, appsOn));
  }

  /** Sends the action to the API, as the agent, and gives the agent its answer. */
  private async take(
    action: Action,
    agent: Staff,
    input: Record<string, unknown>,
    request: CommerceRequest,
  ): Promise<CallToolResult> {
    let path = action.path.replace(':storeId', agent.storeId);
    for (const param of action.params) {
      const value = input[param];
      if (typeof value !== 'string' || !BLANK.test(value)) return failed(`Give ${param} as an id.`);
      path = path.replace(`:${param}`, value);
    }
    const url = new URL(`http://127.0.0.1:${request.socket.localPort}/v1/${path}`);
    const query = input['query'];
    if (action.query && query && typeof query === 'object') {
      for (const [name, value] of Object.entries(query)) {
        for (const each of Array.isArray(value) ? value : [value]) {
          if (each === undefined || each === null) continue;
          url.searchParams.append(name, typeof each === 'object' ? JSON.stringify(each) : String(each));
        }
      }
    }
    const body = action.body ? JSON.stringify(input['body'] ?? {}) : undefined;
    let answer: globalThis.Response;
    try {
      answer = await fetch(url, {
        method: action.method,
        headers: {
          authorization: request.header('authorization')!,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body }),
        redirect: 'manual',
        // An AI answer can take a while.
        signal: AbortSignal.timeout(130_000),
      });
    } catch {
      return failed('The action did not finish in time. Check whether it was done before trying again.');
    }
    const text = await answer.text();
    if (answer.ok) return { content: [{ type: 'text', text: text || 'Done.' }] };
    return { isError: true, content: [{ type: 'text', text }] };
  }
}

function asTool(action: Action): Tool {
  return {
    name: action.name,
    title: action.summary,
    description: `${action.summary}.${action.permission ? ` Needs the permission ${action.permission}.` : ''}`,
    inputSchema: actionInput(action) as Tool['inputSchema'],
    annotations: {
      readOnlyHint: action.risk === 'read',
      destructiveHint: action.method === 'DELETE',
      idempotentHint: action.method !== 'POST',
      openWorldHint: false,
    },
  };
}

const failed = (message: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: message }] });

function notAllowed(response: Response): void {
  response
    .status(405)
    .set('allow', 'POST')
    .json({ error: { code: 'POST_ONLY', message: 'Send MCP calls to this address with POST.' } });
}
