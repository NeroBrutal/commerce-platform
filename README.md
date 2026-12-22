# Commerce platform

A backend, a dashboard and a website for running one or many stores. Everything a business area needs is a module: one
folder with its tables, endpoints, permissions and screens. Add a folder and the platform has the feature.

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

## Make a module

```sh
npm install
npm run new:module -- loyalty "Loyalty" "الولاء"
./setup
```

Then switch it on under **Apps**. [docs/modules.md](docs/modules.md) explains each file.

## Where things are

|                   |                                                                        |
| ----------------- | ---------------------------------------------------------------------- |
| `modules/`        | The apps: `catalog`, `customers`, `sales`, `ai`. **Your own go here.** |
| `packages/core`   | Stores, people, roles, permissions, events, audit log, the API's rules |
| `packages/ui`     | The dashboard's building blocks, for every module's screens            |
| `apps/api`        | The API                                                                |
| `apps/worker`     | Handles events after they happen                                       |
| `apps/dashboard`  | The dashboard. It finds the modules' screens by itself                 |
| `apps/storefront` | An example website. Copy it, or build your own on the same API         |
| `infra/`          | The Docker image and the sign-in service's settings                    |

[docs/how-it-works.md](docs/how-it-works.md) explains how stores are kept apart, how sign-in works and what each secret
is for. [PLAN.md](PLAN.md) says what comes next.

## Checks

```sh
npm run check               # formatting, lint, types and unit tests
npm run test:integration    # against a real database: the one ./setup started, or TEST_DATABASE_URL
```
