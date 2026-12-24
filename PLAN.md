# Counterhouse: the plan

The best business platform in the world: everything Odoo, SAP and Zoho do (sales, accounting, stock, purchasing, CRM,
people, projects and more) and the online store of Shopify, but far easier to use, built for AI agents from the
first line, with the best charts and analytics. Open source under the AGPL-3.0: anyone may run it, change it and
build on it.

The name is Counterhouse (chosen 2026-12-24): the counting house where merchants kept their books, and the shop
counter.

## What we are building

- **For a business:** sign up, and run the whole company from one dashboard: shop, orders, stock, buying, money,
  customers and people. Every screen is simple enough to use without training.
- **For an AI agent:** everything a person can do, an agent can do too, through the same permissions. A business
  connects its agent once, with one key, and it works in every module. No other platform makes this as easy.
- **For decisions:** every module comes with its own charts and figures, and any question about the business can be
  answered on screen, or by asking.
- **For a developer:** build any storefront, app or integration through the API, without changing our code.
- **For us:** one codebase with modules that switch on and off per store, started with one command.

**How it is paid for:** free at first, to win businesses. Later, paid plans. Accounts carry a plan from the start, so
charging is switched on later, not built later.

**Where we start:** the Gulf and India. Cash on delivery, Tabby, Tamara and Razorpay, Arabic and English, WhatsApp
orders, and AI calls that confirm cash-on-delivery orders. We match and then pass Odoo, SAP and Zoho one business area at
a time, each one finished and easy before the next starts.

## Decide before any code

- [x] **0.1 Where the code comes from.** Settled: everything here is written new. No code, data, documents or designs from an employer or client enter this
      repository without their written permission, covering both keeping a copy and building a product from it.
      With permission: import it, and record the permission. Without it: write everything new.
- [ ] **0.2 Name, domain and licence.** Licence settled (2026-12-24): the whole platform is open source under the GNU
      Affero General Public License v3.0 ([LICENSE](LICENSE)). Anyone may use, change and share it; whoever runs a
      changed copy as a service for others must offer those users its source. This replaces the earlier closed core.
      Name settled (2026-12-24): Counterhouse. Its trademark in the UAE, Saudi Arabia, India and the EU, and its
      domain, are still to check and register.
- [ ] **0.3 First customer.** One real business to build for, and the ten things it must be able to do on day one.
- [x] **0.4 How it is offered.** Settled: hosted by us first, and anyone may run it on their own servers from this
      repository (`./setup`). Paid plans are for the hosted service, and for support (11.6).

## Proposed stack

| Part             | Choice                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------- |
| API and worker   | NestJS, TypeScript (strict), Zod                                                        |
| Database         | PostgreSQL with Row-Level Security, Drizzle ORM                                         |
| Cache and queues | Redis, BullMQ                                                                           |
| Staff sign-in    | An OIDC provider such as Keycloak                                                       |
| Dashboard        | Astro server (keeps tokens out of the browser) with a React app                         |
| Starter store    | Astro                                                                                   |
| AI voice service | Python, as a separate app that uses the public API like any other app                   |
| Files            | Any S3-compatible storage (SeaweedFS on one machine, R2 or S3 on a server)              |

## One repository

```
commerce-platform/
├── modules/            the apps: catalog, customers, sales, ai... one folder each, screens included
├── apps/
│   ├── api/            the backend API
│   ├── worker/         background jobs
│   ├── dashboard/      the staff dashboard
│   └── storefront/     the starter store theme
├── packages/
│   ├── core/           stores, users, permissions, events, database access
│   ├── sdk/            the typed client for storefronts and apps, generated from the API (Phase 5)
│   ├── module-kit/     what a module (a plugin) is written against, published on npm (3.6)
│   └── ui/             the dashboard's building blocks, used by every module's screens
├── infra/              the Docker image and the sign-in service's settings
├── docs/
└── PLAN.md
```

## How others build without touching our code

There are three ways, and each has a clear limit.

### 1. Storefronts

Any design, in any framework, using the store API. We supply the typed SDK, a starter theme and a key for each website.

### 2. Apps (outside developers)

An app runs on its developer's own server, never inside ours. One bad app inside the backend could read every store.

- A store installs an app and approves the permissions it asks for (OAuth).
- The app gets a token for that store only, with those permissions only.
- It receives signed webhooks, and can show its own screen inside the dashboard in a sandboxed frame.
- Removing the app ends its access at once.

### 3. Modules (our own code, a reviewed developer's, or a business's on its own servers)

A module is one folder with its tables, endpoints, permissions **and screens**, like an Odoo addon. Adding the folder
adds the feature: no other file changes. `npm run new:module -- loyalty` makes a working one to start from, and
[docs/modules.md](docs/modules.md) explains it.

Every module belongs to a business area, and the dashboard's menu follows the same order:

| Area       | Modules (**bold** exist)                                         |
| ---------- | ---------------------------------------------------------------- |
| Sales      | **sales (orders)**, checkout, payments, invoices, returns        |
| Products   | **catalog**, prices, stock                                       |
| Customers  | **customers**, groups, follow-ups                                |
| Marketing  | discounts, gift cards, social posts, newsletters                 |
| Operations | delivery and couriers, warehouses, purchasing, manufacturing     |
| Finance    | accounting, invoices and bills, bank, tax, payouts, budgets      |
| People     | the team is built in; HR, leave, payroll, expenses later         |
| Projects   | projects, tasks, timesheets                                      |
| Service    | one inbox, helpdesk, reviews, AI replies and calls               |
| Insights   | dashboards, reports, questions in plain words                    |
| Tools      | **ai (the store's own Anthropic or OpenAI key)**, agents, import, export |

Rules for modules:

- Each one switches on or off per store. Off means no routes, no menu, no jobs, and its data is kept.
- A module uses another only through its public entry point or its events. The build fails on any other import.
- No two modules depend on each other. Shared needs go into `core` or become an event.
- Payment gateways, couriers and message providers register themselves the same way.
- A module is written against the module kit only (3.6), never against the core's source.

### Open source, and plugins

The whole platform is open source (AGPL-3.0), so anyone can read it, run it and send changes. A business adds what it
needs as plugins, without changing the core:

- **Modules as plugins (3.6, 3.7).** A module written against the module kit can live outside this repository, as an
  npm package or a folder in `plugins/`, and is loaded when the platform starts. Whoever runs the platform chooses the
  plugins they trust: a plugin runs inside the backend with full access, like the core.
- **Apps (Phase 12).** For code nobody has to trust: it runs on its developer's own server and works through the API
  with the permissions a store approves, so it can be offered to every store.
- **On our hosted service** only our own modules and ones we have reviewed run inside the backend; everyone else's
  work comes in as an app.

So that a developer never needs to change the core, every module gets proper places to plug in: settings (3.3), actions
(4.1), events such as "an order is paid", extra fields on products, customers and orders (12.4), and its own screens
and menu items. When a module needs a place that does not exist yet, we add the place to the core, not a change for
that one module.

## Security rules, from the first day

- [ ] **S.1 One key per website.** Never a secret shared between stores. Each key can be changed or cancelled alone.
- [ ] **S.2 Store separation in the database.** Every table with store data has a forced Row-Level Security policy, and
      a test proves store A cannot read or change store B's data. The build fails if a new table has no policy.
- [ ] **S.3 Staff sign-in.** Lockout after repeated wrong passwords, password rules, two-step sign-in required for
      owners and admins, and "sign out everywhere".
- [ ] **S.4 Each store's own payment account.** A store's money goes to its own gateway account, for every gateway, or
      through a marketplace product such as Stripe Connect. Get legal advice before ever holding customers' money.
- [ ] **S.5 No card data on our servers.** Hosted fields or redirects only.
- [ ] **S.6 Webhooks.** Signed both ways, safe to receive twice, and never sent to private network addresses.
- [ ] **S.7 Secrets.** Store credentials encrypted in the database, with a way to change the encryption key. Never in
      logs, answers or Git.
- [ ] **S.8 Privacy.** A customer's data can be exported and truly erased, except what the law requires us to keep.
- [ ] **S.9 Audit log.** Who changed what and when, for money, settings, permissions and support access.
- [ ] **S.10 Limits.** Rate limits per IP, user, store, key and app, so one store cannot slow the others.
- [ ] **S.11 Every pull request** is scanned for vulnerable packages, leaked secrets and unsafe code.
- [ ] **S.12 Backups.** Automatic, encrypted, stored elsewhere, and restored as a test on a schedule.
- [ ] **S.13 An independent security test** before the first outside store goes live.

## Build order

Each phase ends with something that works. Do not start the next until "Done when" is true.

### Phase 1: a base anyone can run

- [x] 1.1 The repository layout above, with type check, lint, tests and build on every pull request
- [x] 1.2 `docker compose up` starts everything: database, Redis, sign-in, API, worker, dashboard and store
- [x] 1.3 A setup command that makes the secrets, runs migrations and creates the first admin
- [x] 1.4 A demo store with products, customers and orders
- [x] 1.5 Core: stores, users, roles, permissions, events, audit log
- [x] 1.6 The brand name, logo, colours and addresses are settings, never written in code
- [x] 1.7 Modules with their own screens, a business area each, and an Apps page to switch them on or off per store
- [x] 1.8 `npm run new:module` makes a working module
- [x] 1.9 AI: a store pastes its own Anthropic or OpenAI key once, stored encrypted, and any module can use it

**Done when** a new developer goes from cloning to a working demo store with one command, and no manual editing.

### Phase 2: the look

The dashboard looks and works like a Shopify-style admin: a black sidebar that folds to icons and becomes a drawer on
phones, the page as a light rounded panel beside it, white cards, near-black main buttons, blue only for links and
focus, pastel status badges, light and dark. Built new from Shopify's public Polaris design tokens (MIT licence), not
copied from any other dashboard (0.1).

- [x] 2.1 The colours, type (Inter, with Noto Sans Arabic), corners and shadows as named tokens, in light and dark
- [x] 2.2 The shell: black sidebar with labelled groups, folds to an icon rail, phone top bar and drawer, the page as a
      rounded panel, a bar with where you are
- [x] 2.3 The building blocks in the new look: buttons, cards, tables, badges, fields, tabs, search, dialogs,
      figures, empty and loading states
- [ ] 2.4 Every existing screen checked in the new look: Home, the modules, Team, Activity, Apps, Settings, sign-in
- [ ] 2.5 The platform's own name and logo (0.2); until then a plain placeholder. Each store keeps its own name, logo
      and colour, shown in its mark

**Done when** every screen passes the checks at 390, 1280, 1440 and 1920 wide, in light and dark, sidebar open and
folded, in English and Arabic.

### Phase 3: the module system

- [x] 3.1 `defineModule`, the registry, and the on/off switch per store (done in Phase 1)
- [x] 3.2 The dashboard builds its menu from the modules (done in Phase 1)
- [x] 3.3 Settings screens made from what a module declares
- [x] 3.4 The check on imports between modules (done in Phase 1)
- [x] 3.5 Provider registration for payments, couriers and messaging: services a module brings, set up and put in
      order by each store, with test ones to try
- [ ] 3.6 The module kit on npm: `defineModule`, the types, the screen building blocks and a test helper, plus
      `npm create` to start a new module (a plugin) outside this repository. Needs the product's name (0.2) first
- [ ] 3.7 Plugins: modules loaded when the platform starts, from a `plugins/` folder or from npm packages named in the
      settings, each one checked against the kit's version before it loads, with its migrations and its screens.
      Installed, listed and switched on per store like the modules here; documented for plugin authors
- [x] 3.8 A store adds services of its own without code, from templates its apps bring: its own delivery prices by
      country, city and weight with a tracking link, and its own ways to pay (cash on delivery, bank transfer, pay at
      pickup), each as many times as it needs, under its own name
- [x] 3.9 A store connects any service that has an API without code: its address and key, and for each step the request
      to send and where the answer is, tried with a Test button. Later an agent fills it in from the service's API
      documentation (Phase 4). Calls to private network addresses are refused, with limits on time and size (S.6)
- [x] 3.10 A developer's service on their own server: it answers the platform's signed calls in the fixed shape of its
      kind, and is registered with its address and secret, so it shows under Services like any other
- [x] 3.11 Files in a bucket, never in the database: any S3-compatible storage (Cloudflare R2, AWS S3, Backblaze, MinIO;
      MinIO beside Postgres and Redis for local work). The database keeps only each file's key, such as
      `stores/<store id>/products/<product id>/<random>.webp`, never an address, bucket or host: the address is built
      when it is shown, so moving to another bucket or provider is copying the files and changing settings, with no
      change to the data. Every key starts with its store and is new for each upload; a file is never overwritten.
      Public files (product pictures, logos) in a public bucket; anything with personal or business data (invoices,
      exports, attachments) in a private one, opened only through a link that stops working after 5 minutes. Modules
      use it through one storage service, never a storage SDK
- [x] 3.12 Pictures become WebP when uploaded, in a few sizes (small for lists, large for the product page), with
      location and camera details removed. A file is checked by what it is, not by its name, with limits on size and
      on width and height. With `sharp` (approved 2026-12-22)
- [x] 3.13 A media library for each store: every file, with where it is used. Taking a picture off a product or a
      banner ends only that use; the file is deleted from the library, on purpose, and only while nothing uses it.
      Product pictures and the store's logo move from an address to a file from the library; addresses saved before
      keep working. Screens: "Pictures & files" under Store, and one picture chooser (pick or upload) for products
      and the logo
- [x] 3.14 A store can keep its files in its own bucket, set up under Services like a payment or delivery service, and
      move back to the platform's. The platform's bucket is used until it does. Services → Files; the worker moves the
      files one at a time, and a storage that keeps files cannot be removed or pointed elsewhere

**Done when** a sample module is added by creating one folder, and no existing file changes.

### Phase 4: agents

What sets us apart. A module declares its actions once (name, what it does, its input, the permission it needs), and
they become the API, the dashboard's actions and an agent's tools at the same time. Nothing is built twice.

- [x] 4.1 Actions in `defineModule`: each with a plain description, a Zod input, a permission and whether it changes
      data, moves money or cannot be undone. Every staff endpoint is an action, marked with its `risk`
      ([docs/agents.md](docs/agents.md))
- [x] 4.2 An MCP server for each store, built from the actions that store has switched on, so Claude, ChatGPT or any
      agent connects with one address and one key
- [x] 4.3 Agent keys in the dashboard: made in one click, each with its own role, limits and expiry, cancelled at once.
      Limits are the role, the end date and the calls an hour (600 unless set, from 10 to 10,000)
- [x] 4.4 Rules for agents: reading is free; changing data follows the key's role; moving money, refunds, deleting and
      anything that cannot be undone wait for a person's approval unless the store allows it. Done as requests a person
      approves or declines under Agents → Waiting (permission `agents.approve`, and the action's own); allowing is per
      key, when it is made
- [x] 4.5 Every agent action in the audit log and on an Agents screen: who, what, when, and the result. Changes are in
      Activity under the key's name; every call, reads and refusals included, is under Agents → Calls for 90 days,
      and a change leads to what it changed ([docs/agents.md](docs/agents.md#what-agents-did))
- [x] 4.6 An assistant inside the dashboard: ask, using the same actions, with the store's own AI key (1.9). A bubble in
      the corner of every screen for people with `ai.use`; it reads with the asking person's own access, shows each
      step, links to the records it names, and only reads ([docs/agents.md](docs/agents.md#the-assistant-in-the-dashboard))
- [x] 4.10 Ask the assistant to do things: it proposes the change, checked first, as a card with exactly what will be
      sent, and nothing is done until the person confirms it, as themselves; money and final actions take a red card and
      a tick before Confirm; Activity marks it "through the assistant"
      ([docs/agents.md](docs/agents.md#the-assistant-in-the-dashboard)) (after: 4.6)
- [x] 4.7 Agents that run on their own: on a schedule or when something happens ("every morning, list orders not
      shipped"), with the same rules. Routines: each with its own agent key and role, run by the worker through the
      store's MCP address, never started by what it did itself; runs and reports kept 90 days
      ([docs/agents.md](docs/agents.md#routines))
- [x] 4.8 Guides and examples for connecting the common agents: Claude Code, Cursor, VS Code, Codex, the Claude and
      OpenAI APIs and curl, on the Agents screen with the store's address (and a new key) filled in, and example
      programs that tests run against the API ([docs/connect-agents.md](docs/connect-agents.md))
- [x] 4.9 An agent fills in the steps of a service with an API (3.9) from the service's API documentation, tries each
      step with the Test button, and leaves it for a person to check and save: **Fill in with AI** on the form, with the
      store's AI account; starting a payment, refunding or sending is tried only when the person allows it, and the AI
      never sees the key ([docs/api-services.md](docs/api-services.md#filling-it-in-from-the-documentation))
- [x] 4.11 Sign-in for agents with OAuth, so the Claude.ai and ChatGPT websites and apps can add a store as a
      connector: the person signs in, picks a role (the store is the one whose address the app was given), and the
      agent gets a key that works like any other; refresh tokens work once, a reused one stops the key
      ([docs/agents.md](docs/agents.md#signing-in-oauth))

**Done when** an agent connected with one key answers questions and makes changes in every module, within its role,
and every change shows in the audit log.

### Phase 5: charts and analytics

- [x] 5.1 A chart kit in `ui`: line, bar, area, donut, figures with the earlier period beside them, tables, in the
      new look, light and dark, Arabic and English ([docs/charts.md](docs/charts.md))
- [x] 5.2 Each module declares its figures and reports, and they appear on its screens and on Home, in the
      store's own time zone ([docs/figures.md](docs/figures.md))
- [x] 5.3 Dashboards a business arranges itself, from any module's figures, with date ranges and filters
      ([docs/dashboards.md](docs/dashboards.md))
- [x] 5.4 Reports with grouping, drill-down to the records behind a number, and export (CSV, Excel, PDF)
- [x] 5.5 Reports sent on a schedule by email or WhatsApp ([docs/report-schedules.md](docs/report-schedules.md))
- [x] 5.6 Questions in plain words ("what sold best in Dubai last month?"), answered with a chart, through the agent
      actions (Phase 4) ([docs/assistant-charts.md](docs/assistant-charts.md))
- [x] 5.7 Fast figures over years of data: summary tables kept up to date by the worker
      ([docs/summaries.md](docs/summaries.md))
- [x] 5.8 Reports as PDF made on the server, with Arabic text shaped right, attached to scheduled emails
      ([docs/reports.md](docs/reports.md#the-files)). With `pdfkit` and `bidi-js` (approved 2026-12-23)
- [x] 5.9 Pin a chart from the assistant's answer to a dashboard
      ([docs/dashboards.md](docs/dashboards.md#pinning-a-chart))

**Done when** a business owner sees how the business is doing on Home without asking anyone, and can answer a new
question in under a minute.

### Phase 6: accounting

- [x] 6.1 Chart of accounts per country, double-entry ledger, journals, periods and closing
      ([docs/accounting.md](docs/accounting.md))
- [x] 6.2 Customer invoices and supplier bills, payments, credit notes
      ([docs/invoicing.md](docs/invoicing.md))
- [x] 6.3 Bank accounts: statement import and matching, advances, one payment over many invoices
      ([docs/banking.md](docs/banking.md))
- [x] 6.4 Tax: VAT for the Gulf, GST for India, returns ready to file
      (UAE and Saudi Arabia, India, ZATCA phase 1 QR; [docs/tax.md](docs/tax.md))
- [ ] 6.5 Many currencies, with exchange rates
- [ ] 6.6 Profit and loss, balance sheet, cash flow, aged receivables and payables
- [ ] 6.7 Orders, stock and payments post to the ledger on their own
- [ ] 6.8 Export to Xero, QuickBooks and Zoho Books for businesses that keep their accountant's system

**Done when** a business's accountant closes a month and files VAT from it.

### Phase 7: stock and purchasing

Comes straight after 6.5 (2026-12-24): every trading business needs it, and 6.7 posts its stock to the ledger. 6.6 and
6.8 follow it.

- [ ] 7.1 Warehouses, locations, stock moves, transfers between warehouses
- [ ] 7.2 Stock counts, reorder points, batches and expiry dates
- [ ] 7.3 Suppliers, requests for prices, purchase orders, goods received, supplier bills (6.2)
- [ ] 7.4 Stock value and its postings (6.7)

### Phase 8: CRM

- [ ] 8.1 Leads and a sales pipeline, quotations that become orders
- [ ] 8.2 Customer groups, follow-ups, activities and sales people
- [ ] 8.3 Email and WhatsApp from the customer's page

### Phase 9: selling

- [ ] 9.1 Catalog: products, options, prices per country and currency, pictures (from the media library, 3.13),
      languages including right to left
- [x] 9.1a Variants: options such as Colour and Size, every choice a variant with its own SKU, barcode, price and
      picture, sold and ordered by variant, edited in the dashboard, chosen on the website, with figures and reports
      by variant and option (docs/variants.md)
- [ ] 9.2 Cart, checkout, delivery, tax and discounts
- [ ] 9.3 Payments: cash on delivery first, then gateways for the Gulf and India (S.4, S.5)
- [ ] 9.4 Orders, shipments, returns and refunds
- [ ] 9.5 Customers and privacy tools (S.8)
- [ ] 9.6 Invoices and receipts (6.2)

**Done when** the first customer takes real orders on it.

### Phase 10: the storefront kit

- [ ] 10.1 The typed SDK, generated from the API
- [ ] 10.2 The starter theme: fast, search-friendly, Arabic and English
- [ ] 10.3 Theme settings and page editing from the dashboard
- [ ] 10.4 Own domains with automatic HTTPS
- [ ] 10.5 Product search that forgives spelling mistakes

**Done when** an outside developer builds a working store using only the documentation.

### Phase 11: sign-up, plans and billing

Free at first. Every account has a plan from the start (Free), so paid plans are switched on later.

- [ ] 11.1 Sign-up and a setup guide: business, products, payments, delivery, website
- [ ] 11.2 Plans and their limits as data: the Free plan first, everything open
- [ ] 11.3 Paid plans, trial, billing, and what happens when a payment fails (when we start charging)
- [ ] 11.4 Import from Odoo, Zoho, Shopify, WooCommerce and CSV, and export of all of a business's data
- [ ] 11.5 Help pages, a status page and support access that is recorded
- [ ] 11.6 A ready-made Docker image for businesses on their own servers, with their plugins loaded from a plugins
      folder (3.7), and paid support for it

**Done when** a business starts without speaking to us.

### Phase 12: apps

- [ ] 12.1 App registration, installation, permissions and removal
- [ ] 12.2 Webhooks for every important event, with a delivery log and resending
- [ ] 12.3 App screens inside the dashboard
- [ ] 12.4 Custom fields on products, customers and orders, owned by the app that made them
- [ ] 12.5 Developer documentation, test stores and API versioning with a stated end date for old versions
- [ ] 12.6 An app list, with a review before an app is shown

**Done when** an outside developer publishes an app and a store installs it, with no help from us.

### Phase 13: social and AI

- [ ] 13.1 One inbox for WhatsApp, Instagram and Facebook, with orders made from a chat
- [ ] 13.2 Post scheduling and results
- [ ] 13.3 AI replies suggested to staff, from the store's own products and policies
- [ ] 13.4 AI calls that confirm cash-on-delivery orders: confirm, change the date, cancel, or hand over to a person
- [ ] 13.5 AI help for staff: product texts, translation, and questions about their sales

AI rules: it works through the same API and permissions as an app. Moving money, refunds and cancellations need clear
limits or a person's approval. Every action is recorded. Customers are told when they are talking to an AI, and calling
and recording rules are checked for each country.

### Phase 14: the rest of the business

One area at a time, each finished and easy before the next: HR, leave and expenses; payroll per country; projects,
tasks and timesheets; helpdesk; point of sale; manufacturing (bills of materials, work orders); maintenance; documents
and e-signatures; budgets. Each one is a module with its actions for agents (Phase 4) and its figures (Phase 5).

### Security, beside every phase

Not a phase to wait for: each part is done as soon as what it protects exists, and all of it before the first real
business's data is on the platform.

- [ ] S.1 to S.3, S.7, S.9 to S.12

**Done when** the store-separation tests and scans run on every pull request, and a backup has been restored.

## Left out for now

Our own payment processing, a drag-and-drop website builder, and running outside developers' code inside our hosted backend (they build apps instead).

## Done, for every feature

- Type check, lint, tests and build pass
- Store separation is tested for any new store data
- Permissions are declared, and the change is in the audit log where it matters
- Its actions are declared, so agents can use them (from Phase 4)
- Its figures are declared, so they show in charts (from Phase 5)
- It looks right in the dashboard's look, light and dark, and on a phone (from Phase 2)
- It works in Arabic and English
- The API documentation and the SDK are up to date
- No secrets or personal data in logs or Git

## Next steps

1. Finish 6.5, many currencies, with exchange rates.
2. Phase 7, stock and purchasing (7.1 to 7.4), then 6.6 to 6.8.
3. Plugins: 3.6 and 3.7.
4. Settle the rest of 0.2 (Counterhouse's trademark, domain and logo) and 0.3 (the first customer).
