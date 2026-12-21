# Agents

An AI agent, such as Claude or ChatGPT, can work in a store the way a member of staff does: it reads and changes what
its role allows, and everything it changes shows in Activity under its own name. It connects to one address with one
key, and uses MCP, which most agents speak.

## Connecting an agent

1. In the dashboard, open **Agents** and choose **Make a key**. Give it a name ("Claude, stock"), one of the store's roles
   and how long it works: 7, 30 or 90 days, or a year.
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
- the action only reads or changes data (`risk: 'read'` or `'change'`);
- the action is not for people only.

Actions that move money (`'money'`) or cannot be undone (`'final'`), such as moving an order on, wait for a person's
approval. Until approvals exist (4.4 in the plan) they are refused with `NEEDS_APPROVAL`, and not offered at all.

People-only actions are never for agents, even with approval: making agent keys, adding people and changing roles,
adding a website (its answer has the website's key) and connecting a service on its own server (its answer has the
signing key). They answer `PEOPLE_ONLY`.

A key works only in its own store. A key of another store, a stopped or ended key and a made-up one all get the same
answer: `401 AGENT_KEY_NOT_ACCEPTED`.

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

| `risk`     | Means                                         | Agents                   |
| ---------- | --------------------------------------------- | ------------------------ |
| `'read'`   | Only reads                                    | Free, within the role    |
| `'change'` | Changes data, and the change can be put back  | Within the role          |
| `'money'`  | Moves money                                   | Need a person's approval |
| `'final'`  | Cannot be undone, such as deleting or sending | Need a person's approval |

Add `peopleOnly: true` when the answer holds a key or password, or the action changes who has access.

The tool's name comes from the method and the address: `PATCH stores/:storeId/products/:id` is `patch_products_by_id`.
Its input is the address's blanks (`id`), then `query` and `body` as the endpoint takes them.
