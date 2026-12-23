import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Accounts,
  Database,
  databaseUrl,
  loadModules,
  makeWebsiteKey,
  MemoryStorage,
  OutsideCalls,
  prepareDatabase,
  PublicAddress,
  SecretBox,
  StoreStorage,
  TokenVerifier,
  type NewAccount,
} from '@commerce/core';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import pg from 'pg';
import { createApp } from '../../apps/api/dist/app.js';
import { bootstrap } from '../../apps/api/dist/bootstrap.js';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** TEST_DATABASE_URL, or the database ./setup started on this machine. */
function adminUrl(): string {
  if (process.env['TEST_DATABASE_URL']) return process.env['TEST_DATABASE_URL'];
  const file = join(root, '.env');
  if (!existsSync(file)) throw new Error('Run ./setup first, or set TEST_DATABASE_URL to a Postgres administrator');
  const setting = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(readFileSync(file, 'utf8'))?.[1];
  return `postgres://postgres:${setting('DATABASE_ADMIN_PASSWORD')}@127.0.0.1:${setting('DATABASE_PORT')}/postgres`;
}

/** Remembers the accounts it was asked for. Nothing reaches a real sign-in service. */
export class FakeAccounts extends Accounts {
  readonly made: NewAccount[] = [];
  create(account: NewAccount): Promise<boolean> {
    if (this.made.some((each) => each.email === account.email)) return Promise.resolve(false);
    this.made.push(account);
    return Promise.resolve(true);
  }
}

export interface Reply {
  status: number;
  // The tests read many different answers; each one asserts what it needs.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

const ISSUER = 'https://sign-in.test/realms/commerce';
export const DEMO_KEY = makeWebsiteKey();
export const ADMIN = { name: 'Test Admin', email: 'admin@example.com', password: 'not-used-here-1' };

/** The whole platform on a database of its own, listening on a free port. `stop` removes the database again. */
export async function startPlatform() {
  const url = adminUrl();
  const database = `commerce_test_${randomBytes(4).toString('hex')}`;
  const modules = await loadModules(join(root, 'modules/dist'));
  // The roles belong to the whole server, so a test must not change the passwords a running platform uses. It makes
  // its own logins, which stand in for them.
  const logins = { api: `${database}_api`, worker: `${database}_worker` };
  const password = randomBytes(12).toString('hex');
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();

  await prepareDatabase({
    adminUrl: url,
    database,
    passwords: keepPasswords(),
    modules: modules.all.map(({ id }) => ({ id, migrations: join(root, 'modules', id, 'migrations') })),
  });
  for (const [kind, login] of Object.entries(logins)) {
    await admin.query(`create role ${login} login password '${password}' in role commerce_${kind}`);
    await admin.query(`grant connect on database ${database} to ${login}`);
  }

  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: 'RS256' }] });
  const accounts = new FakeAccounts();
  const db = new Database(databaseUrl(url, logins.api, password, database));
  const storage = new MemoryStorage();
  const parts = {
    db,
    accounts,
    modules,
    tokens: new TokenVerifier({ issuer: ISSUER, audience: 'commerce-api', keys }),
    secrets: new SecretBox(randomBytes(32).toString('base64')),
    address: new PublicAddress('https://api.test', 'https://dashboard.test'),
    // The tests' pretend services listen on this machine.
    outside: new OutsideCalls({ allowLocal: true, timeoutMs: 2000 }),
    // Files are kept in memory here; tests/integration/storage.test.ts tries the real storage.
    storage,
  };
  const app = await createApp(parts, { quiet: true });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  await bootstrap(app, parts, {
    adminUrl: url,
    database,
    brand: { name: 'Test platform', color: '#123456' },
    admin: ADMIN,
    demo: { websiteKey: DEMO_KEY, websiteUrl: 'http://localhost:5300' },
  });

  const token = (
    email: string,
    claims: Record<string, unknown> = {},
    { issuer = ISSUER, audience = 'commerce-api', expires = '5m' } = {},
  ) =>
    new SignJWT({ email, email_verified: true, name: email.split('@')[0], ...claims })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject((claims['sub'] as string) ?? `subject-of-${email}`)
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime(expires)
      .sign(privateKey);

  async function call(method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<Reply> {
    const response = await fetch(`${base}/v1${path}`, {
      method,
      headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  return {
    app,
    base,
    db,
    accounts,
    storage,
    /** Where each store keeps its files, as the worker uses it to move them. */
    files: app.get(StoreStorage),
    modules,
    token,
    call,
    everyStore: new Database(databaseUrl(url, logins.worker, password, database)),
    /** Calls the API as a signed-in person. */
    as: (email: string) => async (method: string, path: string, body?: unknown) =>
      call(method, path, { authorization: `Bearer ${await token(email)}` }, body),
    website:
      (key = DEMO_KEY) =>
      (path: string) =>
        call('GET', path, { 'x-website-key': key }),
    adminQuery: async (sql: string) => {
      const client = new pg.Client({
        connectionString: Object.assign(new URL(url), { pathname: database }).toString(),
      });
      await client.connect();
      try {
        return (await client.query(sql)).rows as Record<string, unknown>[];
      } finally {
        await client.end();
      }
    },
    async stop() {
      await app.close();
      await db.close();
      await this.everyStore.close();
      await admin.query(`drop database ${database} with (force)`);
      for (const login of Object.values(logins)) await admin.query(`drop role ${login}`);
      await admin.end();
    },
  };
}

export type Platform = Awaited<ReturnType<typeof startPlatform>>;

export const anId = () => randomUUID();

/** The passwords the running platform already uses, so preparing a test database leaves them as they are. */
function keepPasswords() {
  const file = join(root, '.env');
  const text = existsSync(file) && !process.env['TEST_DATABASE_URL'] ? readFileSync(file, 'utf8') : '';
  const setting = (name: string) => new RegExp(`^${name}=(.+)$`, 'm').exec(text)?.[1] ?? 'only-for-this-test-server';
  return {
    owner: setting('DATABASE_OWNER_PASSWORD'),
    api: setting('DATABASE_API_PASSWORD'),
    worker: setting('DATABASE_WORKER_PASSWORD'),
  };
}
