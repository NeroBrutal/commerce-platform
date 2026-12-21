/** Creates the database roles and tables, and brings them up to date. Runs before anything else on every start. */
import { join } from 'node:path';
import { loadModules, prepareDatabase, readConfig } from '@commerce/core';
import { MODULES_FOLDER, prepareConfig } from '../config.js';

const config = readConfig(prepareConfig);
const modules = await loadModules(join(MODULES_FOLDER, 'dist'));
await prepareDatabase({
  adminUrl: config.DATABASE_ADMIN_URL,
  database: config.DATABASE_NAME,
  passwords: {
    owner: config.DATABASE_OWNER_PASSWORD,
    api: config.DATABASE_API_PASSWORD,
    worker: config.DATABASE_WORKER_PASSWORD,
  },
  modules: modules.all.map(({ id }) => ({ id, migrations: join(MODULES_FOLDER, id, 'migrations') })),
  ...(config.DATABASE_IDENTITY_PASSWORD
    ? { identity: { database: 'identity', password: config.DATABASE_IDENTITY_PASSWORD } }
    : {}),
});
console.log('Database ready');
