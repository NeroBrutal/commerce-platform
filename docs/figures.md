# Figures

A module tells the platform which numbers it knows about: its **figures** (one number, such as sales) and its
**breakdowns** (one number split into parts, such as sales by product). The platform works them out from the store's
own data, in the store's time zone, beside the same over the earlier period. The screens draw them with the chart kit
([charts.md](charts.md)), and agents read them through the API.

## Declaring them

In `server/figures.ts`, then `figures` and `breakdowns` in the module's `defineModule()`:

```ts
import { byPoint, defineFigure, pointOf } from '@commerce/core';

export const figures = [
  defineFigure({
    id: 'sales', // known everywhere as sales.sales
    label: { en: 'Sales', ar: 'المبيعات' },
    about: { en: 'The total of every order placed, cancelled ones left out', ar: '…' },
    measure: 'money', // money | number | percent
    permission: 'orders.view',
    value: (tx, window) => …, // one number for window.from to window.to
    points: (tx, window) => …, // optional: a value for each day or month, for charts
  }),
];
```

| Field      | What it does                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| `id`       | Lower case, unique in the module. The full id is `<module>.<id>`                                         |
| `measure`  | `money` (smallest unit of the store's currency), `number` or `percent`                                   |
| `goodWhen` | `up` (the default) or `down`, which colours the change. Waiting orders are good when they go down        |
| `kind`     | `period` (the default): worked out for a period. `now`: how things stand now, with no earlier period     |
| `missing`  | `zero` (the default) or `none`, for a figure that has no value without data, such as an average          |
| `points`   | Group by `pointOf(column, window)` and return `byPoint(rows)`. Days or months with nothing are filled in |

A breakdown has `parts(tx, window, limit)`, the biggest first, each with a `key`, a `name` in the store's languages
and a `value`, and `total(tx, window)`, so a chart can show what the rest add up to.

Every query runs inside the store, like everything else, so a figure can never count another store's rows. A figure
is shown only to people whose role has its `permission`, and only while its app is switched on.

## Periods and the store's day

`period` is one of `7d`, `30d` (the default), `90d`, `month` (this month so far) and `12m` (by month). A period ends now
and starts at the start of a day in the store's time zone. The earlier period is the same length just before it; for
`month`, the same days of last month. So on 23 December, `month` compares 1 to 23 December with 1 to 23 November.

Each store has a time zone (`timeZone`, such as `Asia/Dubai`). It is taken from the country when the store is made;
a country with several zones (the United States) needs one chosen. It can be changed in Settings. An order at 22:30 UTC
counts on the next day in Dubai.

## Endpoints

| Endpoint                                                        | Gives                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /v1/stores/:storeId/figures?period=30d&ids=…&points=…`     | Each figure you can see (or those in `ids`), its value and the earlier one; `points` for the ids listed |
| `GET /v1/stores/:storeId/breakdowns?id=sales.products&limit=10` | The biggest parts and the total                                                                         |

Both say the period's dates, the time zone and the currency, so an agent can explain a number without asking again.
Asking for a figure you cannot see is refused (422); a breakdown you cannot see is not found (404).

## On the screens

```tsx
import { BreakdownChart, FigureChart, FigureTiles, PeriodPicker } from '@commerce/ui';

<FigureTiles ids={['sales.sales', 'sales.orders']} to={{ 'sales.orders': '/orders' }} />
<FigureChart id="sales.sales" />
<BreakdownChart id="sales.countries" as="donut" />
```

They read the period from the address (`?period=7d`), so a link or a reload keeps it. `PeriodPicker` changes it; Home
has one above every app's part.

## What there is

| Module    | Figures                                                          | Breakdowns              |
| --------- | ---------------------------------------------------------------- | ----------------------- |
| Sales     | `sales`, `orders`, `average`, `waiting` (orders to confirm, now) | `products`, `countries` |
| Customers | `new` (customers added)                                          |                         |

## Checking

`tests/unit/figures.test.ts` checks the periods and time zones (midnight, clock changes, short months).
`tests/integration/figures.test.ts` checks the sums, an empty store, that one store never sees another's figures,
roles, a switched-off app and the store's own day.
