import { fileURLToPath } from 'node:url';
import { hexColor, storageConfig } from '@commerce/core';
import { z } from 'zod';

const secret = (length: number) => z.string().min(length, `Use at least ${length} characters`);

export const MODULES_FOLDER = fileURLToPath(new URL('../../../modules', import.meta.url));

/** What the API needs to run. */
export const apiConfig = storageConfig.extend({
  PORT: z.coerce.number().int().default(5100),
  /** Where people and websites reach this API. */
  API_URL: z.url(),
  /** Where people reach the dashboard: apps that sign in to a store send them there to allow it. */
  DASHBOARD_URL: z.url(),
  DATABASE_URL: z.url(),
  /** The sign-in address people see, which every token names as its issuer. */
  AUTH_ISSUER: z.url(),
  /** The same service as this server reaches it. */
  AUTH_INTERNAL_URL: z.url(),
  AUTH_AUDIENCE: z.string().default('commerce-api'),
  AUTH_ACCOUNTS_SECRET: secret(20),
  ENCRYPTION_KEY: z.string().min(1),
  API_DOCS: z.stringbool().default(false),
  /** Only for trying services on this machine: lets the platform call local and private addresses. */
  OUTSIDE_CALLS_ALLOW_LOCAL: z.stringbool().default(false),
  /** Only for storage on this machine: the first start makes the buckets. */
  STORAGE_MAKE_BUCKETS: z.stringbool().default(false),
});

/** What preparing the database needs. */
export const prepareConfig = z.object({
  DATABASE_ADMIN_URL: z.url(),
  DATABASE_NAME: z.string().default('commerce'),
  DATABASE_OWNER_PASSWORD: secret(20),
  DATABASE_API_PASSWORD: secret(20),
  DATABASE_WORKER_PASSWORD: secret(20),
  DATABASE_IDENTITY_PASSWORD: secret(20).optional(),
});

/** What the first start needs: the platform's name, its first admin, and the demo store. */
export const bootstrapConfig = apiConfig.extend({
  DATABASE_ADMIN_URL: z.url(),
  DATABASE_NAME: z.string().default('commerce'),
  BRAND_NAME: z.string().default('Commerce platform'),
  BRAND_COLOR: hexColor.default('#1f5f5b'),
  ADMIN_NAME: z.string().default('Admin'),
  ADMIN_EMAIL: z.email().toLowerCase(),
  ADMIN_PASSWORD: secret(12),
  DEMO_STORE: z.stringbool().default(true),
  DEMO_WEBSITE_KEY: z.string().optional(),
  STOREFRONT_URL: z.url().default('http://localhost:5300'),
});
