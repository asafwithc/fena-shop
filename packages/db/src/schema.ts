import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { CATEGORIES, COUNTRIES, CURRENCIES, ORDER_STATUSES, PAYMENT_STATUSES } from '@fena/shared';

// Money is always stored as integer minor units (pence / cents).
// Column names are snake_case in Postgres (see `casing` in client.ts and drizzle.config.ts).

export const countryEnum = pgEnum('country', COUNTRIES);
export const currencyEnum = pgEnum('currency', CURRENCIES);
export const categoryEnum = pgEnum('category', CATEGORIES);
export const orderStatusEnum = pgEnum('order_status', ORDER_STATUSES);
export const paymentStatusEnum = pgEnum('payment_status', PAYMENT_STATUSES);
export const paymentOutcomeEnum = pgEnum('payment_outcome', ['succeeded', 'failed']);

const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ---------------------------------------------------------------------------
// Existing modules (customers and products), seeded from /seed
// ---------------------------------------------------------------------------

export const customers = pgTable(
  'customers',
  {
    id: text().primaryKey(),
    name: text().notNull(),
    /** Always stored lowercased so lookups by email are case-insensitive. */
    email: text().notNull(),
    deliveryCountry: countryEnum().notNull(),
    orderCurrency: currencyEnum().notNull(),
    completedOrdersCount: integer().notNull().default(0),
    abandonedOrdersCount: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('customers_email_key').on(t.email),
    check('customers_email_lowercase', sql`${t.email} = lower(${t.email})`),
    check('customers_counts_non_negative', sql`${t.completedOrdersCount} >= 0 AND ${t.abandonedOrdersCount} >= 0`),
  ],
);

export const discountCoupons = pgTable(
  'discount_coupons',
  {
    id: uuid().primaryKey().defaultRandom(),
    customerId: text()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    code: text().notNull(),
    expired: boolean().notNull().default(false),
    /** numeric(5,2) so fractional percentages like 12.5 are exact. */
    discountPercentage: numeric({ precision: 5, scale: 2 }).notNull(),
    /** null = applies to every product. */
    category: categoryEnum(),
    /** Set when a paid order uses the coupon, so it can't be used twice. */
    redeemedByOrderId: uuid().references((): AnyPgColumn => orders.id),
    ...timestamps,
  },
  (t) => [
    // Codes are per customer: two customers may both hold WELCOME10.
    unique('discount_coupons_customer_code_key').on(t.customerId, t.code),
    check('discount_coupons_percentage_range', sql`${t.discountPercentage} > 0 AND ${t.discountPercentage} <= 100`),
  ],
);

export const products = pgTable(
  'products',
  {
    id: text().primaryKey(),
    name: text().notNull(),
    shortDescription: text().notNull(),
    inStock: integer().notNull(),
    allowSellingWhenOutOfStock: boolean().notNull().default(false),
    /** null = uncategorised (only all-category coupons apply). */
    category: categoryEnum(),
    /** Excluding VAT. null = not sold in that currency. */
    priceGbpMinor: integer(),
    priceEurMinor: integer(),
    ...timestamps,
  },
  (t) => [
    // Safety net: stock may only go below zero for products that allow backorders.
    check('products_stock_non_negative', sql`${t.inStock} >= 0 OR ${t.allowSellingWhenOutOfStock}`),
    check(
      'products_prices_positive',
      sql`(${t.priceGbpMinor} IS NULL OR ${t.priceGbpMinor} > 0) AND (${t.priceEurMinor} IS NULL OR ${t.priceEurMinor} > 0)`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Orders module
// ---------------------------------------------------------------------------

export const orders = pgTable(
  'orders',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Short human-friendly number for emails and the UI (#1001, #1002, ...). */
    number: integer().notNull().generatedAlwaysAsIdentity({ startWith: 1001 }),
    customerId: text()
      .notNull()
      .references(() => customers.id),

    // Snapshot of everything that decided the price, so later changes to the
    // customer, product or coupon never alter an existing order.
    customerEmail: text().notNull(),
    deliveryCountry: countryEnum().notNull(),
    currency: currencyEnum().notNull(),
    vatRateBps: integer().notNull(),
    couponCode: text(),
    couponPercentage: numeric({ precision: 5, scale: 2 }),
    couponCategory: categoryEnum(),

    subtotalMinor: integer().notNull(),
    discountMinor: integer().notNull(),
    vatMinor: integer().notNull(),
    totalMinor: integer().notNull(),

    status: orderStatusEnum().notNull().default('awaiting_payment'),
    paymentStatus: paymentStatusEnum().notNull().default('pending'),

    expiresAt: timestamp({ withTimezone: true }).notNull(),
    paidAt: timestamp({ withTimezone: true }),
    expiredAt: timestamp({ withTimezone: true }),
    refundRequestedAt: timestamp({ withTimezone: true }),
    refundedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('orders_number_key').on(t.number),
    index('orders_customer_created_idx').on(t.customerId, t.createdAt),
    // Lets the expiry sweeper find overdue unpaid orders without a full scan.
    index('orders_pending_expiry_idx').on(t.expiresAt).where(sql`${t.paymentStatus} = 'pending'`),
    check(
      'orders_amounts_valid',
      sql`${t.subtotalMinor} >= 0 AND ${t.discountMinor} >= 0 AND ${t.vatMinor} >= 0 AND ${t.totalMinor} >= 0
          AND ${t.totalMinor} = ${t.subtotalMinor} - ${t.discountMinor} + ${t.vatMinor}`,
    ),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: text()
      .notNull()
      .references(() => products.id),
    /** Position in the basket, so receipts list lines in the order the customer added them. */
    lineNumber: integer().notNull(),
    productName: text().notNull(),
    productCategory: categoryEnum(),
    unitPriceMinor: integer().notNull(),
    quantity: integer().notNull(),
    subtotalMinor: integer().notNull(),
    discountMinor: integer().notNull(),
    vatMinor: integer().notNull(),
    totalMinor: integer().notNull(),
  },
  (t) => [
    unique('order_items_order_product_key').on(t.orderId, t.productId),
    check('order_items_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    outcome: paymentOutcomeEnum().notNull(),
    failureReason: text(),
    /** Sent by the client so a double-clicked "Pay" is only processed once. */
    idempotencyKey: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_attempts_idempotency_key').on(t.idempotencyKey),
    index('payment_attempts_order_idx').on(t.orderId),
  ],
);

// ---------------------------------------------------------------------------
// Background jobs (transactional outbox) and sent emails
// ---------------------------------------------------------------------------

export const jobTypeEnum = pgEnum('job_type', ['send_order_confirmation', 'process_refund']);
export const jobStatusEnum = pgEnum('job_status', ['pending', 'running', 'completed', 'dead']);

/**
 * Work for the worker. Rows are inserted in the same transaction as the business
 * change that needs them (e.g. a payment), so a job can never be lost or created
 * for a change that was rolled back.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: uuid().primaryKey().defaultRandom(),
    type: jobTypeEnum().notNull(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: jobStatusEnum().notNull().default('pending'),
    /** Incremented each time a worker picks the job up. */
    attempts: integer().notNull().default(0),
    maxAttempts: integer().notNull(),
    /** Not picked up before this time (used for retry backoff). */
    runAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** While running: if the worker dies, another may take the job after this time. */
    lockedUntil: timestamp({ withTimezone: true }),
    lastError: text(),
    completedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    // One job of each type per order, so a duplicate request can't send two emails.
    unique('jobs_order_type_key').on(t.orderId, t.type),
    index('jobs_ready_idx').on(t.runAt).where(sql`${t.status} IN ('pending', 'running')`),
  ],
);

/** Emails "sent" by the simulated mailer, so they can be viewed in the app. */
export const emails = pgTable(
  'emails',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Unique: if a job is retried after a send succeeded, the email isn't stored twice. */
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    to: text().notNull(),
    subject: text().notNull(),
    text: text().notNull(),
    html: text().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('emails_job_key').on(t.jobId), index('emails_order_idx').on(t.orderId)],
);

export type Customer = typeof customers.$inferSelect;
export type DiscountCoupon = typeof discountCoupons.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type PaymentAttempt = typeof paymentAttempts.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type JobType = (typeof jobTypeEnum.enumValues)[number];
export type Email = typeof emails.$inferSelect;
