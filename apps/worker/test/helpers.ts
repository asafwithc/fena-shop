import { afterAll, beforeEach } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { pino } from 'pino';
import { createDb, emails, jobs, orders, products, seed, truncateAll } from '@fena/db';
import { createOrder, payOrder } from '@fena/orders';
import { createHandlers } from '../src/handlers';
import { JobRunner } from '../src/job-runner';
import type { Mailer, OutgoingEmail } from '../src/simulated/mailer';
import { SimulatedMailer } from '../src/simulated/mailer';
import type { PaymentProvider } from '../src/simulated/payment-provider';

export const silentLog = pino({ level: 'silent' });

/** A mailer that fails the first `failures` sends, then delivers through the real simulated mailer. */
export class FlakyMailer implements Mailer {
  calls = 0;
  constructor(
    private readonly inner: Mailer,
    private readonly failures: number,
  ) {}
  async send(email: OutgoingEmail) {
    this.calls++;
    if (this.calls <= this.failures) throw new Error(`temporary failure #${this.calls}`);
    await this.inner.send(email);
  }
}

/** A payment provider that fails the first `failures` refunds. */
export class FlakyProvider implements PaymentProvider {
  calls = 0;
  constructor(private readonly failures: number) {}
  async refund() {
    this.calls++;
    if (this.calls <= this.failures) throw new Error(`provider down #${this.calls}`);
  }
}

export function setupWorkerTest() {
  const handle = createDb(process.env.DATABASE_URL!, { max: 15 });
  const { db } = handle;

  beforeEach(async () => {
    await truncateAll(db);
    await seed(db);
  });
  afterAll(() => handle.close());

  const realMailer = () => new SimulatedMailer(db, 0);

  return {
    db,
    realMailer,

    /** A job runner with no retry delay, so tests can run attempts back to back. */
    runner(opts: { mailer?: Mailer; provider?: PaymentProvider; retryBaseMs?: number; concurrency?: number } = {}) {
      const handlers = createHandlers({
        db,
        mailer: opts.mailer ?? realMailer(),
        paymentProvider: opts.provider ?? new FlakyProvider(0),
      });
      return new JobRunner(
        db,
        handlers,
        { concurrency: opts.concurrency ?? 5, leaseMs: 60_000, jobTimeoutMs: 5_000, retryBaseMs: opts.retryBaseMs ?? 0 },
        silentLog,
      );
    },

    async paidOrder(email = 'alice.smith@example.com', productId = 'prd_009') {
      const order = await createOrder(db, { email, items: [{ productId, quantity: 1 }] });
      return payOrder(db, order.id, { outcome: 'succeeded' });
    },

    jobsFor: (orderId: string) => db.select().from(jobs).where(eq(jobs.orderId, orderId)),
    emailsFor: (orderId: string) => db.select().from(emails).where(eq(emails.orderId, orderId)),

    async orderStatus(orderId: string) {
      const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
      return row!.paymentStatus;
    },

    async stockOf(productId: string) {
      const [row] = await db.select({ inStock: products.inStock }).from(products).where(eq(products.id, productId));
      return row!.inStock;
    },

    async makeOverdue(orderId: string) {
      await db.update(orders).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(orders.id, orderId));
    },

    /** Simulates a worker that took a job and then crashed: the job stays "running" with an expired lease. */
    async expireLeases() {
      await db.update(jobs).set({ lockedUntil: sql`now() - interval '1 second'` }).where(eq(jobs.status, 'running'));
    },
  };
}
