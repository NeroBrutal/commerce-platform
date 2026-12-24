# Questions answered with a chart

Ask the dashboard's assistant ([agents.md](agents.md#the-assistant-in-the-dashboard)) a question about numbers over a
period, in English or Arabic, and it answers in a few words with a chart below them:

> What sold best in Dubai last month?

The chart says what it is about (the days, the period it is set beside, and the filters, such as "City: Dubai"), shows
the totals of the numbers asked for with their change, then draws the first number: over time for a date group, the
biggest 12 rows as bars for any other group. Its **Table** switch shows the same numbers as a table, and **Open the
report** opens the report page on the same view (the same days, fixed, so it shows the same later; the same group,
numbers and filters), to see the orders behind it or export it. **Pin to dashboard** keeps it on a dashboard, following
that dashboard's period with its own filters ([dashboards.md](dashboards.md#pinning-a-chart)). A question about one number ("how much did we sell
yesterday?") is answered with the totals alone.

## The numbers never come from the AI

The assistant has one tool of its own, `show_chart`. It only names a report view:

```json
{
  "report": "sales.sales",
  "measures": ["sales", "orders"],
  "group": "product",
  "period": "last-month",
  "filters": { "customers.city": ["dubai"] },
  "show": "chart"
}
```

The store then reads that report through `GET reports/:id` with the asking person's own sign-in, like any look-up, and
sends the chart to the dashboard as it is. The AI is told the same numbers, to describe in a sentence or two, but what
the person sees is the report's own answer: the AI cannot make up, round or misread a number in the chart.

- It finds the reports, their numbers and groups with `get_reports`, and a filter's choices (a city, a country) with
  `get_figures_catalog`. Everything is worked out on the store's clock; the assistant is told today's date there.
- **Only what the person may read.** The tool is offered only with the report look-up, and the report itself checks the
  person's role: a report they may not read is not found, and nothing is drawn. It reads in their store only: the tool
  takes no store and no address, and anything it does not know is refused.
- A number or group the report does not have is refused, with the ones it has, so the AI can try again.
- At most 3 charts in one answer, drawn one after another, so the count is exact however many the AI asks for at once.
- A chart is kept with the conversation in the browser tab, like the rest of it. The next question is sent with what
  each earlier chart showed (`[Shown as a chart: report …, numbers …, group …, from … to …, filters …]`), so "and the
  year before?" follows on from it.

The dashboard is told each chart as one line, before the answer:

```json
{"type":"chart","id":"…","report":{"id":"sales.sales","label":{"en":"Sales","ar":"المبيعات"}},
 "measures":[…],"show":"chart","group":{"id":"product",…},"currency":"AED","timeZone":"Asia/Dubai",
 "from":"…","to":"…","compare":"earlier","earlierFrom":"…","earlierTo":"…",
 "filters":[{"id":"customers.city","label":{…},"keys":["dubai"],"values":[{"en":"Dubai","ar":"Dubai"}]}],
 "rows":[…],"more":0,"total":{"values":{…},"earlier":{…}},"link":"/reports/sales.sales?period=custom&…"}
```

`rows` are the rows drawn (every date, or the biggest 12) with only the numbers asked for; `more` says how many were
left out. A filter's `keys` are the choices as the report took them, which a pinned chart keeps.

## Agents outside the dashboard

An agent connected through the store's MCP address (Claude.ai, ChatGPT, its own) reads the same reports with
`get_reports_by_id` and draws in its own way. Each report's answer has `link`, the dashboard page showing the same view,
so the agent can hand a person the chart and the orders behind it.

## The chart itself

The report page and the assistant draw with the same `ReportChart` from `@commerce/ui` ([charts.md](charts.md)), so a
chart in an answer looks like the report's own, in light and dark, in Arabic and English.

## Checking

`tests/unit/assistant-charts.test.ts` checks the biggest rows and the numbers asked for, every date of a date group, the
filters named and those a report cannot use, the link, what the tool refuses, and what the AI is told.
`tests/integration/ai.test.ts` asks with a stand-in AI, never a real one: what sold best in Dubai last month (two
spellings of Dubai, a cancelled order and an order in another store left out), the City group and filter in the report,
one number alone and a week chart, a number the report does not have, a store id, an unknown report and more than three
charts, and a person whose role cannot read the report. `tests/integration/agents.test.ts` reads a report by its id
through the MCP address, with its link.
