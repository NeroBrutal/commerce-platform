# Making a module

```sh
npm run new:module -- loyalty "Loyalty" "الولاء"
```

This makes a module that already works: one table, two endpoints, two permissions, one setting and a screen, in English
and Arabic.
Nothing outside its folder changes. Change it from there.

```
modules/loyalty/
  module.ts        its name, business area, permissions, and what it requires
  public.ts        what other modules may use
  server/          tables, services and endpoints
  dashboard/       its screens (index.tsx is the start)
  migrations/      SQL for its tables, run in name order
```

`npm test` checks the rules below that a computer can check.

## Tables

- Write a new SQL file for every change (`002_points.sql`). A file that has already run cannot be edited: the setup stops
  and says so.
- Every table needs `store_id uuid NOT NULL REFERENCES stores (id)`. The setup locks each one so that a store only ever
  sees its own rows, and stops when a table has no `store_id`.
- Describe the table for the code in `server/tables.ts`, with `id()`, `storeId()`, `money()` and `createdAt()` from
  `@commerce/core`.
- Money is a whole number of the smallest unit: 8900 is AED 89.00.

## Endpoints

One `@Endpoint` on each route says who may use it, what it takes and what it returns:

```ts
@Post()
@Endpoint({
  summary: 'Add points',
  access: { permission: 'loyalty.edit' },
  risk: 'change',
  body: pointsInput,
  returns: pointsView,
  status: 201,
})
add(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof pointsInput>) {
  return this.service.add(staff, input);
}
```

- A route without it does not work. What is not in `returns` is never sent. The API docs are made from it.
- `access` is a permission, `'store-member'`, `'website'` (with the website's key) or `'public'`.
- A staff endpoint (a permission or `'store-member'`) is also an action agents can be given, so it says how careful to
  be with it: `risk` is `'read'`, `'change'`, `'money'` or `'final'`. The API does not start without it. See
  [agents.md](agents.md).
- Read and write inside `this.db.inStore(staff.storeId, async (tx) => …)`.
- After a change, call `audit(tx, staff, { … })` in the same transaction.
- Classes name what they need with `@Inject(Service)`.

## Screens

`dashboard/index.tsx` exports `defineDashboard({ screens, home, activity, media, corner })`:

- `screens`: each has a `path`, `label`, `icon`, `permission` and `component`. The menu puts them under the module's
  business area.
- `home`: a part of the store's home page, often the module's figures and main chart. See
  [figures.md](figures.md).
- `activity`: what your audit actions mean, in both languages.
- `media`: where your uses of library pictures are shown (`link(subject)`) and what their places are called. See
  [files.md](files.md).
- `corner`: something shown in a corner of every screen while the app is on, for people with its `permission`, such as
  the AI app's assistant bubble. It is given the screens this person can open.

Use the parts in `@commerce/ui` (`Page`, `Panel`, `List`, `Form`, `Field`, `Dialog`…). They bring loading, empty and error
states, light and dark, phones, and right-to-left. `useDashboard()` gives the store, `say(text)`, `money()`, `date()`,
`can(permission)` and `at(path)` for API addresses. Hiding a button is for convenience only; the API decides.

Every text has English and Arabic. Leaving one out does not compile.

## Settings

Declare what a store can set in `module.ts`. The dashboard makes the form from it (Apps, then the app's Settings), the
API checks every save against it, and each change goes into the activity log.

```ts
settings: {
  fields: [
    {
      key: 'firstNumber',
      kind: 'number',
      whole: true,
      min: 1,
      default: 1001,
      label: { en: 'First order number', ar: 'رقم أول طلب' },
    },
  ],
},
```

- Kinds: `text`, `number`, `money` (the smallest unit of the store's currency), `yes-no`, `choice` (with `options`)
  and `secret`. A secret is stored encrypted and never sent back: the dashboard only shows that it is set.
- `required: true` means it must have a value before saving. `permission` names who may change them; it is
  `store.edit` when left out.
- Read them inside a store's transaction: inject `ModuleSettings` from `@commerce/core`, then
  `const { firstNumber } = await this.settings.of(tx, 'sales')`. Defaults are filled in. Read only your own.

## Outside services

A payment gateway, a courier or a message service is a **service** a module brings, in its `connectors` list. Each kind
has a fixed shape in `packages/core/src/connectors/contracts.ts`:

| Kind        | What it does                                                                     |
| ----------- | -------------------------------------------------------------------------------- |
| `payment`   | starts a payment on the service's own page, its status, refunds, signed webhooks |
| `courier`   | delivery prices for a shipment, and where a parcel is                            |
| `messaging` | sends an email, SMS or WhatsApp message; with `files: true`, with files attached |

A fourth kind, `storage` (a bucket of the store's own for its files), is offered by the platform only, never by a module:
see [files.md](files.md#a-stores-own-bucket).

A service declares the settings it needs (its keys) the same way as a module, and may `check` them: a key the service
refuses is never saved. Staff set it up and switch it on under **Services**, and put the ones in use in order.

Code that needs one never names it, and never holds its keys:

```ts
const [pay] = await this.connectors.use(storeId, 'payment', { country: 'AE', currency: 'AED' });
const { redirectUrl } = await pay!.start({ reference: '1042', amount, returnUrl, idempotencyKey });
```

`use` gives the store's switched-on services of that kind that are set up and work there, in the store's order, each
with its settings already in place. `modules/test-services` has one of each kind, to copy from.

### A store's own services

Some services are not one company but a form a store fills in: its own delivery prices, cash on delivery. A module
offers these as `templates`, written exactly like a service. A store adds one under **Services → Add your own**, as
many times as it needs, each with its own name and settings; it can rename and remove them, and they work everywhere
a service does. `modules/own-services` has two: `delivery-prices` and `pay-offline`.

Settings can be a `list` of rows, each with `columns` of the simple kinds (text, number, money, yes-no, choice and
`country`), such as prices by country, city and weight.

### A service on its own server

A developer can also offer a service without writing a module: their server answers the platform's signed calls, and a
store connects it by its address. See [remote-services.md](remote-services.md).

### A service with an API, without code

Staff can connect any service that has an API themselves: for each step, the request to send and where the answer's
values are, each tried with a Test button. See [api-services.md](api-services.md).

## Working with other modules

- List a module in `requires`, then import from its `public.ts`. Nothing else in its folder is yours.
- To react to something, subscribe to its event in `module.ts`. The worker runs it, again if it fails, so handling the same
  event twice must give the same result. `modules/sales/module.ts` has examples.
- List your own events people may act on in `announces`, each with a name ("When an order is placed"): a routine can
  then start when one happens ([agents.md](agents.md#routines)). Events carry ids only, never personal details.
- A module that needs rows in a store before it can be used makes them in `setUp(tx)`. It runs inside the store when
  the app is switched on, and when a store starts with it on, after the modules it requires. Switching the app off and
  on again runs it again, so it leaves alone what is there: the accounting app makes the store's chart of accounts only
  once.
- Work that comes round again, across every store, is a `task`: the worker starts it every `seconds`, never while the
  last start is still going. Several workers may run it at once, so it claims each piece of work in its store, checking
  it is still to do, before doing it. `modules/ai/server/routine-runner.ts` is one.

## Using AI

The `ai` module holds the store's own Anthropic or OpenAI key, pasted once in the dashboard. Require `ai`, inject
`AiService` from `../ai/public.js`, and call `ask`. Your module never sees the key.

Your module's staff endpoints are also what the dashboard's assistant and routines use ([agents.md](agents.md)): it reads with
them and proposes changes with them. A clear `summary` (its first sentence titles the proposal card), good list filters
and the right `risk` help it; mark an action `peopleOnly` if the assistant must never offer it.

## Business areas

`sales`, `products`, `customers`, `marketing`, `operations`, `finance`, `people`, `service`, `tools`.
