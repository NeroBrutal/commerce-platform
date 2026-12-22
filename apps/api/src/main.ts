import { readConfig } from '@commerce/core';
import { createApp } from './app.js';
import { apiConfig } from './config.js';
import { connect } from './parts.js';

const config = readConfig(apiConfig);
const parts = await connect(config);
// Refuses to start without its files, rather than failing on the first upload.
await parts.storage.check();
const app = await createApp(parts, { docs: config.API_DOCS });
await app.listen(config.PORT);
console.log(`API ready at ${config.API_URL} with ${parts.modules.all.map((m) => m.id).join(', ')}`);
