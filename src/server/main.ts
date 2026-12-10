import { createServer } from 'node:http';
import pg from 'pg';
import { createApplication } from './app.js';
import { Store } from './store.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl && (!process.env.PGHOST || !process.env.PGUSER || !process.env.PGPASSWORD || !process.env.PGDATABASE)) {
  throw new Error('Set DATABASE_URL or PGHOST, PGUSER, PGPASSWORD and PGDATABASE');
}
const port = Number(process.env.PORT ?? 3000);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535');

const pool = databaseUrl ? new pg.Pool({ connectionString: databaseUrl }) : new pg.Pool();
const store = new Store(pool);
await store.init();
await store.bootstrap(process.env.BOOTSTRAP_USERNAME, process.env.BOOTSTRAP_PASSWORD);
const { app, attachWebSocket } = createApplication(store);
const server = createServer(app);
const wss = attachWebSocket(server);
server.listen(port, '0.0.0.0', () => console.log(`Trivium listening on port ${port}`));

async function shutdown(): Promise<void> {
  for (const socket of wss.clients) socket.terminate();
  wss.close();
  server.close();
  await pool.end();
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
