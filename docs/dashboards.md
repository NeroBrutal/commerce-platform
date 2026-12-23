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

## The range and filters

The period row offers every period (custom dates too), what to compare with (the period before, the same dates last
year, or nothing), and a choice for each filter any part on the dashboard can take. A part that cannot take a filter
that is set says "Not narrowed by …" under its title, so nobody reads an unfiltered number as filtered.

## Endpoints

| Endpoint                                    | Does                                                |
| ------------------------------------------- | --------------------------------------------------- |
| `GET /v1/stores/:storeId/dashboards`        | The shared dashboards, then yours                   |
| `GET /v1/stores/:storeId/dashboards/:id`    | One, with its parts in order and what it opens with |
| `POST /v1/stores/:storeId/dashboards`       | Makes one: `name`, `shared`, `parts`, `view`        |
| `PATCH /v1/stores/:storeId/dashboards/:id`  | Changes any of them                                 |
| `DELETE /v1/stores/:storeId/dashboards/:id` | Deletes it for good                                 |

A part is one of:

```json
{ "key": "tiles", "kind": "figures", "width": "full", "ids": ["sales.sales", "sales.orders"] }
{ "key": "sales", "kind": "chart", "width": "half", "id": "sales.sales", "look": "area" }
{ "key": "top", "kind": "breakdown", "width": "third", "id": "sales.products", "as": "bars", "limit": 8 }
```

`view` is `{ "period": "30d", "compare": "earlier", "filters": { "customers.country": ["AE"] } }`, with `from` and `to`
for custom dates. Parts and filters no installed app declares are refused; ones the person cannot see are kept, since
others may. Agents can make and change dashboards like people (risk `change`); deleting one is `final`, so it waits for
a person's approval. Making, changing, sharing and deleting shared dashboards goes into Activity; a person's own ones
do not.

## Checking

`tests/integration/dashboards.test.ts` checks the order of parts, refused parts, that a person's own dashboards are
seen by nobody else, who may change shared ones, the built-in roles, and that one store never sees another's.
