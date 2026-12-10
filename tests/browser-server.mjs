import { createServer } from 'node:http';
import { newDb } from 'pg-mem';
import { Store } from '../dist/server/store.js';
import { createApplication } from '../dist/server/app.js';

const { Pool } = newDb().adapters.createPg();
const store = new Store(new Pool());
await store.init();
await store.bootstrap('testadmin', 'test-password-12345');
const application = createApplication(store);
const server = createServer(application.app);
application.attachWebSocket(server);
server.listen(41730, '127.0.0.1');
