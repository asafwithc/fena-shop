import type { Logger } from 'pino';
import type { Database } from '@fena/db';
import { expireDueOrders } from '@fena/orders';
import type { WorkerConfig } from './config';
import { createHandlers } from './handlers';
import { JobRunner } from './job-runner';
import { PollingLoop } from './polling-loop';
import { SimulatedMailer } from './simulated/mailer';
import { SimulatedPaymentProvider } from './simulated/payment-provider';

const EXPIRY_BATCH_SIZE = 100;

/**
 * The worker process: everything that must happen without an incoming request.
 *  - job loop:    confirmation emails and refunds from the `jobs` table
 *  - expiry loop: unpaid orders past their 10-minute deadline
 * Several workers can run at once; SKIP LOCKED keeps them from doing the same work.
 */
export function createWorker(db: Database, config: WorkerConfig, log: Logger) {
  const handlers = createHandlers({
    db,
    mailer: new SimulatedMailer(db, config.EMAIL_FAILURE_RATE),
    paymentProvider: new SimulatedPaymentProvider(config.REFUND_DELAY_MS, config.REFUND_FAILURE_RATE),
  });

  const runner = new JobRunner(
    db,
    handlers,
    { concurrency: config.WORKER_CONCURRENCY, leaseMs: 60_000, jobTimeoutMs: 30_000, retryBaseMs: config.JOB_RETRY_BASE_MS },
    log,
  );

  const loops = [
    new PollingLoop('jobs', async () => (await runner.runOnce()) > 0, config.WORKER_POLL_INTERVAL_MS, log),
    new PollingLoop(
      'expiry',
      async () => {
        const expired = await expireDueOrders(db, EXPIRY_BATCH_SIZE);
        if (expired > 0) log.info({ expired }, 'expired unpaid orders');
        return expired === EXPIRY_BATCH_SIZE; // a full batch means there may be more
      },
      config.EXPIRY_SWEEP_INTERVAL_MS,
      log,
    ),
  ];

  return {
    start: () => loops.forEach((l) => l.start()),
    /** Stops taking new work and waits for jobs already running to finish. */
    stop: () => Promise.all(loops.map((l) => l.stop())).then(() => undefined),
  };
}
