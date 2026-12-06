import type { Database, Job, JobType } from '@fena/db';
import { completeRefund, getOrder } from '@fena/orders';
import { renderOrderConfirmation } from './email-template';
import type { Mailer } from './simulated/mailer';
import type { PaymentProvider } from './simulated/payment-provider';

export type JobHandler = (job: Job) => Promise<void>;

export interface HandlerDeps {
  db: Database;
  mailer: Mailer;
  paymentProvider: PaymentProvider;
}

/**
 * One handler per job type. Each must be safe to run more than once for the same
 * job, because a job is repeated if its worker dies before recording success.
 */
export function createHandlers({ db, mailer, paymentProvider }: HandlerDeps): Record<JobType, JobHandler> {
  return {
    async send_order_confirmation(job) {
      const order = await getOrder(db, job.orderId);
      const email = renderOrderConfirmation(order);
      await mailer.send({ jobId: job.id, orderId: order.id, to: order.customerEmail, ...email });
    },

    async process_refund(job) {
      const order = await getOrder(db, job.orderId);
      if (order.paymentStatus !== 'refund_pending') return; // already refunded by an earlier run
      await paymentProvider.refund({
        orderId: order.id,
        amountMinor: order.totalMinor,
        currency: order.currency,
        idempotencyKey: `refund-${order.id}`,
      });
      await completeRefund(db, order.id);
    },
  };
}
