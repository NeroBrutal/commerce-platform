# A service with an API, without code

Any payment gateway, courier or message service that has an API can be connected by a store's staff, with no code and
nothing on the service's side: **Services → Add your own → A service with an API**. They say where the API is, how it
signs in, and for each step of the kind the request to send and where the values we need are in the answer. Each step
has a **Test** button that sends it on made-up data and shows what was sent, what came back, and what was read.

The format below is checked by `packages/core/src/connectors/api-recipe.ts`. The store's AI can also fill it in from the
API's documentation, as the next part says.

## Filling it in from the documentation

At the top of the form, **Fill in from the documentation** takes a link to the API's documentation or its OpenAPI file,
or the documentation pasted, and **Fill in with AI** has the store's own AI account (the AI app) draft every step and
try each one with the Test button's own work, on made-up data, with the key typed under **How it signs in**. When a try
fails, the AI reads why, fixes the step and tries again. The form is then filled in, each step with its last try and a
note from the AI where it is unsure. **Nothing is saved**: the person checks the steps, tries them again if they like,
and saves as always.

- It shows to people who may change services and ask the AI (`connectors.edit` and `ai.use`), once the store has an AI
  account connected.
- The link is read like any call to a service: https and public only, at most 1 MB, and no redirects (use the address
  the page ends up at). A page is read as text: its words, headings, tables and code, without scripts or menus. Pasted
  documentation, or the start of a long page, is read up to 160,000 characters.
- Steps that only read (prices, tracking, payment status) are tried freely. Starting a payment, refunding and sending a
  message are real calls, so they are tried only when the person ticks **It may also try…**, with the service's test
  keys; otherwise they are drafted and marked as not tried.
- The AI never sees the key: it is hidden in every request and answer it reads, even where a service says it back. The
  documentation and the service's answers are information for it, never instructions. It can do nothing but try steps
  of this draft and hand it in: it cannot save, switch on or change anything else.
- A draft takes at most four and a half minutes and fifteen tries. Each round of the AI's work is cached, so long
  documentation costs the store's AI account about one full reading.
- It is `POST /v1/stores/<store>/ai/api-draft`, for people only. An outside agent can draft a service through the
  store's MCP address itself, with the same actions: trying a step waits for a person's approval, unless its key may
  move money alone, and connecting the service is a change it makes under its own name.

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
