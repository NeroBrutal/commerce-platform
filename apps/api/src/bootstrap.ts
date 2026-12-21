import { databaseUrl, StoresService, stores, type CoreParts, type Person } from '@commerce/core';
import type { INestApplicationContext } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import pg from 'pg';

export interface BootstrapOptions {
  adminUrl: string;
  database: string;
  brand: { name: string; color: string };
  admin: { name: string; email: string; password: string };
  demo?: { websiteKey?: string; websiteUrl: string };
}

/** Always the same id, so running this again finds the demo store instead of making another. */
const DEMO_STORE_ID = '01900000-0000-7000-8000-00000000d3e0';

/** The first start: the platform's name, its first admin, and the demo store. Later starts find these and stop. */
export async function bootstrap(app: INestApplicationContext, parts: CoreParts, options: BootstrapOptions) {
  const admin = await firstAdmin(options);
  await parts.accounts.create({ ...options.admin, temporary: false });
  if (options.demo) await demoStore(app, parts, admin, options.demo);
}

/** Done as the database administrator, on purpose: no running app can make someone a platform admin. */
async function firstAdmin({ adminUrl, database, brand, admin }: BootstrapOptions): Promise<Person> {
  const url = new URL(adminUrl);
  const client = new pg.Client({
    connectionString: databaseUrl(adminUrl, url.username, decodeURIComponent(url.password), database),
  });
  await client.connect();
  try {
    await client.query(
      'insert into platform_settings (id, brand_name, brand_color) values (1, $1, $2) on conflict (id) do nothing',
      [brand.name, brand.color],
    );
    // Only while there is no admin yet: changing ADMIN_EMAIL later never quietly makes a second one.
    await client.query(
      `insert into users (email, name, is_platform_admin) select $1, $2, true
       where not exists (select 1 from users where is_platform_admin)
       on conflict (email) do update set is_platform_admin = true`,
      [admin.email, admin.name],
    );
    const { rows } = await client.query<{ id: string; name: string; email: string }>(
      'select id, name, email from users where is_platform_admin order by id limit 1',
    );
    const [first] = rows;
    return { userId: first!.id, name: first!.name, email: first!.email, isPlatformAdmin: true };
  } finally {
    await client.end();
  }
}

async function demoStore(
  app: INestApplicationContext,
  { db, modules }: CoreParts,
  admin: Person,
  website: { websiteKey?: string; websiteUrl: string },
): Promise<void> {
  const service = app.get(StoresService);
  const existing = await db.inStore(DEMO_STORE_ID, (tx) =>
    tx.select({ id: stores.id }).from(stores).where(eq(stores.id, DEMO_STORE_ID)),
  );
  if (existing.length > 0) return;

  await service.create(
    admin,
    {
      slug: 'cedar-and-salt',
      name: 'Cedar & Salt',
      country: 'AE',
      currency: 'AED',
      languages: ['en', 'ar'],
      brand: {
        logoUrl: null,
        color: '#8a4b2f',
        tagline: { en: 'Plain, well-made things for the home', ar: 'أشياء بسيطة متقنة الصنع لمنزلك' },
      },
    },
    { id: DEMO_STORE_ID, modules: modules.all.filter((m) => m.demo || m.onByDefault).map((m) => m.id) },
  );
  await db.inStore(DEMO_STORE_ID, async (tx) => {
    for (const module of modules.all) await module.demo?.(tx, (type) => app.get(type, { strict: false }));
  });
  if (website.websiteKey) {
    const owner = { ...admin, storeId: DEMO_STORE_ID, permissions: ['*'] };
    await service.addWebsite(owner, { name: 'Demo shop', url: website.websiteUrl }, website.websiteKey);
  }
}
