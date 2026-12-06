import type { PricingError } from '@fena/shared';

export type OrderErrorCode =
  | 'CUSTOMER_NOT_FOUND'
  | 'PRICING_FAILED'
  | 'ORDER_NOT_FOUND'
  | 'ORDER_NOT_PAYABLE'
  | 'ORDER_EXPIRED'
  | 'REFUND_NOT_ALLOWED'
  | 'IDEMPOTENCY_KEY_REUSED';

/** Maps each business error to an HTTP status, so routes stay thin. */
const HTTP_STATUS: Record<OrderErrorCode, number> = {
  CUSTOMER_NOT_FOUND: 422,
  PRICING_FAILED: 422,
  ORDER_NOT_FOUND: 404,
  ORDER_NOT_PAYABLE: 409,
  ORDER_EXPIRED: 409,
  REFUND_NOT_ALLOWED: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
};

/** An expected business failure (as opposed to a bug or an outage). */
export class OrderError extends Error {
  readonly httpStatus: number;

  constructor(
    readonly code: OrderErrorCode,
    message: string,
    readonly details?: PricingError[],
  ) {
    super(message);
    this.name = 'OrderError';
    this.httpStatus = HTTP_STATUS[code];
  }
}
