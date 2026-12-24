# Reports

A report is a table of a store's numbers over a period, grouped the way a person needs (by day, week or month, or by
product, country, payment, status or customer), with the records behind each row and a file to take away. Modules
declare them beside their figures ([figures.md](figures.md)). They are under **Reports**, below Dashboards in the menu.

## Declaring one

```ts
defineReport({
  id: 'sales',
  label: { en: 'Sales', ar: 'المبيعات' },
  about: { en: '…', ar: '…' },
  permission: 'orders.view',
  filters: ['customers.country', 'sales.payment', 'catalog.product'],
  groups: [
    { id: 'day', label: { en: 'Day', ar: 'اليوم' }, time: 'day' },
    { id: 'product', label: { en: 'Product', ar: 'المنتج' }, breakdown: 'sales.products' },
  ],
  measures: [{ id: 'sales', label: { en: 'Sales', ar: 'المبيعات' }, measure: 'money', figure: 'sales.sales' }],
  rows: (tx, window, group) => …,    // a row for each key with something in it
  total: (tx, window) => …,          // the whole, worked out on its own: an average stays an average
  records: { label, columns, list: (tx, window, row, page) => … },
});
```

The module lists it in `reports` in its `module.ts`. The catalog checks at start-up that every filter, `figure` and
`breakdown` it names is there.

- **Groups.** The first is the one it opens with. A `time` group (`day`, `week`, `month`) gets a row for every day,
  week (keyed by its Monday) or month of the period in the store's time zone, empty ones included, oldest first. Its
  row key comes from `timeKeyOf(column, zone, unit)`. Any other group gets a row for each key with something in it,
  biggest first, or in the module's own order with `ordered: true` (the trial balance lists accounts by code). At most
  2,000 rows; `more` says how many were left out.
- **Measures.** Money is in the smallest unit of the store's currency, as everywhere. `missing: 'none'` for a number
  that cannot be zero for an empty row (an average).
- **Earlier period.** As figures: the same span before, or the same dates last year, or nothing. A date row is set
  beside the one in the same place of the earlier period; any other row beside the earlier row with the same key.
- **Records.** What makes up a row, newest first, a page at a time (`next` is the module's own cursor). A record may
  give the screen that shows it (`link: '/orders/<id>'`).
- **`figure` and `breakdown`.** A measure that is the same number as a figure, and a group that splits the same total
  as a breakdown, name them. A dashboard's figure tiles, charts and breakdowns then link to the report, grouped that
  way, over the same range and filters.

## Who sees one

A report needs its `permission`, and its app switched on, as figures do. One that is not there for a person is not
found (404), so nobody learns what is behind a role they do not have. Every query runs in the store, under its
protection: one store never sees another's rows or records.

## Endpoints

| Method and path                                   | What it gives                                         | Agents |
| ------------------------------------------------- | ----------------------------------------------------- | ------ |
| `GET /stores/:storeId/reports`                    | The reports the person may read, with groups, numbers | yes    |
| `GET /stores/:storeId/reports/:id`                | Its rows, earlier rows, total and the record columns  | yes    |
| `GET /stores/:storeId/reports/:id/records`        | The records behind a row (`key`), or the whole, paged | yes    |
| `GET /stores/:storeId/reports/:id/export`         | The report as a file                                  | no     |
| `GET /stores/:storeId/reports/:id/records/export` | The records behind a row as a file                    | no     |

They take the same range as figures (`period`, `from`, `to`, `compare`, `filter=id:v1,v2`) and `group`. Records take
`key`, `limit` (up to 100) and `after`. Exports take `format` (`csv`, `xlsx`, or `pdf` for the report itself), `language` (`en` or `ar`, for the
headings and names) and, for the report, `show` (the numbers to put in, such as `sales,orders`). An unknown group or
number is refused (422). A report's answer has `link`: the dashboard page showing the same days, group and filters, for
an agent to give a person.

Exports are for people only: agents read the rows and records instead, so a file never leaves through an agent's key.
Every export writes `report.exported` to Activity, with the report, format, group and number of rows. A file holds at
most 50,000 records.

## The files

`packages/core/src/files/spreadsheets.ts` writes the CSV and Excel files, with no outside package:

- **CSV**: UTF-8 with a byte-order mark (so Excel reads Arabic), lines ending CRLF, money with its decimal point,
  changes as percentages. A text starting with `=`, `+`, `-`, `@`, a tab or a return gets a leading `'`, so a
  spreadsheet never runs it as a formula.
- **Excel** (`.xlsx`): numbers, money (with the currency's digits), percentages and dates as real cells, a frozen
  heading row, column widths, the total row in bold, and right to left in Arabic.

**PDF** is made on the server (`packages/core/src/figures/report-pdf.ts`, with pdfkit), so the button, a scheduled
email and any later use give the same file. Its page, fonts, right-to-left text and store logo are in
`packages/core/src/files/pdf.ts`, which modules use for their own documents (an invoice's PDF, [invoicing.md](invoicing.md#the-pdf)). On A4, turned to landscape when the table has more than five columns of
numbers:

- the store's logo (from the media library, made into a PNG) and name, the report's name, the period, the grouping and
  the period it is set beside, and the filters in words ("Country: United Arab Emirates, Oman");
- a chart of the first number shown: over time with the earlier period dashed for a date group, the biggest twelve as
  bars otherwise, in the dashboard's light colours;
- the table: each number with its change (green or red as the number is good going up or down), the headings again on
  every page, and the total in bold;
- on every page, the store, the report, when it was made on the store's clock, and "Page 2 of 3".

In Arabic the whole page runs right to left, the charts mirrored like the screen's. Each line is split by the Unicode
bidirectional algorithm (bidi-js) into runs, put in display order; an Arabic run goes whole to the font, which joins and
turns its letters, while numbers stay left to right and brackets are mirrored. Text is in Noto Sans and Noto Sans
Arabic (`packages/core/assets/fonts`, under the SIL Open Font License in `OFL.txt`), each piece in the font that has its
letters. A logo that cannot be read leaves the store's name alone.

A report can be sent to the team on a schedule, by email (with the PDF and Excel files) or WhatsApp: see
[report-schedules.md](report-schedules.md).

## On the screen

The report page has the dashboard's range row (period, dates, comparison, filters), then **Group by** and **Show** (the
numbers to show). The chart above the table follows the number picked: over time for a date group, the biggest
twelve as bars otherwise. The table has the earlier period and the change beside each number (on a phone, the number
alone), a total row, and sorting by any column. Clicking a row opens the records behind it below the table, each order
opening its own screen, with their own CSV and Excel files. Everything is in the address (`group`, `show`, `chart`,
`sort`, `row` and the range), so a reload or a shared link opens the same view.

## What there is

| Module    | Report          | Groups                                                              | Numbers                                  | Records   |
| --------- | --------------- | ------------------------------------------------------------------- | ---------------------------------------- | --------- |
| Sales     | `sales.sales`   | day, week, month, product, country, city, payment, status, customer | sales, orders, average order, items sold | orders    |
| Customers | `customers.new` | day, week, month, country, city                                     | new customers                            | customers |

Both can be narrowed by the customer's country and city (`customers.country`, `customers.city`). Orders keep no address
of their own, so an order's country and city are its customer's. A city is matched with its words trimmed and in small
letters (its key, such as `dubai`), so "Dubai" and "dubai " are one city, named as most of its customers wrote it; customers
without a city are a row of their own when grouped by city. The rows are added up from the summaries the worker keeps
by day, and from the orders for today ([summaries.md](summaries.md)).

Sales leaves out cancelled orders, like the sales figures. Grouped by product, or with products chosen in the filter,
sales are what those products sold for (their order lines), and an order's "Counted here" says how much of it that is.

## Checking

`tests/unit/spreadsheets.test.ts` checks CSV quoting and the formula guard, the Excel file read back from its zip, and
the days, weeks and months of a period. `tests/unit/report-pdf.test.ts` checks the order of Arabic, English, numbers
and brackets on one line, that the marks steering direction are dropped, a table going on to a second page, and the
fonts in the file. `tests/integration/reports.test.ts` checks that the rows add up to the total
and match the figures, every group and its names, that the records add up to their row (lines for a product), the
filters, that one store never sees another's report, roles and a switched-off app, an unknown group, and each export:
its headers, its content in English and Arabic, the numbers asked for, a PDF in Arabic with the store's logo, and its
line in Activity.
