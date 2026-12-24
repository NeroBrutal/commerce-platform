# How it works

```
browser ── dashboard ──┐
                       ├── API ── Postgres ── worker ── Redis
website's server ──────┘
```

## Stores are kept apart by the database

Every table with store data has a `store_id` and a Postgres row-level security policy. The API sets the store for each
transaction, and Postgres then shows and accepts only that store's rows. A query that forgets to filter returns nothing
from other stores. The API's login owns no tables, so it cannot switch the policies off.

The setup refuses to finish when any module's table lacks this, and `tests/integration/store-separation.test.ts` tries to
cross over on every table.

## Signing in

[Keycloak](https://www.keycloak.org) keeps passwords and locks an account after repeated failures. The dashboard's own
server holds the tokens; the browser only has a random id in a cookie that scripts cannot read. The API checks every
token's signature, issuer, audience and time.

The sign-in page's name comes from `BRAND_NAME` at the first start. To change it later, open Keycloak and edit the display
name of the `commerce` realm. Its look is in `infra/identity/theme`; after changing it, `docker compose restart identity`
(Keycloak's compressed copies of theme files are kept in memory, so they go with the restart).

Someone new gets a one-time password, shown once to the person who adds them, and must choose their own at first sign-in.

## Who may do what

A person has one role in each store. A role is a list of permissions. Nobody can give, change or take away more than
they hold themselves. Every store starts with Owner, Manager and Viewer.

## Agents

An agent works in a store with a key made under **Agents**, which carries one of the store's roles and an end date. It
connects to the store's MCP address and can take the actions its role allows. Those that move money or cannot be undone
wait for a person to approve them under **Agents → Waiting**, and those for people only are never offered. Its changes
show in Activity under the key's name. See [agents.md](agents.md).

## Websites

A website reads the store with its own key (`X-Website-Key`), kept on the website's server. The key opens the store's
public data only. Remove the website under Settings and the key stops at once.

## Events

A change and its event are saved together, so neither exists without the other. The worker passes events to the modules
that asked for them, and to the platform's own work (such as moving a store's files), and tries again when one fails.
An event made by an agent's call is marked with its key. The worker also runs the modules' repeating tasks, such as
the AI's routines, which work through the API with a key of their own, and keeps the modules' summaries of their records
by day, which figures over years read instead of every order ([summaries.md](summaries.md)).

## Products

A product is sold as its **variants**: one for each choice of its options, such as Colour and Size, with its own SKU,
price and picture, or a single hidden one for a product without options. An order line names the variant it sold
([variants.md](variants.md)).

## Files

Pictures and documents are kept in a bucket (S3-compatible: SeaweedFS on this machine, R2 or S3 on a server), and the
database keeps only their keys, each starting with its store. Public files have an address anyone can open; private
ones open only through a link that works for 5 minutes. Pictures become WebP in three widths when uploaded. Each store
has a media library that knows where every file is used, and refuses to delete one that something still uses. A store
may keep its files in a bucket of its own, set up under Services; the worker moves them there, and back when it is
switched off. See [files.md](files.md).

## Secrets

`./setup` makes them all in `.env`, which only you can read and Git ignores.

- **`ENCRYPTION_KEY`** locks the credentials stores save, such as AI keys. Without it they cannot be read, so keep a copy
  apart from the database backup.
- The database passwords are set again from `.env` on every start.
- `STORAGE_ACCESS_KEY` and `STORAGE_SECRET` are the key the platform reaches its files with. On this machine `./setup`
  makes them; on a server they are the storage provider's.
- `ADMIN_PASSWORD` and the sign-in service's secrets are used on the first start only. After that, change them in Keycloak
  (http://localhost:5180, user `identity-admin`).

## Before putting it on the internet

This setup is for one machine. It listens on this machine only, over plain http. Backups and a second sign-in step come
in Phase 2 of [the plan](../PLAN.md), and own domains with https in Phase 5. Do not take real orders on it before then.
