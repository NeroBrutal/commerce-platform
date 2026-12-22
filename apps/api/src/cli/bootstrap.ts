import { readConfig } from '@commerce/core';
import { createApp } from '../app.js';
import { bootstrap } from '../bootstrap.js';
import { bootstrapConfig } from '../config.js';
import { connect, storageFrom } from '../parts.js';

const config = readConfig(bootstrapConfig);
if (config.STORAGE_MAKE_BUCKETS) await storageFrom(config).makeBuckets();
const parts = await connect(config);
const app = await createApp(parts, { quiet: true });
await app.init();
try {
  await bootstrap(app, parts, {
    adminUrl: config.DATABASE_ADMIN_URL,
    database: config.DATABASE_NAME,
    brand: { name: config.BRAND_NAME, color: config.BRAND_COLOR },
    admin: { name: config.ADMIN_NAME, email: config.ADMIN_EMAIL, password: config.ADMIN_PASSWORD },
    ...(config.DEMO_STORE
      ? {
          demo: {
            websiteUrl: config.STOREFRONT_URL,
            ...(config.DEMO_WEBSITE_KEY ? { websiteKey: config.DEMO_WEBSITE_KEY } : {}),
          },
        }
      : {}),
  });
  console.log('Platform ready');
} finally {
  await app.close();
  await parts.db.close();
}
