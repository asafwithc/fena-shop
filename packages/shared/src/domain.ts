// Domain vocabulary shared by the API, worker and web app.
// Pure TypeScript only: no Node or browser APIs, so it runs everywhere.

export const COUNTRIES = ['GB', 'IE'] as const;
export type Country = (typeof COUNTRIES)[number];

export const CURRENCIES = ['GBP', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CATEGORIES = ['furniture', 'electronics'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Standard VAT rate per delivery country, in basis points (2000 = 20%). */
export const VAT_RATE_BPS: Record<Country, number> = {
  GB: 2000,
  IE: 2300,
};

/** How long an order may stay unpaid before it expires. */
export const PAYMENT_WINDOW_MINUTES = 10;

/** Describes the order itself. */
export const ORDER_STATUSES = ['awaiting_payment', 'confirmed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Describes the money. Failed attempts are kept in payment_attempts; the order stays `pending`. */
export const PAYMENT_STATUSES = ['pending', 'paid', 'expired', 'refund_pending', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_OUTCOMES = ['succeeded', 'failed'] as const;
export type PaymentOutcome = (typeof PAYMENT_OUTCOMES)[number];

export const JOB_TYPES = ['send_order_confirmation', 'process_refund'] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATUSES = ['pending', 'running', 'completed', 'dead'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
