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
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { Database } from '../db/database.js';
import { storeModules } from '../db/schema.js';
import { AppError } from '../errors.js';
import { CurrentStaff, Endpoint, type CommerceRequest } from '../http/endpoint.js';
import {
  actionInput,
  allowedToAgents,
  ActionCatalog,
  fillPath,
  needsApproval,
  takeAction,
  type Action,
} from './actions.js';
import { AgentCalls, resultOf, type CallResult } from './agent-calls.js';
import { AgentRequests, WAITING_DAYS } from './agent-requests.js';
import { countCall } from './calls.js';

const CHECK = 'get_approval';
const INSTRUCTIONS =
  "Each tool is one action in one store, with the key's role. Tools that read are free to use; tools that change " +
  'data change the live store and show in its activity log under this key’s name. Tools that move money or cannot ' +
  'be undone, unless this key may take them alone, do not run at once: they save a request for a person to approve ' +
  `and answer with its id. Check it with ${CHECK}; once approved, it has run and its answer is there. ` +
  'Money is in the currency’s smallest unit (1050 is 10.50).';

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
    @Inject(AgentRequests) private readonly requests: AgentRequests,
    @Inject(AgentCalls) private readonly calls: AgentCalls,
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
    server.server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [...tools.map((action) => asTool(action, agent)), CHECK_TOOL],
    }));
    server.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const input = params.arguments ?? {};
      try {
        if (params.name === CHECK) {
          return await this.recorded(agent, request, { action: CHECK, risk: 'read', params: {} }, async () => ({
            answer: await this.check(agent, input),
          }));
        }
        const action = tools.find((each) => each.name === params.name);
        if (!action) return failed(`There is no tool named ${params.name} for this key.`);
        if (needsApproval(action.risk, agent.withoutApproval)) {
          const asked = { action: action.name, risk: action.risk, params: idsOf(action, input) };
          return await this.recorded(agent, request, asked, () => this.ask(action, agent, input));
        }
        // Sent to the API with the key, where the call is recorded like any other.
        return await this.take(action, agent, input, request);
      } catch (error) {
        if (error instanceof AppError)
          return failed(JSON.stringify({ error: { code: error.code, message: error.message } }));
        throw error;
      }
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

  /**
   * Records a tool call that does not reach the API, as the guard records those that do: a request saved for a person
   * waits, a wrong input failed, and the key's hourly limit refused.
   */
  private async recorded(
    agent: Staff,
    request: CommerceRequest,
    call: { action: string; risk: string; params: Record<string, string> },
    work: () => Promise<{ answer: CallToolResult; agentRequestId?: string }>,
  ): Promise<CallToolResult> {
    const start = performance.now();
    const record = (result: CallResult, status: number | null, code: string | null, agentRequestId?: string) =>
      this.calls.record({
        ...call,
        storeId: agent.storeId,
        keyId: agent.agentKeyId!,
        result,
        status,
        code,
        requestId: request.requestId,
        agentRequestId: agentRequestId ?? null,
        ms: Math.round(performance.now() - start),
      });
    try {
      const { answer, agentRequestId } = await work();
      if (answer.isError) await record('failed', 422, 'BAD_INPUT');
      else if (agentRequestId) await record('waiting', null, null, agentRequestId);
      else await record('done', 200, null);
      return answer;
    } catch (error) {
      if (error instanceof AppError) await record(resultOf(error.status, error.code), error.status, error.code);
      throw error;
    }
  }

  /** Counts a tool call that does not reach the API, so it counts toward the key's hour like the rest. */
  private count(agent: Staff): Promise<void> {
    return this.db.inStore(agent.storeId, (tx) =>
      countCall(tx, { id: agent.agentKeyId!, callsPerHour: agent.callsPerHour! }),
    );
  }

  /** Saves the action for a person to approve, after checking the input the same way the action will. */
  private async ask(
    action: Action,
    agent: Staff,
    input: Record<string, unknown>,
  ): Promise<{ answer: CallToolResult; agentRequestId?: string }> {
    await this.count(agent);
    const filled = fillPath(action, agent.storeId, input);
    if ('bad' in filled) return { answer: failed(`Give ${filled.bad} as an id.`) };
    const query = action.query?.safeParse(input['query'] ?? {});
    if (query && !query.success) return { answer: failed(`The query is not right: ${z.prettifyError(query.error)}`) };
    const body = action.body?.safeParse(input['body'] ?? {});
    if (body && !body.success) return { answer: failed(`The body is not right: ${z.prettifyError(body.error)}`) };
    const saved = await this.requests.ask(agent, action, {
      ...filled,
      query: action.query ? input['query'] : undefined,
      body: input['body'],
    });
    const answer = {
      state: 'waiting',
      requestId: saved.id,
      message:
        `Nothing has been done yet: this ${action.risk === 'money' ? 'moves money' : 'cannot be undone'}, so a person ` +
        `must approve it in the dashboard. Check it with ${CHECK} and this requestId. If nobody answers in ` +
        `${WAITING_DAYS} days it ends.`,
    };
    return { answer: { content: [{ type: 'text', text: JSON.stringify(answer) }] }, agentRequestId: saved.id };
  }

  private async check(agent: Staff, input: Record<string, unknown>): Promise<CallToolResult> {
    await this.count(agent);
    const id = z.uuid().safeParse(input['requestId']);
    if (!id.success) return failed('Give requestId as the id a tool answered with.');
    const found = await this.requests.forAgent(agent, id.data);
    return { content: [{ type: 'text', text: JSON.stringify(found) }] };
  }

  /** Sends the action to the API, as the agent, and gives the agent its answer. */
  private async take(
    action: Action,
    agent: Staff,
    input: Record<string, unknown>,
    request: CommerceRequest,
  ): Promise<CallToolResult> {
    const taken = await takeAction(action, agent.storeId, input, {
      port: request.socket.localPort,
      authorization: request.header('authorization')!,
      // An AI answer can take a while.
      timeoutMs: 130_000,
    });
    if ('bad' in taken) return failed(`Give ${taken.bad} as an id.`);
    if ('late' in taken)
      return failed('The action did not finish in time. Check whether it was done before trying again.');
    if (taken.status >= 200 && taken.status < 300) return { content: [{ type: 'text', text: taken.text || 'Done.' }] };
    return { isError: true, content: [{ type: 'text', text: taken.text }] };
  }
}

const CHECK_TOOL: Tool = {
  name: CHECK,
  title: 'A request waiting for a person',
  description:
    'Where a request for a person’s approval is: waiting, running, done, failed, declined, or ended (nobody answered ' +
    'in time, or the key was stopped). Once done or failed, the action’s answer is in answer.',
  inputSchema: {
    type: 'object',
    properties: { requestId: { type: 'string', format: 'uuid' } },
    required: ['requestId'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
};

function asTool(action: Action, agent: Staff): Tool {
  const waits = needsApproval(action.risk, agent.withoutApproval)
    ? ` ${action.risk === 'money' ? 'Moves money' : 'Cannot be undone'}: it waits for a person's approval, and the ` +
      `answer is a requestId to check with ${CHECK}.`
    : '';
  return {
    name: action.name,
    title: action.summary,
    description: `${action.summary}.${action.permission ? ` Needs the permission ${action.permission}.` : ''}${waits}`,
    inputSchema: actionInput(action) as Tool['inputSchema'],
    annotations: {
      readOnlyHint: action.risk === 'read',
      destructiveHint: action.method === 'DELETE',
      idempotentHint: action.method !== 'POST',
      openWorldHint: false,
    },
  };
}

/** The ids an agent gave for the action's address, as the guard keeps them for a call. */
const idsOf = (action: Action, input: Record<string, unknown>) =>
  Object.fromEntries(action.params.map((name) => [name, String(input[name] ?? '').slice(0, 100)]));

const failed = (message: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: message }] });

function notAllowed(response: Response): void {
  response
    .status(405)
    .set('allow', 'POST')
    .json({ error: { code: 'POST_ONLY', message: 'Send MCP calls to this address with POST.' } });
}
