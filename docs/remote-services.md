# A service on your own server

You run a payment gateway, a courier or a message service, and want stores on the platform to use it. You do not need to
write a module or see the platform's code: your server answers a few HTTPS calls, and a store connects it by its address
under **Services → Add your own → A service on its own server**. It then works like any service an app brings.

`examples/remote-courier/server.ts` is a working courier with no packages. Run it with `SIGNING_KEY=… node server.ts`.

## How a store connects you

1. Staff paste your address, such as `https://couriers.example.com/platform`. The platform reads
   `GET <address>/manifest`: what your service is and what a store fills in to use it.
2. The platform makes a **signing key** for that store's connection and shows it once. The store gives it to you.
3. Staff fill in your settings (an account number, say) and switch the service on. **Check connection** reads your
   manifest again and calls `hello`, so they can see that you have the right key.

Each connection has its own key. The `x-platform-service` header says which connection is calling, so one server can
serve many stores.

## The manifest

`GET <address>/manifest` answers JSON, without a signature, as it has no secrets:

```json
{
  "kind": "courier",
  "name": { "en": "Sample couriers", "ar": "شركة الشحن النموذجية" },
  "summary": { "en": "Delivery across the Gulf, priced by weight." },
  "settings": [{ "key": "account", "kind": "text", "label": { "en": "Account number" }, "required": true }],
  "countries": ["AE", "SA"],
  "trackingLink": "https://track.example.com/{number}",
  "checksSettings": true,
  "tracks": true
}
```

| Field                     | Meaning                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `kind`                    | `payment`, `courier` or `messaging`                                                                |
| `name`, `summary`         | What staff see. Arabic (`ar`) is optional: the English shows where it is missing                   |
| `settings`                | What a store fills in, declared like a module's settings (docs/modules.md, "Settings"), at most 30 |
| `countries`, `currencies` | Where it works, such as `["AE"]` and `["AED"]`. Left out: everywhere                               |
| `channels`                | Messages only, and required: `email`, `sms`, `whatsapp`                                            |
| `trackingLink`            | Couriers: your page for a parcel, `https://` with `{number}` where the tracking number goes        |
| `checksSettings`          | You answer `check`, so a setting you refuse is never saved                                         |
| `tracks`                  | Couriers: you answer `track`                                                                       |

## The calls

Every call is `POST <address>/<call>` with a JSON body that has the store's `settings` (secrets included) and the
call's input. Answer `200` with JSON. The shapes are the same as a module's services, in
`packages/core/src/connectors/contracts.ts`; money is `{ "amount": 1050, "currency": "AED" }`, the smallest unit.

| Call     | Kinds     | Input                                      | Answer                                                      |
| -------- | --------- | ------------------------------------------ | ----------------------------------------------------------- |
| `hello`  | all       | nothing                                    | `{ "ok": true }`                                            |
| `check`  | all       | `settings`                                 | `{}`, or `{ "fields": { "account": "What is wrong" } }`     |
| `start`  | payment   | `payment`                                  | `{ "id", "redirectUrl" }`: where the customer pays          |
| `status` | payment   | `id`                                       | `{ "state" }`: pending, paid, failed, cancelled or refunded |
| `refund` | payment   | `refund`: `{ id, amount, idempotencyKey }` | `{ "id", "state" }`: pending, refunded or failed            |
| `rates`  | courier   | `shipment`                                 | `{ "rates": [{ "service", "name", "price", "days" }] }`     |
| `track`  | courier   | `trackingNumber`                           | `{ "state", "events": [{ "at", "state", "place" }] }`       |
| `send`   | messaging | `message`                                  | `{ "id" }`                                                  |

`start`, `refund` and `send` carry an `idempotencyKey`: the same key twice must do the work once.

An answer that is not `2xx` JSON in the expected shape counts as your service failing, and the store's next service is
used. Answer `401` when a signature is wrong: staff are then told to give you the newest key.

## Signatures

Every call has these headers:

- `x-platform-signature: t=<unix seconds>,v1=<hex>`, where `<hex>` is the HMAC-SHA256 of `<t>.<body>` with the signing
  key, `<body>` being the exact bytes received.
- `x-platform-service: own-…`, the connection.

Refuse a call whose signature does not match, or whose `t` is more than 5 minutes from now. `signedByPlatform` in the
example does both; compare with a constant-time function.

Payment services tell the platform about a payment with a body `{ "id": "…", "state": "paid" }`, signed the same way
with the same key.

## What the platform will not do

It calls only `https://` addresses on the public internet, never private or local ones; it does not follow redirects;
it waits at most 10 seconds and reads at most 1 MB. The signing key is stored encrypted and never shown again; a store
can make a new one at any time, which stops the old one at once.
