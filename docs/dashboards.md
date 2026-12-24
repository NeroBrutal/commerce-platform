# Dashboards

A dashboard is a page of figures a store's people arrange themselves, from what every switched-on app declares
([figures.md](figures.md)): figure tiles, a figure over time, or a total split into its parts as bars, a ring or a
table. They are under **Dashboards**, below Home in the menu.

## Whose they are

- **Your own**: only you see it. Anyone in the store may make them.
- **Shared with the store**: everyone in the store can open it. Making, changing, sharing or deleting one needs
  `dashboards.edit`, which the built-in Owner and Manager have. One taken back from the store becomes the own dashboard
  of whoever took it back.

A dashboard never shows more than a person may see: each part asks for its numbers with the person's own role, and a
part they may not see (its app is off, or their role does not include it) shows "You can't see this" instead.

## Arranging one

**Edit** opens the dashboard for change: its name, whether it is shared, and its parts. **Add a part** picks what to
show and how wide it is (a third, half or the whole width; on narrower screens parts grow, and on a phone each takes
the whole width). A part moves by dragging it, or with its Move earlier and Move later buttons, which also work with a
keyboard. **Save** keeps it all, with the period and filters chosen above as what it opens with.

Changing the period or a filter while looking changes only the address, so a link to that view can be shared, and the
dashboard stays as it is for everyone else.

## Pinning a chart

A chart in the assistant's answer ([assistant-charts.md](assistant-charts.md)) and a report page both have **Pin to
dashboard**. It asks which dashboard (your own, a shared one if you may change shared ones, or a new one) and how wide,
then keeps the report's view as a part: the report, its group, the numbers (the first is drawn) and its filters. The
button then becomes a link to that dashboard.

A pinned part follows the dashboard's period and comparison, like every other part, so the whole page is about the
same days. Its own filters are added to the dashboard's ("City: Dubai" stays Dubai), and win where the dashboard sets
the same filter, which its title then says ("City: Dubai (its own)"). It shows the totals of its numbers with their
change, the first number drawn, and **Open the report** on the same view. Someone whose role cannot read the report sees
"You can't see this", as for any part.

## The range and filters

The period row offers every period (custom dates too), what to compare with (the period before, the same dates last
year, or nothing), and a choice for each filter any part on the dashboard can take. A part that cannot take a filter
that is set says "Not narrowed by …" under its title, so nobody reads an unfiltered number as filtered.

## Endpoints

| Endpoint                                        | Does                                                |
| ----------------------------------------------- | --------------------------------------------------- |
| `GET /v1/stores/:storeId/dashboards`            | The shared dashboards, then yours                   |
| `GET /v1/stores/:storeId/dashboards/:id`        | One, with its parts in order and what it opens with |
| `POST /v1/stores/:storeId/dashboards`           | Makes one: `name`, `shared`, `parts`, `view`        |
| `PATCH /v1/stores/:storeId/dashboards/:id`      | Changes any of them                                 |
| `POST /v1/stores/:storeId/dashboards/:id/parts` | Adds one part at the end (`{ "part": … }`)          |
| `DELETE /v1/stores/:storeId/dashboards/:id`     | Deletes it for good                                 |

A part is one of:

```json
{ "key": "tiles", "kind": "figures", "width": "full", "ids": ["sales.sales", "sales.orders"] }
{ "key": "sales", "kind": "chart", "width": "half", "id": "sales.sales", "look": "area" }
{ "key": "top", "kind": "breakdown", "width": "third", "id": "sales.products", "as": "bars", "limit": 8 }
{ "key": "pin-dubai", "kind": "report", "width": "half", "id": "sales.sales", "group": "product",
  "measures": ["sales", "orders"], "filters": { "customers.city": ["dubai"] }, "show": "chart" }
```

A `report` part names a report, one of its groups, up to four of its numbers, and filters it can be narrowed by;
anything else is refused (422) with what the report has. `show` is `chart` (the totals and a chart) or `numbers` (the
totals alone). Adding one part at a time holds the dashboard while it adds, so two people pinning at once both keep
theirs; a dashboard full at 30 parts, or a key it already has, is refused.

`view` is `{ "period": "30d", "compare": "earlier", "filters": { "customers.country": ["AE"] } }`, with `from` and `to`
for custom dates. Parts and filters no installed app declares are refused; ones the person cannot see are kept, since
others may. Agents can make and change dashboards like people (risk `change`); deleting one is `final`, so it waits for
a person's approval. Making, changing, sharing and deleting shared dashboards goes into Activity; a person's own ones
do not.

## Checking

`tests/integration/dashboards.test.ts` checks the order of parts, refused parts, that a person's own dashboards are
seen by nobody else, who may change shared ones, the built-in roles, and that one store never sees another's; and for
pinned views, what a report part may name, adding a part (its key, the most parts, who may, and Activity).
