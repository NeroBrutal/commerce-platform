import { join } from 'node:path';
import {
  Database,
  KeycloakAccounts,
  loadModules,
  OutsideCalls,
  PublicAddress,
  S3Storage,
  SecretBox,
  TokenVerifier,
  type CoreParts,
} from '@commerce/core';
import type { z } from 'zod';
import { MODULES_FOLDER, type apiConfig } from './config.js';

/** Connects the platform to its database, sign-in service and installed modules. */
export async function connect(config: z.output<typeof apiConfig>): Promise<CoreParts> {
  return {
    db: new Database(config.DATABASE_URL),
    tokens: TokenVerifier.remote({
      issuer: config.AUTH_ISSUER,
      audience: config.AUTH_AUDIENCE,
      keysUrl: `${config.AUTH_INTERNAL_URL}/protocol/openid-connect/certs`,
    }),
    accounts: new KeycloakAccounts({
      realmUrl: config.AUTH_INTERNAL_URL,
      clientId: 'commerce-accounts',
      clientSecret: config.AUTH_ACCOUNTS_SECRET,
    }),
    modules: await loadModules(join(MODULES_FOLDER, 'dist')),
    secrets: new SecretBox(config.ENCRYPTION_KEY),
    address: new PublicAddress(config.API_URL),
    outside: new OutsideCalls({ allowLocal: config.OUTSIDE_CALLS_ALLOW_LOCAL }),
    storage: storageFrom(config),
  };
}

export function storageFrom(config: z.output<typeof apiConfig>): S3Storage {
  return new S3Storage({
    ...(config.STORAGE_ENDPOINT ? { endpoint: config.STORAGE_ENDPOINT } : {}),
    ...(config.STORAGE_URL ? { linkEndpoint: config.STORAGE_URL } : {}),
    region: config.STORAGE_REGION,
    accessKey: config.STORAGE_ACCESS_KEY,
    secret: config.STORAGE_SECRET,
    buckets: { public: config.STORAGE_PUBLIC_BUCKET, private: config.STORAGE_PRIVATE_BUCKET },
    publicUrl: config.STORAGE_PUBLIC_URL,
    pathStyle: config.STORAGE_PATH_STYLE,
  });
}
