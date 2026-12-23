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
| `filters`  | The filters it can be narrowed by, by full id (`customers.country`); read them with `chosen(window, id)` |

A breakdown has `parts(tx, window, limit)`, the biggest first, each with a `key`, a `name` in the store's languages
and a `value`, and `total(tx, window)`, so a chart can show what the rest add up to.

Every query runs inside the store, like everything else, so a figure can never count another store's rows. A figure
is shown only to people whose role has its `permission`, and only while its app is switched on.

## Filters

A module declares what figures can be narrowed by, with `defineFilter` in `filters` of its `defineModule()`:

```ts
defineFilter({
  id: 'country', // known everywhere as customers.country
  label: { en: 'Country', ar: 'البلد' },
  permission: ['customers.view', 'orders.view'], // anyone with one of these may use it
  choices: (tx, limit) => …, // what a person picks from, in the order to show them
});
```

Any module's figure may take any filter: sales figures take `customers.country`, `sales.payment` and
`catalog.product`. A figure gets in `window.filters` only the filters it takes; `chosen(window, 'customers.country')`
gives the values set, any of which counts, or undefined. A filter's values come from the request, so compare them as
text (`sql\`${column}::text\``) where the column is not text: a value that is no id then matches nothing. A figure that
cannot take a filter that is set says so in its `unfiltered`, and the screens show "Not narrowed by Country".

| Filter              | Narrows                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| `customers.country` | Sales figures and breakdowns by the customer's country; new customers by their country |
| `sales.payment`     | Sales figures and breakdowns by how the order was paid                                 |
| `catalog.product`   | Sales to orders with the product in, counting only what the product sold for           |

## Periods and the store's day

`period` is one of `7d`, `30d` (the default), `90d`, `month` (this month so far), `last-month` (the whole of it),
`year` (this year so far), `12m` and `custom`, with `from` and `to` (`2026-11-01`, both days included, at most five
years, not starting in the future). A period starts at the start of a day in the store's time zone and ends at the end
of its last day, or now while it is not over. Over three months, it goes by month: `12m` and `year` always do.

`compare` sets it beside:

- `earlier` (the default): the period just before, as long; for the month periods the month before, for `year` the
  year before. So on 23 December, `month` compares 1 to 23 December with 1 to 23 November.
- `last-year`: the same dates a year before. 29 February is set beside the 28th.
- `none`: nothing. `earlier` is then null everywhere.

While a period is not over, the one beside it stops as far into its last day as now is into today, so half a day is
never compared with a whole one.

Each store has a time zone (`timeZone`, such as `Asia/Dubai`). It is taken from the country when the store is made;
a country with several zones (the United States) needs one chosen. It can be changed in Settings. An order at 22:30 UTC
counts on the next day in Dubai.

Over long periods, sales and new customers are read from summaries the worker keeps by day, and only today from the
orders themselves, with the same result ([summaries.md](summaries.md)).

## Endpoints

| Endpoint                                                        | Gives                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /v1/stores/:storeId/figures?period=30d&ids=…&points=…`     | Each figure you can see (or those in `ids`), its value and the earlier one; `points` for the ids listed |
| `GET /v1/stores/:storeId/breakdowns?id=sales.products&limit=10` | The biggest parts and the total                                                                         |
| `GET /v1/stores/:storeId/figures/catalog`                       | What you can put on a dashboard: figures, breakdowns, the filters you may use and their choices         |

Both figures and breakdowns take `period`, `from`, `to`, `compare` and `filter=customers.country:AE,SA` (once for each
filter).

Both say the period's dates, the time zone and the currency, so an agent can explain a number without asking again.
Asking for a figure you cannot see is refused (422); a breakdown you cannot see is not found (404).

## On the screens

```tsx
import { BreakdownChart, FigureChart, FigureTiles, PeriodPicker } from '@commerce/ui';

<FigureTiles ids={['sales.sales', 'sales.orders']} to={{ 'sales.orders': '/orders' }} />
<FigureChart id="sales.sales" />
<BreakdownChart id="sales.countries" as="donut" />
```

They read the range from the address (`?period=7d&filter=customers.country:AE`), so a link or a reload keeps it.
`PeriodPicker` changes the period, as on Home; `RangePicker` changes all of it, with a choice for each filter, as on a
dashboard. A screen gives what it opens with through `RangeDefaults`; the address then holds only what differs. People
arrange their own dashboards from these: see [dashboards.md](dashboards.md). The rows and orders behind a number are in
its report: see [reports.md](reports.md).

## What there is

| Module    | Figures                                                          | Breakdowns              |
| --------- | ---------------------------------------------------------------- | ----------------------- |
| Sales     | `sales`, `orders`, `average`, `waiting` (orders to confirm, now) | `products`, `countries` |
| Customers | `new` (customers added)                                          |                         |

## Checking

`tests/unit/figures.test.ts` checks the periods and time zones (midnight, clock changes, short months, last year,
custom dates). `tests/integration/figures.test.ts` checks the sums, an empty store, that one store never sees another's
figures, roles, a switched-off app, the store's own day, each filter and the periods.
