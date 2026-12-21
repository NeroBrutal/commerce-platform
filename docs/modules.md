# Making a module

```sh
npm run new:module -- loyalty "Loyalty" "الولاء"
```

This makes a module that already works: one table, two endpoints, two permissions and a screen, in English and Arabic.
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
- Read and write inside `this.db.inStore(staff.storeId, async (tx) => …)`.
- After a change, call `audit(tx, staff, { … })` in the same transaction.
- Classes name what they need with `@Inject(Service)`.

## Screens

`dashboard/index.tsx` exports `defineDashboard({ screens, home, activity })`:

- `screens`: each has a `path`, `label`, `icon`, `permission` and `component`. The menu puts them under the module's
  business area.
- `home`: a part of the store's home page.
- `activity`: what your audit actions mean, in both languages.

Use the parts in `@commerce/ui` (`Page`, `Panel`, `List`, `Form`, `Field`, `Dialog`…). They bring loading, empty and error
states, light and dark, phones, and right-to-left. `useDashboard()` gives the store, `say(text)`, `money()`, `date()`,
`can(permission)` and `at(path)` for API addresses. Hiding a button is for convenience only; the API decides.

Every text has English and Arabic. Leaving one out does not compile.

## Working with other modules

- List a module in `requires`, then import from its `public.ts`. Nothing else in its folder is yours.
- To react to something, subscribe to its event in `module.ts`. The worker runs it, again if it fails, so handling the same
  event twice must give the same result. `modules/sales/module.ts` has examples.

## Using AI

The `ai` module holds the store's own Anthropic or OpenAI key, pasted once in the dashboard. Require `ai`, inject
`AiService` from `../ai/public.js`, and call `ask`. Your module never sees the key.

## Business areas

`sales`, `products`, `customers`, `marketing`, `operations`, `finance`, `people`, `service`, `tools`.
