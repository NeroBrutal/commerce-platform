# Connecting an agent

An agent works in a store through the store's **MCP address** with one **key**, as [agents.md](agents.md) explains.
This page shows how to connect the common agents. The **Agents** screen in the dashboard shows the same steps with the
store's own address filled in, and the key as well right after it is made: choose the agent and copy.

You need:

- **The MCP address.** It is on the Agents screen, and looks like `https://<api>/v1/stores/<store id>/mcp`.
- **A key**, for every agent but Claude and ChatGPT, which sign in instead. On the Agents screen, choose **Make a key**. Give it the role that fits the work: **Viewer** for an agent
  that only answers questions, or a role of your own with just the permissions it needs. The key is shown once.

Every guide below keeps the key in one environment variable, `STORE_AGENT_SECRET`, rather than in a settings file that
may be shared or checked in. (Cursor does not fill in variables whose names end in `_KEY` or `_TOKEN`, so the name ends
in `_SECRET`.) The examples call the store `store`; the dashboard uses the store's handle, so several stores can be
connected side by side.

## Claude

In Claude, on the web, the desktop app or the phone app, add a custom connector with this address. Claude sends you here to sign in and choose the role it may have: no key is needed. The address must be public, as Claude reaches it from Anthropic’s servers.

```text
https://<api>/v1/stores/<store id>/mcp
```

Claude opens the dashboard's **Connect an app** page. Sign in, choose the role Claude may have and how long it may
work, and choose **Allow**. Claude is then an agent like one with a key: it shows under **Agents → Keys** as
"Claude · <your name>", and **Stop key** there cuts it off at once. Only people who may manage agents can allow it,
with a role that allows no more than their own.

## ChatGPT

In ChatGPT, add this address as a custom MCP connector that signs in with OAuth. ChatGPT sends you here to sign in and choose the role it may have: no key is needed. The address must be public, as ChatGPT reaches it from OpenAI’s servers.

```text
https://<api>/v1/stores/<store id>/mcp
```

The same **Connect an app** page follows, as for Claude. [agents.md](agents.md#signing-in-oauth) explains how the
sign-in works.

## Claude Code

Run this in a terminal, in your project’s folder. Add `--scope user` to have the store in every project.

```sh
claude mcp add --transport http store https://<api>/v1/stores/<store id>/mcp --header "Authorization: Bearer ak_…"
```

Check it with `claude mcp list`, or `/mcp` inside Claude Code.

## Cursor

1. Keep the key in your environment, for example in `~/.zshrc`, then open Cursor again so it sees it.

   ```sh
   export STORE_AGENT_SECRET="ak_…"
   ```

2. Add this to `~/.cursor/mcp.json` for every project, or to `.cursor/mcp.json` in one project.

   ```json
   {
     "mcpServers": {
       "store": {
         "url": "https://<api>/v1/stores/<store id>/mcp",
         "headers": {
           "Authorization": "Bearer ${env:STORE_AGENT_SECRET}"
         }
       }
     }
   }
   ```

## VS Code (GitHub Copilot)

1. Keep the key in your environment, for example in `~/.zshrc`, then open VS Code again so it sees it.

   ```sh
   export STORE_AGENT_SECRET="ak_…"
   ```

2. Add this to `~/.copilot/mcp-config.json`, then choose the store’s tools in Copilot’s agent mode.

   ```json
   {
     "mcpServers": {
       "store": {
         "type": "http",
         "url": "https://<api>/v1/stores/<store id>/mcp",
         "headers": {
           "Authorization": "Bearer ${STORE_AGENT_SECRET}"
         },
         "tools": ["*"]
       }
     }
   }
   ```

VS Code's older `.vscode/mcp.json` format is being retired, so this uses Copilot's own file.

## Codex

1. Keep the key in your environment, for example in `~/.zshrc`, then open Codex again so it sees it.

   ```sh
   export STORE_AGENT_SECRET="ak_…"
   ```

2. Add this to `~/.codex/config.toml`.

   ```toml
   [mcp_servers.store]
   url = "https://<api>/v1/stores/<store id>/mcp"
   bearer_token_env_var = "STORE_AGENT_SECRET"
   ```

## Claude API

For your own app or script, with Anthropic's MCP connector. A store running on your own computer cannot be reached this
way.

1. Keep the key in the environment where your code runs, never in the code itself.

   ```sh
   export STORE_AGENT_SECRET="ak_…"
   ```

2. In your code, with the Anthropic SDK. Claude calls the store from Anthropic’s servers, so the address must be public.

   ```ts
   import Anthropic from '@anthropic-ai/sdk';

   const answer = await new Anthropic().beta.messages.create({
     model: 'claude-opus-5-5',
     max_tokens: 4000,
     betas: ['mcp-client-2026-11-21'],
     mcp_servers: [
       {
         type: 'url',
         name: 'store',
         url: 'https://<api>/v1/stores/<store id>/mcp',
         authorization_token: process.env.STORE_AGENT_SECRET,
       },
     ],
     tools: [{ type: 'mcp_toolset', mcp_server_name: 'store' }],
     messages: [{ role: 'user', content: 'Which orders are waiting to be sent?' }],
   });
   for (const block of answer.content) if (block.type === 'text') console.log(block.text);
   ```

Claude may use every tool the key's role allows. To offer only some, turn the toolset off by default and name the ones
it may use, as `examples/agents/ask-claude.ts` does: it offers only the tools that read, so a question never changes
the store.

## OpenAI API

For your own app or script, with the Responses API's MCP tool. As with Claude, a store running on your own computer
cannot be reached this way.

1. Keep the key in the environment where your code runs, never in the code itself.

   ```sh
   export STORE_AGENT_SECRET="ak_…"
   ```

2. In your code, with the OpenAI SDK. The model calls the store from OpenAI’s servers, so the address must be public.

   ```ts
   import OpenAI from 'openai';

   const answer = await new OpenAI().responses.create({
     model: process.env.OPENAI_MODEL!,
     tools: [
       {
         type: 'mcp',
         server_label: 'store',
         server_url: 'https://<api>/v1/stores/<store id>/mcp',
         authorization: process.env.STORE_AGENT_SECRET,
         require_approval: 'never',
       },
     ],
     input: 'Which orders are waiting to be sent?',
   });
   console.log(answer.output_text);
   ```

`require_approval: 'never'` lets the model use the tools without asking you on each call: the key's role, and the
store's own approvals for money and changes that cannot be undone, still apply. `allowed_tools` narrows the list, as
`examples/agents/ask-openai.ts` does.

## Any other agent

An agent that speaks MCP over streamable HTTP connects with the address and an `Authorization: Bearer` header. The
address keeps nothing between calls, so a plain JSON-RPC request works without opening a session first:

1. Keep the key in the environment where your code runs, never in the code itself.

   ```sh
   export STORE_AGENT_SECRET="ak_…"
   ```

2. Any agent or code that speaks MCP over HTTP works the same way. This lists the tools the key may use.

   ```sh
   curl https://<api>/v1/stores/<store id>/mcp \
     -H "Authorization: Bearer $STORE_AGENT_SECRET" \
     -H "Content-Type: application/json" \
     -H "Accept: application/json, text/event-stream" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```

To call a tool, send `tools/call` with `{"name": "get_products", "arguments": {"query": {"limit": 5}}}` as `params`.
From code, use the MCP SDK as `examples/agents/store.ts` does.

## Claude.ai and ChatGPT

The Claude.ai and ChatGPT websites and apps connect only to servers that sign in with OAuth, and cannot send a key. The
platform does not offer OAuth sign-in for agents yet, so they cannot connect for now. Every agent above can, and so
can the Claude and OpenAI APIs behind an app of your own.

## Check that it works

1. Ask the agent which tools it has for the store. It lists one tool for each action the key's role allows, in the
   apps the store has switched on, and `get_approval`.
2. Ask it something that only reads, such as "which products are low on stock?".
3. In the dashboard, open **Agents → Calls**: each call shows there under the key's name, and each change in
   **Activity**.

From a terminal, `examples/agents/tools.sh` and `node examples/agents/store.ts` do the first step without an agent.

## When it does not connect

| What you see                                      | Why                                                                                                                                                                                                               |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401`                                             | The key is wrong, stopped, or past its end date, or the header did not reach the API. Some apps send a variable's name instead of its value when the app cannot see the variable: set it, and open the app again. |
| The agent has no tools, or fewer than expected    | The key's role does not allow them, or their app is off in the store. Tools that only people may use, such as making keys, are never offered.                                                                     |
| `There is no tool named …`                        | The agent asked for a tool its key no longer has: its role changed, or the app was switched off. Reconnect so it reads the list again.                                                                            |
| An answer with a `requestId`                      | The action moves money or cannot be undone, so it waits for a person to approve it in **Agents**. The agent checks it with `get_approval`.                                                                        |
| `429 TOO_MANY_CALLS`                              | The key used its calls for this hour. It works again at the start of the next hour.                                                                                                                               |
| The Claude or OpenAI API cannot reach the address | The address is not public, or not `https`.                                                                                                                                                                        |

## Examples

[`examples/agents`](../examples/agents) has small programs to start from. Each reads the address from
`STORE_MCP_ADDRESS` and the key from `STORE_AGENT_SECRET`. Run `npm install` in that folder first.

| File            | What it does                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| `tools.sh`      | Lists the key's tools with curl.                                                                              |
| `store.ts`      | Lists the tools, marking those that read, or calls one: `node store.ts get_products '{"query":{"limit":5}}'`. |
| `ask-claude.ts` | Asks Claude a question about the store, offering only the tools that read (needs `ANTHROPIC_API_KEY`).        |
| `ask-openai.ts` | The same with an OpenAI model (needs `OPENAI_API_KEY` and `OPENAI_MODEL`).                                    |
