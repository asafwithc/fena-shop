import { setTimeout as sleep } from 'node:timers/promises';
import type { Currency } from '@fena/shared';

export interface RefundRequest {
  orderId: string;
  amountMinor: number;
  currency: Currency;
  /** Real providers use this to make sure a retried refund is only paid out once. */
  idempotencyKey: string;
}

export interface PaymentProvider {
  refund(request: RefundRequest): Promise<void>;
}

/** Stands in for a payment provider's refund API: it takes a moment and sometimes fails. */
export class SimulatedPaymentProvider implements PaymentProvider {
  constructor(
    private readonly delayMs: number,
    private readonly failureRate: number,
    private readonly random: () => number = Math.random,
  ) {}

  async refund(_request: RefundRequest): Promise<void> {
    if (this.delayMs > 0) await sleep(this.delayMs);
    if (this.random() < this.failureRate) {
      throw new Error('Simulated payment provider error: 503 Refund service unavailable');
    }
  }
}
