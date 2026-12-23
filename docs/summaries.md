# Summaries

Figures, breakdowns and reports over years of a busy store would read millions of orders on every screen. A module can
keep **summaries** instead: sums of its records by day, on the store's clock, kept up to date by the worker. Figures read
the summary for the days that are over and the records only for the rest (today, or the part of a day a window starts or
ends in), so what they show is the same either way, and today is always exact.

## What there is

| Summary                 | Table                       | One row per                                       | Holds                                  |
| ----------------------- | --------------------------- | ------------------------------------------------- | -------------------------------------- |
| `sales.orders`          | `sales_days`                | day, customer's country and city, payment, status | sales, orders, items                   |
| `sales.products`        | `sales_product_days`        | day, product                                      | its sales, orders with it, items, name |
| `sales.product-details` | `sales_product_detail_days` | day, product, country, city, payment, status      | its sales, orders with it, items       |
| `sales.variants`        | `sales_variant_days`        | day, variant                                      | its sales, orders with it, items, name |
| `sales.options`         | `sales_option_days`         | day, option value across products                 | its sales, orders with it, items, name |
| `customers.new`         | `customer_days`             | day, country, city                                | new customers                          |

Products have two: the narrow one for the views most screens show, about one row per product a day, and the detailed
one for views filtered or grouped by the customer's country or city, the payment or the status, which has nearly a row
per order line. Figures read the narrowest that has what they need.

Cancelled orders are left out, as in the figures. A city is kept by its key (trimmed, in small letters, `''` for none).

What the summaries cannot say is read from the orders, whatever the period:

- a report grouped by customer;
- sales with several products chosen at once, except grouped by product: an order with two of them would count twice.
- sales by variant or option value filtered by the customer's country or city or the payment, and by option value with
  products chosen: their summaries keep neither.

## Declaring one

In the module's `defineModule()`, `summaries: [defineSummary({ ... })]`:

- `id`: unique in the module, such as `orders`. Everywhere else `<module>.<id>`.
- `table`: a table with `store_id` and `day` (a `date`) columns, then whatever else it is kept by and its sums. Its
  primary key is all the columns it is kept by. Like every store table, it is held to one store.
- `rows(days, tx)`: the rows the days should have, worked out from the records, as one select. Its columns are the
  table's, in the table's order: the worker inserts it as it is, and compares it with what is kept. `days` gives `from`
  and `to` (`2026-12-01`, `to` left out), the store's `zone`, and `start` and `end`, the moments those days begin and
  end. Work each record's day out in SQL, `(placed_at at time zone zone)::date`.
- `touches`: the events that change records of days already summarised, each with the moments of the records it
  changed: `touch(orderMoved, (tx, { orderId }) => ...)`. The worker marks those days and works them out again.

Work that changes records of past days without an event, such as an import, calls `summaryChanged(tx, id, moments)`.
Sales are kept by the customer's country and city, and new customers by theirs: a customer's address cannot be changed
yet, and when it can, that change must touch the days of their orders and the day they were added.

Reading: `summarised(tx, id, window)` splits a window into `days`, the whole days the summary holds (or null), and
`rest`, the windows to read from the records. Add the two up row by row. Sales does it in `salesBy()`
(`modules/sales/server/sales.ts`) for every figure, breakdown and report row, and customers in `customersBy()`; names
are found afterwards, so they are the same either way (a city as most of its customers wrote it, a product as it was
called on its latest order in the period, whatever the filters).

## How the worker keeps them

Every 15 seconds the worker finds the stores whose summaries need work, seeing only which stores, their time zones and
how far each summary is kept (`summary_states`). Then, inside each store:

- **Building**: a summary that is not there, or was kept on another clock, is marked as being built (figures then read
  the records), then filled from the first record to yesterday in one step, and kept up to today.
- **Changes**: an order placed, moved along or cancelled marks its day in `summary_changes`, when that day is already
  summarised; the next round works each marked day out again from the orders. Working a day out is the same however
  often it is done, so repeated events and events out of order do no harm.
- **The day ending**: once a day is over on the store's clock, it is added.
- **The nightly check**: at the same time, the last 7 days kept are compared with the records. A day that differs is
  worked out again, and the worker says so in its log: `summary sales.orders of store …: 2026-12-20 differed from the
records and was fixed`. Nothing should differ; a line like this means a change reached the records without an event.
- **A new time zone**: when a store's time zone changes, its summaries are built again on the new clock. Until then its
  figures read the records.

The state row is the lock: a round takes it for update before it reads the records, and marking a change takes it for
share, so a change is either seen by the round or marked after it. Two workers never build the same summary at once.

## Speed

`tests/speed/summaries.speed.test.ts` fills a store of its own, in a database of its own that it removes afterwards,
with three years of orders, 300 a day, and times the screens over the whole three years, before and after: what Home
asks for (six calls at once), a dashboard of the UAE's card sales (four), and the sales report by month. Each is asked
once to warm up, then five times; the middle run counts. It also checks that every answer is the same.

```bash
npm run build:server
npx vitest run --project speed
```

On 23 December 2026, on a MacBook with Postgres in Docker: 328,500 orders and 657,000 lines, summarised in 6.8 s into
70,079 order rows, 63,535 product rows, 455,899 detailed product rows and 15,282 customer rows.

| Over three years      | From the orders | From summaries | Faster |
| --------------------- | --------------: | -------------: | -----: |
| Home                  |         3331 ms |         116 ms |    29× |
| A dashboard           |         1330 ms |         127 ms |    10× |
| Sales report by month |         1378 ms |          75 ms |    18× |

The slowest call left is best sellers with a country and payment chosen (117 ms), which reads the detailed products.

## Checking

`tests/integration/summaries.test.ts` fills a London store with fourteen months of orders, some on the nights the
clocks change, and asks every figure, breakdown and report, with each filter and over periods across both changes of the
clocks, before and after the summaries are built: every answer is the same. It also checks that the figures do read the
summaries, and that the nightly check finds and fixes a day changed without an event; that moving an order along and
cancelling one, with the events run twice and backwards, gives the same as the orders; that a new time zone builds them
again; and that one store's sums stay its own, with the worker's login unable to read them.
`tests/unit/summaries.test.ts` checks how a window is split: whole days, the store's clock on the nights it changes, the
part of a day, the days not kept yet, and a summary that is missing, being built or on another clock.
