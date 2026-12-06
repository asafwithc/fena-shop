import { createDb } from '@fena/db';
import { buildApp } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);

const app = buildApp(
  { db },
  {
    logger: {
      level: config.LOG_LEVEL,
      ...(config.NODE_ENV === 'development' && { transport: { target: 'pino-pretty' } }),
    },
  },
);

// Stateless: any number of these can run behind a load balancer.
await app.listen({ port: config.API_PORT, host: config.API_HOST });

// Graceful shutdown: stop taking requests, finish in-flight ones, then release the DB pool.
let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await close();
    process.exit(0);
  });
}
