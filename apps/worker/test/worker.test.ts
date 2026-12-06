import { describe, expect, it } from 'vitest';
import { setTimeout as sleep } from 'node:timers/promises';
import { claimJobs, createOrder, getOrder, payOrder, requestRefund } from '@fena/orders';
import type { WorkerConfig } from '../src/config';
import { createHandlers } from '../src/handlers';
import { createWorker } from '../src/worker';
import { FlakyMailer, FlakyProvider, setupWorkerTest, silentLog } from './helpers';

const t = setupWorkerTest();

describe('queueing the confirmation email', () => {
  it('queues exactly one email job in the same transaction as a successful payment', async () => {
    const order = await createOrder(t.db, { email: 'alice.smith@example.com', items: [{ productId: 'prd_009', quantity: 1 }] });

    await payOrder(t.db, order.id, { outcome: 'failed' });
    expect(await t.jobsFor(order.id)).toHaveLength(0); // nothing for a failed attempt

    await payOrder(t.db, order.id, { outcome: 'succeeded' });
    const jobs = await t.jobsFor(order.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ type: 'send_order_confirmation', status: 'pending', attempts: 0 });
  });

  it('queues nothing when the payment is rejected (e.g. after the deadline)', async () => {
    const order = await createOrder(t.db, { email: 'alice.smith@example.com', items: [{ productId: 'prd_009', quantity: 1 }] });
    await t.makeOverdue(order.id);
    await expect(payOrder(t.db, order.id, { outcome: 'succeeded' })).rejects.toThrow('expired');
    expect(await t.jobsFor(order.id)).toHaveLength(0);
  });
});

describe('sending the confirmation email', () => {
  it('sends the email with the order details and marks the job completed', async () => {
    const order = await t.paidOrder('liam.murphy@example.com', 'prd_005');
    expect(await t.runner().runOnce()).toBe(1);

    const [email] = await t.emailsFor(order.id);
    expect(email).toMatchObject({ to: 'liam.murphy@example.com', subject: `Your order #${order.number} is confirmed` });
    expect(email!.text).toContain('1 × Wireless Headphones @ €149.99');
    expect(email!.text).toContain('VAT (23%): €34.50');
    expect(email!.text).toContain('Total paid: €184.49');

    const after = await getOrder(t.db, order.id);
    expect(after.backgroundTasks).toEqual([
      expect.objectContaining({ type: 'send_order_confirmation', status: 'completed', attempts: 1, lastError: null }),
    ]);
  });

  it('retries temporary failures without affecting the paid order', async () => {
    const order = await t.paidOrder();
    const mailer = new FlakyMailer(t.realMailer(), 2);
    const runner = t.runner({ mailer });

    await runner.runOnce();
    const [afterFailure] = await t.jobsFor(order.id);
    expect(afterFailure).toMatchObject({ status: 'pending', attempts: 1, lastError: 'temporary failure #1' });
    expect(await t.orderStatus(order.id)).toBe('paid'); // payment unaffected

    await runner.runOnce();
    await runner.runOnce();
    const [job] = await t.jobsFor(order.id);
    expect(job).toMatchObject({ status: 'completed', attempts: 3 });
    expect(await t.emailsFor(order.id)).toHaveLength(1);
  });

  it('waits for the backoff delay before retrying', async () => {
    const order = await t.paidOrder();
    const runner = t.runner({ mailer: new FlakyMailer(t.realMailer(), 1), retryBaseMs: 60_000 });

    expect(await runner.runOnce()).toBe(1); // fails
    expect(await runner.runOnce()).toBe(0); // not due for another minute
    const [job] = await t.jobsFor(order.id);
    expect(job!.runAt.getTime() - Date.now()).toBeGreaterThan(40_000);
  });

  it('gives up after the maximum attempts and leaves the failure visible, keeping the order paid', async () => {
    const order = await t.paidOrder();
    const runner = t.runner({ mailer: new FlakyMailer(t.realMailer(), Infinity) });

    for (let i = 0; i < 10; i++) await runner.runOnce();

    const [job] = await t.jobsFor(order.id);
    expect(job).toMatchObject({ status: 'dead', attempts: 6 });
    expect(job!.lastError).toContain('temporary failure');
    expect(await t.orderStatus(order.id)).toBe('paid');
    expect(await t.emailsFor(order.id)).toHaveLength(0);
  });

  it('picks up a job again if its worker crashed mid-way, without storing the email twice', async () => {
    const order = await t.paidOrder();

    // A worker claims the job and sends the email, then dies before marking it done.
    const [claimed] = await claimJobs(t.db, { limit: 1, leaseMs: 60_000 });
    await createHandlers({ db: t.db, mailer: t.realMailer(), paymentProvider: new FlakyProvider(0) }).send_order_confirmation(claimed!);

    expect(await t.runner().runOnce()).toBe(0); // still leased to the "dead" worker
    await t.expireLeases();
    expect(await t.runner().runOnce()).toBe(1); // taken over

    const [job] = await t.jobsFor(order.id);
    expect(job).toMatchObject({ status: 'completed', attempts: 2 });
    expect(await t.emailsFor(order.id)).toHaveLength(1);
  });

  it('never processes a job twice when several workers run at once', async () => {
    const orders = [];
    for (let i = 0; i < 12; i++) orders.push(await t.paidOrder());

    const runners = [t.runner({ concurrency: 3 }), t.runner({ concurrency: 3 }), t.runner({ concurrency: 3 })];
    let processed = 0;
    while (true) {
      const counts = await Promise.all(runners.map((r) => r.runOnce()));
      const batch = counts.reduce((a, b) => a + b, 0);
      if (batch === 0) break;
      processed += batch;
    }

    expect(processed).toBe(12);
    for (const order of orders) {
      expect(await t.emailsFor(order.id)).toHaveLength(1);
      expect((await t.jobsFor(order.id))[0]).toMatchObject({ status: 'completed', attempts: 1 });
    }
  });
});

describe('processing refunds', () => {
  it('completes a requested refund, retrying provider errors, and returns the stock', async () => {
    const order = await t.paidOrder('alice.smith@example.com', 'prd_006');
    await requestRefund(t.db, order.id);
    expect(await t.stockOf('prd_006')).toBe(1);

    const provider = new FlakyProvider(1);
    const runner = t.runner({ provider });
    await runner.runOnce(); // confirmation email + refund (provider fails)
    expect(await t.orderStatus(order.id)).toBe('refund_pending');

    await runner.runOnce();
    expect(await t.orderStatus(order.id)).toBe('refunded');
    expect(await t.stockOf('prd_006')).toBe(2);
    expect(provider.calls).toBe(2);
  });

  it('does not call the provider again if the refund was already completed', async () => {
    const order = await t.paidOrder();
    await requestRefund(t.db, order.id);
    const provider = new FlakyProvider(0);
    await t.runner({ provider }).runOnce();

    const [refundJob] = (await t.jobsFor(order.id)).filter((j) => j.type === 'process_refund');
    await createHandlers({ db: t.db, mailer: t.realMailer(), paymentProvider: provider }).process_refund(refundJob!);
    expect(provider.calls).toBe(1);
  });
});

describe('the worker process', () => {
  const config: WorkerConfig = {
    DATABASE_URL: process.env.DATABASE_URL!,
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    WORKER_POLL_INTERVAL_MS: 20,
    WORKER_CONCURRENCY: 5,
    EXPIRY_SWEEP_INTERVAL_MS: 20,
    JOB_RETRY_BASE_MS: 0,
    EMAIL_FAILURE_RATE: 0,
    REFUND_FAILURE_RATE: 0,
    REFUND_DELAY_MS: 0,
  };

  async function waitFor(check: () => Promise<boolean>, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error('condition not met in time');
      await sleep(20);
    }
  }

  it('expires overdue orders and sends emails on its own, then stops cleanly', async () => {
    const unpaid = await createOrder(t.db, { email: 'alice.smith@example.com', items: [{ productId: 'prd_010', quantity: 1 }] });
    const paid = await t.paidOrder();
    await t.makeOverdue(unpaid.id);

    const worker = createWorker(t.db, config, silentLog);
    worker.start();
    try {
      await waitFor(async () => (await t.orderStatus(unpaid.id)) === 'expired');
      await waitFor(async () => (await t.emailsFor(paid.id)).length === 1);
    } finally {
      await worker.stop();
    }
    expect(await t.stockOf('prd_010')).toBe(1);
  });
});
