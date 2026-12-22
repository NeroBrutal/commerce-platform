# Agents

An AI agent, such as Claude or ChatGPT, can work in a store the way a member of staff does: it reads and changes what
its role allows, and everything it changes shows in Activity under its own name. It connects to one address with one
key, and uses MCP, which most agents speak.

## Connecting an agent

1. In the dashboard, open **Agents** and choose **Make a key**. Give it a name ("Claude, stock"), one of the store's roles,
   how long it works (7, 30 or 90 days, or a year) and how many calls it may make in an hour (600 unless you change
   it, from 10 to 10,000).
2. Copy the key. It is shown only this once, and the platform keeps only its hash.
3. Give the agent the **MCP address** shown on the screen (`https://<api>/v1/stores/<store id>/mcp`) and the key, sent
   as `Authorization: Bearer <key>`. For example, in Claude Code:

   ```sh
   claude mcp add --transport http store https://<api>/v1/stores/<store id>/mcp --header "Authorization: Bearer ak_…"
   ```

**Stop key** ends it at once, for good. A key also stops on its end date. Its past activity stays.

## What an agent may do

Every staff endpoint of the platform and of every module is an action, and the actions are the agent's tools: one
endpoint, one tool, with the same description and input. An agent is offered an action when all of these hold:

- the key's role has the action's permission (a role change applies at once);
- the action's app is switched on in the store;
- the action is not for people only.

Reading is free and changing follows the role. Actions that move money (`'money'`) or cannot be undone (`'final'`), such
as moving an order on, are offered too, but wait for a person: see below.

People-only actions are never for agents, even with approval: making agent keys, adding people and changing roles,
adding a website (its answer has the website's key) and connecting a service on its own server (its answer has the
signing key). They answer `PEOPLE_ONLY`.

A key works only in its own store. A key of another store, a stopped or ended key and a made-up one all get the same
answer: `401 AGENT_KEY_NOT_ACCEPTED`.

## Approvals

When an agent calls a tool that moves money or cannot be undone, nothing is done yet. The platform saves a request with
exactly what was asked (the action, its ids, query and body, checked against the action's schema first) and answers:

```json
{ "state": "waiting", "requestId": "…", "message": "Nothing has been done yet: …" }
```

The agent checks it with the `get_approval` tool. A request is `waiting`, then `running` and `done` or `failed`, or
`declined`, or `ended` when nobody answered in 7 days or its key was stopped. Once it has run, `answer` is the action's
answer, as the agent would have had it. A key sees only its own requests.

A person decides under **Agents → Waiting**. They need the permission `agents.approve` (the built-in Manager has it), and
the action's own permission too: nobody approves what they could not do themselves. **Approve** runs the action once,
at once, as the agent, through the same gate as any call, with a one-time token that works only for that address and
method. Pressing it twice, or two people at once, runs it once; the second is told it was already decided. If the action
no longer works (the order moved on meanwhile), the request fails with the reason.

In Activity: the agent asked, the person approved or declined, and the change itself is under the agent's name, marked
"approved by" the person.

A store can let a key skip approval when it is made: **Move money** and **Do what cannot be undone**, both off unless
chosen, and only by someone with `agents.approve`. Outside the MCP address, on the REST API, such actions answer
`403 NEEDS_APPROVAL` unless the key may skip it.

## Calls an hour

Each key may make its number of calls in a clock hour, counted in the database so every API instance agrees. Past it,
calls answer `429 TOO_MANY_CALLS` until the next hour; refused calls do not count. A tool call counts once; asking the
MCP address which tools there are does not count.

## How a call is checked

The MCP address keeps nothing between calls. A tool call is sent to the API itself, with the same key, so it passes the
same gate as the dashboard's calls: the key and its store, the role, the app being on, the risk, the input's schema, and
what the answer may contain. The key works on the REST API too, with the same rules.

## Marking an endpoint

Each staff endpoint says how careful to be with it. The API does not start while one has no mark:

```ts
@Endpoint({
  summary: 'Refund an order',
  access: { permission: 'orders.refund' },
  risk: 'money',
  body: refundInput,
  returns: orderView,
})
```

| `risk`     | Means                                         | Agents                       |
| ---------- | --------------------------------------------- | ---------------------------- |
| `'read'`   | Only reads                                    | Free, within the role        |
| `'change'` | Changes data, and the change can be put back  | Within the role              |
| `'money'`  | Moves money                                   | Wait for a person's approval |
| `'final'`  | Cannot be undone, such as deleting or sending | Wait for a person's approval |

Add `peopleOnly: true` when the answer holds a key or password, or the action changes who has access.

The tool's name comes from the method and the address: `PATCH stores/:storeId/products/:id` is `patch_products_by_id`.
Its input is the address's blanks (`id`), then `query` and `body` as the endpoint takes them.
