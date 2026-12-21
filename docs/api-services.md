# A service with an API, without code

Any payment gateway, courier or message service that has an API can be connected by a store's staff, with no code and
nothing on the service's side: **Services → Add your own → A service with an API**. They say where the API is, how it
signs in, and for each step of the kind the request to send and where the values we need are in the answer. Each step
has a **Test** button that sends it on made-up data and shows what was sent, what came back, and what was read.

The format below is checked by `packages/core/src/connectors/api-recipe.ts`, and is the same one an agent will fill in
from an API's documentation (Phase 4).

## Steps

| Kind     | Steps                                                              |
| -------- | ------------------------------------------------------------------ |
| Payments | `start` and `status`, needed; `refund`, optional                   |
| Delivery | `rates`, needed; `track`, optional; and a tracking link (optional) |
| Messages | `send`, needed, and the channel it sends: email, SMS or WhatsApp   |

A payment API connected this way cannot tell us that a payment was made, so its status is asked with `status`.

## A step

```json
{
  "method": "POST",
  "path": "/v1/quotes?to={{to.country}}",
  "headers": [{ "name": "Idempotency-Key", "value": "{{idempotencyKey}}" }],
  "body": "{\"weight\": \"{{weightKg}}\", \"city\": \"{{to.city}}\"}",
  "bodyType": "json",
  "answer": { "list": "data.quotes", "price": "total", "wholeUnits": true }
}
```

- **Blanks** such as `{{to.country}}` are filled with our values. In the path they are made safe for an address. In the
  body, which is JSON, each blank goes in quotes: a string that is only a blank becomes the value as it is
  (`"{{weightKg}}"` becomes `1.5`); a blank inside other text is written into it (`"Order {{reference}}"`).
- `bodyType` `form` sends the body as `name=value&…`, as some payment APIs want; it must then be one level of names.
- **Paths** say where a value is in the answer: `data.quotes[0].total`, `[0].id`, or empty for the whole answer. They
  only read the answer's own values.
- **Their words** match a state in their answer to ours, ignoring capitals: `succeeded` means `paid`. A word that is
  not matched is an error, never a guess.

### Blanks by step

| Step     | Blanks                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rates`  | `to.country`, `to.city`, `to.postalCode`, `to.lines`, `from.…`, `weightGrams`, `weightKg`, `parcels`, `value.amount`, `value.whole`, `value.currency` |
| `track`  | `trackingNumber`                                                                                                                                      |
| `start`  | `reference`, `amount.amount`, `amount.whole`, `amount.currency`, `returnUrl`, `idempotencyKey`, `customer.name`, `customer.email`                     |
| `status` | `id`                                                                                                                                                  |
| `refund` | `id`, `amount.amount`, `amount.whole`, `amount.currency`, `idempotencyKey`                                                                            |
| `send`   | `channel`, `to`, `subject`, `text`, `idempotencyKey`                                                                                                  |

`amount.amount` is the smallest unit (1050); `amount.whole` is the same in whole units (10.5), for APIs that want that.

### What each answer gives

| Step     | Read                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------- |
| `rates`  | `list` (empty: one price), `price` (needed), `wholeUnits`, `currency`, `service`, `name`, `daysMin`, `daysMax` |
| `track`  | `state` and its words (needed), `events`, `eventAt`, `eventState`, `eventPlace`                                |
| `start`  | `id` and `redirectUrl`, the https page where the customer pays                                                 |
| `status` | `state` and its words: pending, paid, failed, cancelled, refunded                                              |
| `refund` | `id`, `state` and its words: pending, refunded, failed                                                         |
| `send`   | `id`                                                                                                           |

An amount with a fraction is refused unless `wholeUnits` is ticked, so 15.50 is never read as 15 or 1550 by mistake.

## Signing in

`none`, `bearer` (a token), `header` (a key in a header the store names, such as `X-Api-Key`), `query` (a key in the
address) or `basic` (a user name, with the password as the key). The key is stored encrypted with the store's other
keys, never sent back, and hidden in every test.

## Limits

Calls go only to `https://` addresses on the public internet, wait at most 10 seconds, read at most 1 MB, and never
follow a redirect. A test is a real call: starting a payment, refunding or sending really happens, so use the service's
test mode.
