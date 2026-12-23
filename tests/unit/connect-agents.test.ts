import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AGENTS,
  connectSteps,
  KEY_PLACEHOLDER,
  SECRET,
  serverName,
  SIGNS_IN,
} from '../../apps/dashboard/src/app/connect.js';
import { claudeRequest } from '../../examples/agents/ask-claude.js';
import { openAiRequest } from '../../examples/agents/ask-openai.js';

const address = 'https://api.example.com/v1/stores/0190-demo/mcp';
const key = `ak_${'k'.repeat(43)}`;

/** Lines without their indent, as the guide nests some steps' code in a list. */
const flat = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .join('\n');

describe('connecting an agent', () => {
  it('names the store in the letters every agent accepts', () => {
    expect(serverName('cedar-and-salt')).toBe('cedar-and-salt');
    expect(serverName('Cedar & Salt')).toBe('cedar-salt');
    expect(serverName('متجر')).toBe('store');
  });

  it('gives each agent the address, and the key once it is made, kept out of shared settings files', () => {
    for (const agent of AGENTS.filter((each) => !SIGNS_IN.includes(each))) {
      const steps = connectSteps(agent, { address, name: 'cedar', key });
      const all = steps.map((step) => step.code).join('\n');
      expect(all, agent).toContain(address);
      expect(all, agent).toContain(key);
      expect(all, agent).not.toContain(KEY_PLACEHOLDER);
      for (const step of steps) {
        expect(step.note.en, agent).not.toBe('');
        expect(step.note.ar, agent).not.toBe('');
        // Only a terminal command carries the key itself; files and code read it from the environment.
        if (step.code.includes(key)) expect(step.code, agent).toMatch(/^(export |claude mcp add )/);
        if (step.code.startsWith('{')) expect(() => JSON.parse(step.code) as unknown, agent).not.toThrow();
      }
      if (steps.length > 1) expect(all, agent).toContain(SECRET);
    }
    const cursor = JSON.parse(connectSteps('cursor', { address, name: 'cedar' })[1]!.code) as {
      mcpServers: Record<string, { url: string; headers: Record<string, string> }>;
    };
    expect(cursor.mcpServers['cedar']).toEqual({
      url: address,
      headers: { Authorization: `Bearer \${env:${SECRET}}` },
    });
  });

  it('gives the agents that sign in only the address: a person allows them, and no key is passed around', () => {
    for (const agent of SIGNS_IN) {
      const steps = connectSteps(agent, { address, name: 'cedar', key });
      expect(steps.map((step) => step.code)).toEqual([address]);
      expect(steps[0]!.note.en).toContain('no key is needed');
      expect(steps[0]!.note.ar).not.toBe('');
    }
  });

  it('shows where the key goes until one is made', () => {
    const [command] = connectSteps('claude-code', { address, name: 'cedar' });
    expect(command!.code).toBe(
      `claude mcp add --transport http cedar ${address} --header "Authorization: Bearer ${KEY_PLACEHOLDER}"`,
    );
  });

  it('matches the guide word for word', () => {
    const guide = flat(readFileSync(new URL('../../docs/connect-agents.md', import.meta.url), 'utf8'));
    for (const agent of AGENTS) {
      for (const step of connectSteps(agent, { address: 'https://<api>/v1/stores/<store id>/mcp', name: 'store' })) {
        expect(guide, `${agent}: ${step.code}`).toContain(flat(step.code));
        expect(guide, agent).toContain(step.note.en);
      }
    }
  });
});

describe('the examples that ask a model', () => {
  const ask = {
    question: 'Which orders are waiting?',
    address,
    key,
    name: 'cedar',
    model: 'a-model',
    tools: ['get_orders', 'get_products'],
  };

  it('offer Claude only the tools given, with the key as the MCP server’s token', () => {
    const request = claudeRequest(ask);
    expect(request.mcp_servers).toEqual([{ type: 'url', name: 'cedar', url: address, authorization_token: key }]);
    expect(request.tools).toEqual([
      {
        type: 'mcp_toolset',
        mcp_server_name: 'cedar',
        default_config: { enabled: false },
        configs: { get_orders: { enabled: true }, get_products: { enabled: true } },
      },
    ]);
    expect(request.messages).toEqual([{ role: 'user', content: ask.question }]);
  });

  it('offer an OpenAI model only the tools given, with the key as the authorization', () => {
    const request = openAiRequest(ask);
    expect(request.tools).toEqual([
      {
        type: 'mcp',
        server_label: 'cedar',
        server_url: address,
        authorization: key,
        allowed_tools: ['get_orders', 'get_products'],
        require_approval: 'never',
      },
    ]);
    expect(request.input).toBe(ask.question);
  });
});
