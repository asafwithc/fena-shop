import { and, asc, desc, eq, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import {
  type Database,
  type DbOrTx,
  type Transaction,
  customers,
  discountCoupons,
  emails,
  jobs,
  orderItems,
  orders,
  paymentAttempts,
  products,
} from '@fena/db';
import {
  type BasketItem,
  PAYMENT_WINDOW_MINUTES,
  type PricingCustomer,
  type PricingProduct,
  type Quote,
  normaliseCouponCode,
  percentToBps,
  priceOrder,
} from '@fena/shared';
import {
  type CustomerDto,
  type EmailDto,
  type OrderDto,
  type OrderSummaryDto,
  toEmailDto,
  toOrderDto,
  toOrderSummaryDto,
} from './dto';
import { OrderError } from './errors';
import { enqueueJob } from './jobs';

/*
 * Order lifecycle. Every state change is a single database transaction and is
 * guarded by the current state (`... WHERE payment_status = 'pending'`), so it
 * behaves correctly when several API instances and workers run at once:
 *
 *   created ──pay ok──▶ paid ──refund──▶ refund_pending ──worker──▶ refunded
 *      │  ╲
 *      │   pay failed (stays pending, can retry)
 *      └──10 min──▶ expired
 *
 * Locking rules:
 *  - Rows are locked in a fixed order (customer's coupons, then products by id)
 *    so two transactions can never wait on each other in a cycle (deadlock).
 *  - Times come from the database clock (now()), never from each server's clock.
 */

export interface OrderInput {
  email: string;
  items: BasketItem[];
  couponCode?: string | null;
}

export interface QuoteResult {
  customer: { name: string; email: string; deliveryCountry: string; orderCurrency: string };
  quote: Quote;
}

export interface PaymentInput {
  outcome: 'succeeded' | 'failed';
  /** Optional client-generated key; repeating a request with the same key has no further effect. */
  idempotencyKey?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Loading and pricing
// ---------------------------------------------------------------------------

async function loadCustomer(db: DbOrTx, email: string, lock: boolean) {
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.email, email.trim().toLowerCase()));
  if (!customer) {
    throw new OrderError('CUSTOMER_NOT_FOUND', 'No customer found with this email address.');
  }

  const couponQuery = db
    .select()
    .from(discountCoupons)
    .where(eq(discountCoupons.customerId, customer.id))
    .orderBy(asc(discountCoupons.id));
  // Locking the coupons stops two simultaneous orders from both using the same one.
  const coupons = lock ? await couponQuery.for('update') : await couponQuery;

  return { customer, coupons };
}

async function loadProducts(db: DbOrTx, items: BasketItem[], lock: boolean) {
  const ids = [...new Set(items.map((i) => i.productId))];
  if (ids.length === 0) return [];
  const query = db.select().from(products).where(inArray(products.id, ids)).orderBy(asc(products.id));
  // Locking the products makes the stock check and the stock decrement one atomic step.
  return lock ? await query.for('update') : await query;
}

async function priceForCustomer(db: DbOrTx, input: OrderInput, lock: boolean) {
  const { customer, coupons } = await loadCustomer(db, input.email, lock);
  const productRows = await loadProducts(db, input.items, lock);

  const pricingCustomer: PricingCustomer = {
    deliveryCountry: customer.deliveryCountry,
    orderCurrency: customer.orderCurrency,
    coupons: coupons.map((c) => ({
      code: c.code,
      expired: c.expired,
      discountPercentage: c.discountPercentage,
      category: c.category,
      redeemed: c.redeemedByOrderId !== null,
    })),
  };
  const pricingProducts: PricingProduct[] = productRows;

  const result = priceOrder({
    customer: pricingCustomer,
    items: input.items,
    products: pricingProducts,
    couponCode: input.couponCode,
  });
  if (!result.ok) {
    throw new OrderError('PRICING_FAILED', 'The order could not be priced.', result.errors);
  }
  return { customer, coupons, quote: result.quote };
}

/**
 * Finds a customer by email for the shop's "shopping as" box: currency, country and coupons.
 * Without authentication anyone who knows an email can call this (see README limitations).
 */
export async function lookupCustomer(db: Database, email: string): Promise<CustomerDto> {
  const { customer, coupons } = await loadCustomer(db, email, false);
  return {
    name: customer.name,
    email: customer.email,
    deliveryCountry: customer.deliveryCountry,
    orderCurrency: customer.orderCurrency,
    coupons: coupons
      .map((c) => ({
        code: c.code,
        percentageBps: percentToBps(c.discountPercentage),
        category: c.category,
        expired: c.expired,
        used: c.redeemedByOrderId !== null,
      }))
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
}

/** Prices a basket without saving anything. Used for the checkout preview. */
export async function quoteOrder(db: Database, input: OrderInput): Promise<QuoteResult> {
  const { customer, quote } = await priceForCustomer(db, input, false);
  return {
    customer: {
      name: customer.name,
      email: customer.email,
      deliveryCountry: customer.deliveryCountry,
      orderCurrency: customer.orderCurrency,
    },
    quote,
  };
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

/**
 * Creates an order, reserving stock and the coupon in the same transaction.
 * Orders with a total of 0 (100% coupon) need no payment and are confirmed straight away.
 */
export async function createOrder(db: Database, input: OrderInput): Promise<OrderDto> {
  const orderId = await db.transaction(async (tx) => {
    const { customer, coupons, quote } = await priceForCustomer(tx, input, true);
    const isFree = quote.totalMinor === 0;

    const [order] = await tx
      .insert(orders)
      .values({
        customerId: customer.id,
        customerEmail: customer.email,
        deliveryCountry: quote.deliveryCountry,
        currency: quote.currency,
        vatRateBps: quote.vatRateBps,
        couponCode: quote.coupon?.code ?? null,
        couponPercentage: quote.coupon ? (quote.coupon.percentageBps / 100).toFixed(2) : null,
        couponCategory: quote.coupon?.category ?? null,
        subtotalMinor: quote.subtotalMinor,
        discountMinor: quote.discountMinor,
        vatMinor: quote.vatMinor,
        totalMinor: quote.totalMinor,
        expiresAt: sql`now() + make_interval(mins => ${PAYMENT_WINDOW_MINUTES})`,
        ...(isFree && { status: 'confirmed' as const, paymentStatus: 'paid' as const, paidAt: sql`now()` }),
      })
      .returning();
    if (!order) throw new Error('order insert returned no row');

    await tx.insert(orderItems).values(
      quote.lines.map((line, index) => ({
        orderId: order.id,
        productId: line.productId,
        lineNumber: index + 1,
        productName: line.productName,
        productCategory: line.category,
        unitPriceMinor: line.unitPriceMinor,
        quantity: line.quantity,
        subtotalMinor: line.subtotalMinor,
        discountMinor: line.discountMinor,
        vatMinor: line.vatMinor,
        totalMinor: line.totalMinor,
      })),
    );

    // Reserve stock. Rows are already locked and checked by the pricing step;
    // the products_stock_non_negative constraint is a final safety net.
    for (const line of [...quote.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
      await tx
        .update(products)
        .set({ inStock: sql`${products.inStock} - ${line.quantity}` })
        .where(eq(products.id, line.productId));
    }

    // Reserve the coupon. It is released again if the order expires.
    if (quote.coupon) {
      const coupon = coupons.find((c) => normaliseCouponCode(c.code) === quote.coupon!.code)!;
      await tx
        .update(discountCoupons)
        .set({ redeemedByOrderId: order.id })
        .where(and(eq(discountCoupons.id, coupon.id), isNull(discountCoupons.redeemedByOrderId)));
    }

    if (isFree) {
      await incrementCustomerCount(tx, customer.id, 'completed');
      await enqueueJob(tx, 'send_order_confirmation', order.id);
    }

    return order.id;
  });

  return getOrder(db, orderId);
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function getOrder(db: DbOrTx, orderId: string): Promise<OrderDto> {
  if (!UUID_RE.test(orderId)) throw notFound();
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound();

  const [items, attempts, tasks] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.lineNumber)),
    db
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.orderId, orderId))
      .orderBy(asc(paymentAttempts.createdAt)),
    db.select().from(jobs).where(eq(jobs.orderId, orderId)).orderBy(asc(jobs.createdAt)),
  ]);
  return toOrderDto(order, items, attempts, tasks);
}

/** Emails sent for an order (from the simulated mailer), newest first. */
export async function listOrderEmails(db: Database, orderId: string): Promise<EmailDto[]> {
  if (!UUID_RE.test(orderId)) throw notFound();
  const rows = await db.select().from(emails).where(eq(emails.orderId, orderId)).orderBy(desc(emails.sentAt));
  return rows.map(toEmailDto);
}

export interface ListOrdersInput {
  email?: string;
  limit: number;
  /** Return orders with a number lower than this (keyset pagination). */
  before?: number;
}

export async function listOrders(
  db: Database,
  input: ListOrdersInput,
): Promise<{ orders: OrderSummaryDto[]; nextCursor: number | null }> {
  const conditions = [
    input.email ? eq(orders.customerEmail, input.email.trim().toLowerCase()) : undefined,
    input.before ? lt(orders.number, input.before) : undefined,
  ];

  const rows = await db
    .select({
      order: orders,
      itemCount: sql<number>`coalesce(sum(${orderItems.quantity}), 0)::int`,
    })
    .from(orders)
    .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
    .where(and(...conditions))
    .groupBy(orders.id)
    .orderBy(desc(orders.number))
    .limit(input.limit + 1);

  const page = rows.slice(0, input.limit);
  return {
    orders: page.map((r) => toOrderSummaryDto(r.order, r.itemCount)),
    nextCursor: rows.length > input.limit ? (page.at(-1)?.order.number ?? null) : null,
  };
}

// ---------------------------------------------------------------------------
// Pay
// ---------------------------------------------------------------------------

/** Records a simulated payment attempt. A failed attempt leaves the order payable until it expires. */
export async function payOrder(db: Database, orderId: string, input: PaymentInput): Promise<OrderDto> {
  if (!UUID_RE.test(orderId)) throw notFound();

  // Expiring an overdue order must be committed, so we return a flag and throw after the transaction.
  const outcome = await db.transaction(async (tx) => {
    // Lock the order: payment, expiry and duplicate requests are processed one at a time.
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) throw notFound();

    if (input.idempotencyKey) {
      const [previous] = await tx
        .select()
        .from(paymentAttempts)
        .where(eq(paymentAttempts.idempotencyKey, input.idempotencyKey));
      if (previous) {
        if (previous.orderId !== orderId) {
          throw new OrderError('IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for another order.');
        }
        return 'replayed' as const; // Same request again (e.g. double click): no new attempt.
      }
    }

    // The worker may not have expired it yet; never accept payment after the deadline.
    if (order.paymentStatus === 'pending' && (await expireOrder(tx, orderId))) {
      return 'expired' as const;
    }

    if (order.paymentStatus !== 'pending') {
      throw notPayable(order.paymentStatus);
    }

    await tx.insert(paymentAttempts).values({
      orderId,
      outcome: input.outcome,
      failureReason: input.outcome === 'failed' ? 'Card declined (simulated)' : null,
      idempotencyKey: input.idempotencyKey ?? null,
    });

    if (input.outcome === 'succeeded') {
      await tx
        .update(orders)
        .set({ paymentStatus: 'paid', status: 'confirmed', paidAt: sql`now()` })
        .where(eq(orders.id, orderId));
      await incrementCustomerCount(tx, order.customerId, 'completed');
      // Only queued here; the worker sends it, so email never delays or breaks the payment.
      await enqueueJob(tx, 'send_order_confirmation', orderId);
    }
    return 'processed' as const;
  });

  if (outcome === 'expired') throw notPayable('expired');
  return getOrder(db, orderId);
}

// ---------------------------------------------------------------------------
// Refund
// ---------------------------------------------------------------------------

/**
 * Accepts a full refund request for a paid order. The refund itself is processed
 * asynchronously by the worker (completeRefund). Repeating the request is harmless.
 */
export async function requestRefund(db: Database, orderId: string): Promise<OrderDto> {
  if (!UUID_RE.test(orderId)) throw notFound();

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(orders)
      .set({ paymentStatus: 'refund_pending', refundRequestedAt: sql`now()` })
      .where(and(eq(orders.id, orderId), eq(orders.paymentStatus, 'paid')))
      .returning({ id: orders.id });
    if (row) await enqueueJob(tx, 'process_refund', orderId);
    return row;
  });

  if (!updated) {
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    if (!order) throw notFound();
    if (order.paymentStatus !== 'refund_pending' && order.paymentStatus !== 'refunded') {
      throw new OrderError('REFUND_NOT_ALLOWED', 'Only paid orders can be refunded.');
    }
  }
  return getOrder(db, orderId);
}

/** Worker step: the (simulated) provider confirmed the refund. Returns false if there was nothing to do. */
export async function completeRefund(db: Database, orderId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .update(orders)
      .set({ paymentStatus: 'refunded', status: 'cancelled', refundedAt: sql`now()` })
      .where(and(eq(orders.id, orderId), eq(orders.paymentStatus, 'refund_pending')))
      .returning({ id: orders.id });
    if (!order) return false;
    await restock(tx, orderId);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Expire
// ---------------------------------------------------------------------------

/**
 * Expires one order if it is still unpaid and past its deadline, returning its stock
 * and coupon. Must run inside a transaction. Returns false if there was nothing to do.
 */
export async function expireOrder(tx: Transaction, orderId: string): Promise<boolean> {
  const [order] = await tx
    .update(orders)
    .set({ paymentStatus: 'expired', status: 'cancelled', expiredAt: sql`now()` })
    .where(and(eq(orders.id, orderId), eq(orders.paymentStatus, 'pending'), lte(orders.expiresAt, sql`now()`)))
    .returning({ id: orders.id, customerId: orders.customerId });
  if (!order) return false;

  // Coupons before products: the same lock order as createOrder, so the two can't deadlock.
  await tx
    .update(discountCoupons)
    .set({ redeemedByOrderId: null })
    .where(eq(discountCoupons.redeemedByOrderId, orderId));
  await restock(tx, orderId);
  await incrementCustomerCount(tx, order.customerId, 'abandoned');
  return true;
}

/**
 * Worker sweep: expires every overdue order, in batches. SKIP LOCKED lets several
 * workers sweep at once without blocking each other or expiring an order twice.
 */
export async function expireDueOrders(db: Database, batchSize = 100): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.paymentStatus, 'pending'), lte(orders.expiresAt, sql`now()`)))
      .orderBy(asc(orders.expiresAt))
      .limit(batchSize)
      .for('update', { skipLocked: true });

    let expired = 0;
    for (const { id } of due) {
      if (await expireOrder(tx, id)) expired++;
    }
    return expired;
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function restock(tx: Transaction, orderId: string): Promise<void> {
  const items = await tx
    .select({ productId: orderItems.productId, quantity: orderItems.quantity })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.productId)); // same lock order as createOrder
  for (const item of items) {
    await tx
      .update(products)
      .set({ inStock: sql`${products.inStock} + ${item.quantity}` })
      .where(eq(products.id, item.productId));
  }
}

async function incrementCustomerCount(tx: Transaction, customerId: string, which: 'completed' | 'abandoned') {
  const column = which === 'completed' ? customers.completedOrdersCount : customers.abandonedOrdersCount;
  await tx
    .update(customers)
    .set(which === 'completed' ? { completedOrdersCount: sql`${column} + 1` } : { abandonedOrdersCount: sql`${column} + 1` })
    .where(eq(customers.id, customerId));
}

const notFound = () => new OrderError('ORDER_NOT_FOUND', 'Order not found.');

function notPayable(status: string): OrderError {
  switch (status) {
    case 'expired':
      return new OrderError('ORDER_EXPIRED', 'This order has expired because it was not paid within 10 minutes.');
    case 'paid':
      return new OrderError('ORDER_NOT_PAYABLE', 'This order has already been paid.');
    default:
      return new OrderError('ORDER_NOT_PAYABLE', 'This order can no longer be paid.');
  }
}
