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
   as `Authorization: Bearer <key>`. Under **Connect an agent**, the screen shows how for Claude Code, Cursor, VS Code,
   Codex, the Claude and OpenAI APIs and curl, with the store's address filled in, and the key too right after it is
   made. [connect-agents.md](connect-agents.md) has the same steps, what to check when an agent does not connect, and
   example programs in `examples/agents`.

**Stop key** ends it at once, for good. A key also stops on its end date. Its past activity stays.

## Signing in (OAuth)

Claude (on the web, the desktop and the phone) and ChatGPT add an MCP server by its address alone and sign in, rather
than take a key. The platform signs them in itself, as the MCP authorization spec asks (OAuth 2.1), and what they get
is an agent key like any other: one store, one role, approvals, calls an hour, its name in Activity.

1. The person adds the store's MCP address in the app. The address answers `401` with
   `WWW-Authenticate: Bearer resource_metadata="<api>/.well-known/oauth-protected-resource/v1/stores/<store id>/mcp"`,
   which names the API as the place to sign in (`/.well-known/oauth-authorization-server`).
2. The app makes itself known: by the https address of its own description (a client ID metadata document, which the
   platform reads and which must name itself), or by registering at `/oauth/register`. Registering is open, as these
   apps expect: a registration holds only a name and the addresses to send people back to, and gets nothing in a store
   by itself. One never used is forgotten after a day.
3. The app sends the person to `/oauth/authorize`, which checks the app and the address to send them back to (https,
   or this computer for an app running on it, whatever its port) and passes them to the dashboard's **Connect an app**
   page, `/<store>/agents/allow`. A wrong app or address is never sent back to: the page says what is wrong instead.
4. The page shows the app, where it sends the person back to (with a warning when that is this computer) and how it is
   known. Someone who may manage agents (`agents.edit`) chooses a role that allows no more than their own and how long
   it works (90 days unless chosen), and allows it. That makes an agent key named "<app> · <person>", with no key of
   its own to copy, and a one-time code for the app. **Cancel** sends the app a refusal.
5. The app trades the code at `/oauth/token`, proving with PKCE (S256) that it started the sign-in, for an access token
   that works for an hour and a refresh token. Each refresh token works once and brings the next pair; none works past
   the key's end.

The tokens work like the key, for the store they were given in only (each carries its store, and is looked for there
alone), and the platform keeps only their hashes. A code or refresh token used twice may have been stolen, so the key
stops at once. So does **Stop key**, and the app signing out (`/oauth/revoke`). Keys made by signing in never skip a
person's approval. Each answer to the app names who answered (`iss`, RFC 9207), and tokens are issued for the store's
MCP address only (`resource`, RFC 8707).

These addresses are at the API's root, outside `/v1`, where apps look for them. `DASHBOARD_URL` tells the API where to
send people to allow an app.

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

## The assistant in the dashboard

With the AI app on and an AI account connected, a bubble sits in the corner of every screen for people whose role has
`ai.use`. Ask it about the store in plain words ("which products are low on stock?") and it looks things up with the
same actions an agent uses, showing each step as it goes, then answers with lists, tables and links to the records it
names. Ask it to do something ("put the brass lamp at 120") and it proposes the change for you to confirm.

- **It works as you.** Each look-up is sent to the API with the asking person's own sign-in, so it sees only what their
  role sees, in this store only. It is offered the actions their role allows in apps that are on, and never people-only
  actions (members, keys, websites), uploads, or the AI app's own.
- **It only proposes.** Reading actions (`risk: 'read'`, `GET`) it runs. Any other action it only proposes: the server
  checks the ids, query and body the way the action would, and the person sees a card with what it does, a link to the
  record and every value that will be sent, with **Confirm** and **Cancel**. Nothing is done until they press Confirm;
  the AI is told so. A proposal that does not pass the check is never shown; the AI is told what is wrong.
- **Confirm is the person doing it.** The dashboard sends exactly what the card shows, with the person's own sign-in,
  through the same gate as any change, and the header `x-through: assistant`. The card then says it is done, or why it
  failed, and the AI hears the outcome with the next question. In Activity the change is the person's, marked "through
  the assistant". The mark is only for people; an agent's key cannot carry it.
- **It answers numbers with charts.** A question about how much, how many, or what did best over a period ("what sold
  best in Dubai last month?") is answered with a chart: see [assistant-charts.md](assistant-charts.md). The AI only
  names a report view; the store works out every number with the person's own sign-in.
- **Money and final actions are marked.** Their card is red and says "Moves money" or "Cannot be undone", and Confirm
  works only once the person ticks "I checked this, and want it done".
- **It stops.** At most 8 rounds of look-ups and about 45 seconds, then it must answer with what it has; a whole answer
  ends after 2 minutes. At most 5 proposals in one answer. Each look-up's answer is cut to 24,000 characters before the
  AI sees it.
- **Nothing is kept.** The conversation lives in the browser tab and is sent with each question; the server keeps no
  copy, and no proposal waits on the server. A proposal not confirmed before the page is reloaded expires. The store's
  AI account is billed for what it uses.

It is `POST /v1/stores/<store id>/ai/assistant`, for people only, and answers one JSON line per step, then the answer:
`{"type":"step",…}`, `{"type":"proposal","id":…,"action":…,"summary":…,"risk":…,"method":…,"path":…,"query":…,"body":…}`,
`{"type":"chart",…}` (see [assistant-charts.md](assistant-charts.md)), `{"type":"answer","text":…}` or `{"type":"error","code":…,"message":…}`.

## Routines

A routine is an instruction the AI carries out on its own, in plain words ("every morning at 8, list the orders not
shipped yet"), set up under **Routines**. It runs on a schedule (every hour at a minute, every day at a time, or at a
time on chosen weekdays, in the routine's own time zone) or when something happens in the store (an order is placed,
an order's status changes, a product is added or changed: whatever the apps that are on announce). **Run now** tries it
at once, even while it is paused.

- **It is an agent.** Each routine gets its own agent key, named "_name_ (routine)", with the role chosen for it, and
  works through the store's MCP address with that key exactly as an outside agent does: the same tools, the role's
  limits, money and final actions saved for a person under **Agents → Waiting**, every call under **Agents → Calls**,
  every change in Activity under its name. Nobody gives a routine a role that allows more than their own. The key lasts a
  year; a new role, or saving a routine whose key was stopped or has ended, gives it a new key and stops the old one.
  Stopping the key under Agents stops the routine; removing the routine stops the key.
- **Who sets them up.** The permission `ai.routines`. A routine works with a key of its own, and who has access is the
  owner's to decide, so the built-in Manager does not have it: the owner adds it to the roles they choose.
- **When it runs.** The worker looks every few seconds. Events gather in one run for 15 seconds, and a routine starts at
  most once a minute, so a busy hour is a few runs, not hundreds; the run is told the ids of up to 20 of them and how
  many there were. What the routine's own key did never starts it again, so it cannot set itself off.
- **Limits.** One run at a time a routine, three at once on each worker. A run has at most 8 rounds of tools and must
  answer within 90 seconds; it is stopped at 2 minutes. At most 10 routines in a store and 48 runs a routine in 24
  hours: the store's AI account pays for each run. Paused, it does not run on its schedule or on events.
- **What it did.** Each run keeps why it ran, the tools it used in order, and its report (or why it failed), for 90
  days. The report is the AI's; what the routine changed stays in Activity.

The endpoints are under `/v1/stores/<store id>/ai/routines`, for people only, with the permission `ai.routines`: list
and make (`GET`, `POST`), change or pause (`PUT /<id>`), remove (`DELETE /<id>`), run now (`POST /<id>/run`), its runs
(`GET /<id>/runs`) and one run (`GET /runs/<run id>`).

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

## What agents did

**Agents → Calls** lists every call made with the store's keys in the last 90 days, newest first: when, which key,
which action, how it ended, and how long it took. It can be narrowed to one key, one result and the last day, week,
month or 90 days. Each key in **Keys** shows its calls in the last 24 hours, which opens its calls.

A call ends one of four ways:

- **Done**: the action ran. A change leads to exactly what it changed in Activity (`GET /activity?request=<id>`); a run
  a person approved leads to its request under **Decided**.
- **Refused** before it ran: its role does not allow it (`FORBIDDEN`), only a person can do it (`PEOPLE_ONLY`), it
  needs a person's approval and was called directly rather than through MCP (`NEEDS_APPROVAL`), its app is off
  (`APP_IS_OFF`), or the key made its calls for the hour (`TOO_MANY_CALLS`).
- **Failed**: it ran and did not succeed, such as a wrong input or a record that is not there, with the error's code.
- **Waiting**: it moves money or cannot be undone, so a request was saved for a person (see Approvals).

Only the action and the ids in its address are kept, never what was sent or answered, so no customer's details end up
here. A call with a made-up key, or another store's, belongs to no key and is not kept. The API can add calls and read
them, never change or remove them; the worker forgets calls older than 90 days. What a call changed stays in Activity.

`GET /v1/stores/<store id>/agents/calls` (permission `agents.edit`), with `key`, `result`, `from`, `to`, `limit` and
`after`.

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
