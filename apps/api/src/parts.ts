import { join } from 'node:path';
import {
  Database,
  KeycloakAccounts,
  loadModules,
  OutsideCalls,
  PublicAddress,
  storageFrom,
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
    address: new PublicAddress(config.API_URL, config.DASHBOARD_URL),
    outside: new OutsideCalls({ allowLocal: config.OUTSIDE_CALLS_ALLOW_LOCAL }),
    storage: storageFrom(config),
  };
}
