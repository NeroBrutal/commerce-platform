# Commerce platform

An open-source platform for running a business: online store, orders, customers, invoices, accounting, bank and tax,
in one dashboard, in English and Arabic. It is built so AI agents can do anything a person can, with the same
permissions, and every area comes with its own charts and figures.

The aim is to cover what Odoo, SAP and Zoho cover, one business area at a time, while staying simple to use.
[PLAN.md](PLAN.md) has the whole plan and what comes next.

> **Status: early.** It is in active development and not yet used by a real business. Expect changes between versions,
> and check tax and accounting results with your accountant before relying on them.

## What it does today

| Area          | What is there                                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Stores        | Many stores on one installation, kept apart by the database ([how](docs/how-it-works.md)); staff roles, permissions and an activity log         |
| Products      | A catalog with variants such as colour and size, pictures in a media library ([variants](docs/variants.md), [files](docs/files.md))             |
| Sales         | Orders and customers, and an example website built on the same API                                                                              |
| Invoicing     | Invoices, bills, credit notes, payments, advances and PDFs ([invoicing](docs/invoicing.md))                                                     |
| Accounting    | Charts of accounts by country, a double-entry ledger, journals, lock dates and the year-end close ([accounting](docs/accounting.md))            |
| Bank          | Statement import from CSV, matching with suggestions and rules ([banking](docs/banking.md))                                                     |
| Tax           | UAE and Saudi VAT, India GST, tax invoices with the ZATCA QR code, returns ready to file ([tax](docs/tax.md))                                   |
| Insights      | Figures beside the earlier period, dashboards, reports, and reports sent on a schedule ([figures](docs/figures.md), [reports](docs/reports.md)) |
| AI and agents | An assistant that answers with charts, routines on a schedule, and agents connected with one key over MCP ([agents](docs/agents.md))            |
| Services      | Payment, delivery and message services per store, connected without code ([services](docs/api-services.md))                                     |

Not there yet: stock and purchasing (next), CRM, checkout and payments on the website, HR and payroll, projects, point
of sale and manufacturing. See [PLAN.md](PLAN.md).

## Start

You need [Docker](https://docs.docker.com/get-docker/), running.

```sh
./setup
```

The first run makes the secrets, the database, the first admin and a demo store, then prints the addresses and the
sign-in. Run it again after any change: it keeps your data and applies what is new, including settings added to
`.env.example` since your `.env` was made.

Your own name, colour and admin email: change the top of `.env.example` before the first run. The name and colour can
also be changed later in the dashboard, under Settings.

|              |                              |
| ------------ | ---------------------------- |
| Dashboard    | http://localhost:5200        |
| Demo website | http://localhost:5300        |
| API docs     | http://localhost:5100/docs   |
| Files        | http://localhost:5400        |
| Stop         | `docker compose stop`        |
| Logs         | `docker compose logs -f api` |

## Add your own features

Everything is a module: one folder with its tables, endpoints, permissions and screens. Add the folder and the platform
has the feature; switch it on per store under **Apps**.

```sh
npm install
npm run new:module -- loyalty "Loyalty" "الولاء"
./setup
```

[docs/modules.md](docs/modules.md) explains each file. Two more ways are planned: plugins, which are modules loaded from
a `plugins/` folder or from npm without changing this repository (PLAN.md 3.6 and 3.7), and apps, which run on their
own servers and work through the API with the permissions a store approves (Phase 12).

## Where things are

|                   |                                                                              |
| ----------------- | ---------------------------------------------------------------------------- |
| `modules/`        | The apps: catalog, customers, sales, invoicing, accounting, banking, tax, ai |
| `packages/core`   | Stores, people, roles, permissions, events, audit log, the API's rules       |
| `packages/ui`     | The dashboard's building blocks, for every module's screens                  |
| `apps/api`        | The API                                                                      |
| `apps/worker`     | Background work: events, summaries, routines                                 |
| `apps/dashboard`  | The dashboard. It finds the modules' screens by itself                       |
| `apps/storefront` | An example website. Copy it, or build your own on the same API               |
| `examples/`       | An agent that uses the API, and a delivery service on its own server         |
| `infra/`          | The Docker image and the sign-in service's settings                          |

Built with TypeScript, NestJS, PostgreSQL with row-level security, Drizzle, Redis, Keycloak, Astro and React.

## Checks

```sh
npm run check               # formatting, lint, types and unit tests
npm run test:integration    # against a real database: the one ./setup started, or TEST_DATABASE_URL
```

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up, the rules every change
follows, and how to send it. Report security problems privately, as [SECURITY.md](SECURITY.md) says, never in a public
issue.

## Licence

[GNU Affero General Public License v3.0](LICENSE). You may use, change and share it. If you run a changed copy as a
service for others, you must offer those users its source code under the same licence.

The bundled Noto Sans fonts are under the SIL Open Font License ([OFL.txt](packages/core/assets/fonts/OFL.txt)).
