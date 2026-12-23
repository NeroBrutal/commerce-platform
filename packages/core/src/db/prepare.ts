import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

export interface PrepareOptions {
  /** A Postgres administrator. Used here only, never by the running apps. */
  adminUrl: string;
  /** The database to prepare. */
  database: string;
  passwords: { owner: string; api: string; worker: string };
  /** Each module's id and its folder of migrations, required modules first. */
  modules: { id: string; migrations: string }[];
  /** The sign-in service's own database and role, when it shares this server. */
  identity?: { database: string; password: string };
}

export function databaseUrl(adminUrl: string, user: string, password: string, database: string): string {
  const url = new URL(adminUrl);
  url.username = user;
  url.password = password;
  url.pathname = `/${database}`;
  return url.toString();
}

/**
 * Creates the roles and databases when missing, then runs the migrations. Safe to run on every start.
 *
 *   commerce_owner   owns the tables and runs migrations
 *   commerce_api     the API: held to one store at a time by the row policies
 *   commerce_worker  passes events on, and forgets agents' calls after 90 days; it can reach nothing else
 */
export async function prepareDatabase(options: PrepareOptions): Promise<void> {
  const { adminUrl, database, passwords, modules, identity } = options;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    // Two processes may start at once (tests do): one at a time through here.
    await admin.query('select pg_advisory_lock(726001)');
    await ensureRole(admin, 'commerce_owner', passwords.owner);
    await ensureRole(admin, 'commerce_api', passwords.api);
    await ensureRole(admin, 'commerce_worker', passwords.worker);
    await ensureDatabase(admin, database, 'commerce_owner');
    await admin.query(`grant connect on database ${pg.escapeIdentifier(database)} to commerce_api, commerce_worker`);
    if (identity) {
      await ensureRole(admin, 'commerce_identity', identity.password);
      await ensureDatabase(admin, identity.database, 'commerce_identity');
    }
  } finally {
    await admin.end();
  }

  const owner = new pg.Client({
    connectionString: databaseUrl(adminUrl, 'commerce_owner', passwords.owner, database),
  });
  await owner.connect();
  try {
    await owner.query('grant usage on schema public to commerce_api, commerce_worker');
    // Two processes may start at once: one migrates, the other waits and finds nothing left to do.
    await owner.query('select pg_advisory_lock(726002)');
    await migrate(drizzle(owner), { migrationsFolder: MIGRATIONS });
    // A core migration that forgot to protect a new store table is caught here, before any module runs.
    await owner.query('select protect_store_tables()');
    for (const module of modules) await migrateModule(owner, module.id, module.migrations);
    await assertStoreTables(owner);
  } finally {
    await owner.end();
  }
}

async function ensureRole(client: pg.Client, name: string, password: string): Promise<void> {
  const { rowCount } = await client.query('select 1 from pg_roles where rolname = $1', [name]);
  const verb = rowCount ? 'alter' : 'create';
  await client.query(
    `${verb} role ${pg.escapeIdentifier(name)} login nosuperuser nobypassrls nocreatedb nocreaterole password ${pg.escapeLiteral(password)}`,
  );
}

async function ensureDatabase(client: pg.Client, name: string, owner: string): Promise<void> {
  const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [name]);
  if (!rowCount) {
    await client.query(`create database ${pg.escapeIdentifier(name)} owner ${pg.escapeIdentifier(owner)}`);
  }
  await client.query(`revoke all on database ${pg.escapeIdentifier(name)} from public`);
}

async function migrateModule(client: pg.Client, module: string, folder: string): Promise<void> {
  if (!existsSync(folder)) return;
  const files = (await readdir(folder)).filter((file) => file.endsWith('.sql')).sort();
  const { rows } = await client.query<{ name: string; checksum: string }>(
    'select name, checksum from module_migrations where module = $1',
    [module],
  );
  const applied = new Map(rows.map((row) => [row.name, row.checksum]));
  for (const name of files) {
    const sql = await readFile(join(folder, name), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    if (applied.has(name)) {
      if (applied.get(name) !== checksum) {
        throw new Error(`modules/${module}/migrations/${name} was changed after it ran. Add a new migration instead.`);
      }
      continue;
    }
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('select protect_store_tables()');
      await client.query('insert into module_migrations (module, name, checksum) values ($1, $2, $3)', [
        module,
        name,
        checksum,
      ]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw new Error(`modules/${module}/migrations/${name} failed: ${(error as Error).message}`, { cause: error });
    }
  }
}

/**
 * Tables that hold no store's data. Anything else must have a store_id, or preparing the database stops.
 * `oauth_clients`: apps that registered to sign in, only a name and where to send people back; what they get in a store
 * is that store's (`agent_keys`, `agent_tokens`).
 */
const SHARED_TABLES = ['platform_settings', 'users', 'stores', 'module_migrations', 'oauth_clients'];

async function assertStoreTables(client: pg.Client): Promise<void> {
  const { rows } = await client.query<{ relname: string }>(
    `select c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname <> all($1)
       and not (c.relrowsecurity and c.relforcerowsecurity
                and exists (select 1 from pg_policies p where p.tablename = c.relname and p.policyname = 'own_store'))`,
    [SHARED_TABLES],
  );
  if (rows.length > 0) {
    throw new Error(`These tables have no store_id, so they are open to every store: ${rows.map((r) => r.relname)}`);
  }
}
