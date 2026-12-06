import { pino } from 'pino';
import { createDb } from '@fena/db';
import { loadConfig } from './config';
import { createWorker } from './worker';

const config = loadConfig();
const log = pino({
  name: 'worker',
  level: config.LOG_LEVEL,
  ...(config.NODE_ENV === 'development' && { transport: { target: 'pino-pretty' } }),
});

const { db, close } = createDb(config.DATABASE_URL, { max: config.WORKER_CONCURRENCY + 2 });
const worker = createWorker(db, config, log);
worker.start();
log.info(
  { concurrency: config.WORKER_CONCURRENCY, emailFailureRate: config.EMAIL_FAILURE_RATE, refundFailureRate: config.REFUND_FAILURE_RATE },
  'worker started',
);

// Graceful shutdown: finish running jobs, then exit. Anything unfinished is picked
// up again by another worker once its lease expires, so nothing is lost on a crash either.
let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'shutting down');
    await worker.stop();
    await close();
    process.exit(0);
  });
}
