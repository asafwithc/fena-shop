import type { Email, Job, Order, OrderItem, PaymentAttempt } from '@fena/db';
import { type OrderStatus, type PaymentStatus, percentToBps } from '@fena/shared';

// The JSON shapes the API returns. Kept separate from database rows so the
// schema can change without breaking clients.

export type OrderAction = 'pay' | 'refund';

export interface OrderSummaryDto {
  id: string;
  number: number;
  customerEmail: string;
  currency: Order['currency'];
  totalMinor: number;
  itemCount: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  createdAt: string;
  expiresAt: string;
}

export interface OrderDto extends Omit<OrderSummaryDto, 'itemCount'> {
  deliveryCountry: Order['deliveryCountry'];
  vatRateBps: number;
  coupon: { code: string; percentageBps: number; category: Order['couponCategory'] } | null;
  lines: {
    productId: string;
    productName: string;
    category: OrderItem['productCategory'];
    unitPriceMinor: number;
    quantity: number;
    subtotalMinor: number;
    discountMinor: number;
    vatMinor: number;
    totalMinor: number;
  }[];
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  paidAt: string | null;
  expiredAt: string | null;
  refundRequestedAt: string | null;
  refundedAt: string | null;
  paymentAttempts: { outcome: PaymentAttempt['outcome']; failureReason: string | null; createdAt: string }[];
  /** Work the worker does for this order (confirmation email, refund) and how it's going. */
  backgroundTasks: {
    type: Job['type'];
    status: Job['status'];
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    /** When the next attempt is due, if it's waiting to retry. */
    nextAttemptAt: string | null;
    completedAt: string | null;
  }[];
  /** What the customer can do next; the UI shows a button for each. */
  availableActions: OrderAction[];
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function availableActions(order: Pick<Order, 'paymentStatus' | 'expiresAt'>, now = new Date()): OrderAction[] {
  if (order.paymentStatus === 'pending' && order.expiresAt > now) return ['pay'];
  if (order.paymentStatus === 'paid') return ['refund'];
  return [];
}

export function toOrderSummaryDto(order: Order, itemCount: number): OrderSummaryDto {
  return {
    id: order.id,
    number: order.number,
    customerEmail: order.customerEmail,
    currency: order.currency,
    totalMinor: order.totalMinor,
    itemCount,
    status: order.status,
    paymentStatus: order.paymentStatus,
    createdAt: order.createdAt.toISOString(),
    expiresAt: order.expiresAt.toISOString(),
  };
}

export interface EmailDto {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  sentAt: string;
}

export function toEmailDto(email: Email): EmailDto {
  return {
    id: email.id,
    to: email.to,
    subject: email.subject,
    text: email.text,
    html: email.html,
    sentAt: email.sentAt.toISOString(),
  };
}

export function toOrderDto(order: Order, items: OrderItem[], attempts: PaymentAttempt[], tasks: Job[]): OrderDto {
  return {
    id: order.id,
    number: order.number,
    customerEmail: order.customerEmail,
    currency: order.currency,
    deliveryCountry: order.deliveryCountry,
    vatRateBps: order.vatRateBps,
    coupon:
      order.couponCode && order.couponPercentage
        ? { code: order.couponCode, percentageBps: percentToBps(order.couponPercentage), category: order.couponCategory }
        : null,
    lines: items.map((i) => ({
      productId: i.productId,
      productName: i.productName,
      category: i.productCategory,
      unitPriceMinor: i.unitPriceMinor,
      quantity: i.quantity,
      subtotalMinor: i.subtotalMinor,
      discountMinor: i.discountMinor,
      vatMinor: i.vatMinor,
      totalMinor: i.totalMinor,
    })),
    subtotalMinor: order.subtotalMinor,
    discountMinor: order.discountMinor,
    vatMinor: order.vatMinor,
    totalMinor: order.totalMinor,
    status: order.status,
    paymentStatus: order.paymentStatus,
    createdAt: order.createdAt.toISOString(),
    expiresAt: order.expiresAt.toISOString(),
    paidAt: iso(order.paidAt),
    expiredAt: iso(order.expiredAt),
    refundRequestedAt: iso(order.refundRequestedAt),
    refundedAt: iso(order.refundedAt),
    paymentAttempts: attempts.map((a) => ({
      outcome: a.outcome,
      failureReason: a.failureReason,
      createdAt: a.createdAt.toISOString(),
    })),
    backgroundTasks: tasks.map((j) => ({
      type: j.type,
      status: j.status,
      attempts: j.attempts,
      maxAttempts: j.maxAttempts,
      lastError: j.lastError,
      nextAttemptAt: j.status === 'pending' ? j.runAt.toISOString() : null,
      completedAt: iso(j.completedAt),
    })),
    availableActions: availableActions(order),
  };
}
