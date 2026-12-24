# Contributing

Thank you for helping. Bug reports, fixes, documentation and new modules are all welcome.

## Before you start

- **A bug:** open an issue with what you did, what you expected and what happened. Leave out real customer data.
- **A new feature or a bigger change:** open an issue first and say what you plan, so it fits [PLAN.md](PLAN.md) and
  nobody does the same work twice.
- **A security problem:** never in a public issue. See [SECURITY.md](SECURITY.md).
- **A new dependency:** say why in the issue first. Each one is checked for upkeep and licence before it is added.

## Set up

You need Docker and Node.js 24 or newer.

```sh
npm install
./setup
```

`./setup` starts the database and the other services, and prints the dashboard's address and sign-in.
[docs/how-it-works.md](docs/how-it-works.md) explains the parts.

## Rules every change follows

- **Stores stay apart.** Every table with a store's data has `store_id` and is read inside the store's transaction.
  New store data comes with a test showing one store cannot see or change another's.
- **Migrations are never edited** once they have run. Write a new file.
- **Money is a whole number** of the currency's smallest unit, with its currency: 8900 is AED 89.00. Never a float.
- **Every endpoint declares** who may use it, what it takes and what it returns (`@Endpoint`), so agents can use it too.
- **Modules use each other only through `public.ts`**. The check fails on any other import.
- **Every word on screen is in English and Arabic**, and screens work right to left, in light and dark, and on a phone.
- **No secrets or personal data** in code, logs, tests or commits. New settings go in `.env.example` with no value.
- **Tests never call real outside services.** Use the test services in `modules/test-services`.
- **Facts need a source.** Tax rules, rates and legal texts are checked against the official text, which is named in
  the docs.

[docs/modules.md](docs/modules.md) has the details for modules.

## Send a change

1. Fork the repository and make a branch from `main`: `feat/<short-name>`, `fix/<short-name>` or `docs/<short-name>`.
2. Keep it to one thing, with tests and the docs it changes.
3. Run the checks:

   ```sh
   npm run check              # formatting, lint, types and unit tests
   npm run test:integration   # against the database ./setup started
   ```

4. Open a pull request into `main` that says what changed, why, and how you checked it. Add screenshots for screen
   changes.

## Licence of contributions

The project is under the [GNU Affero General Public License v3.0](LICENSE). By sending a contribution you agree that it
is shared under the same licence.
