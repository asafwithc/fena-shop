import type {
  Category,
  Country,
  Currency,
  JobStatus,
  JobType,
  OrderStatus,
  PaymentOutcome,
  PaymentStatus,
} from './domain';
import type { PricingError, Quote } from './pricing';

// The JSON contract between the API and the web app. Types only.

export interface ProductDto {
  id: string;
  name: string;
  shortDescription: string;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  category: Category | null;
  priceList: { gbpMinor?: number; eurMinor?: number };
}

export interface CustomerDto {
  name: string;
  email: string;
  deliveryCountry: Country;
  orderCurrency: Currency;
  coupons: {
    code: string;
    percentageBps: number;
    category: Category | null;
    expired: boolean;
    /** Reserved by an unpaid order or used by a paid one. */
    used: boolean;
  }[];
}

export interface QuoteResponse {
  customer: { name: string; email: string; deliveryCountry: Country; orderCurrency: Currency };
  quote: Quote;
}

export type OrderAction = 'pay' | 'refund';

export interface OrderSummaryDto {
  id: string;
  number: number;
  customerEmail: string;
  currency: Currency;
  totalMinor: number;
  itemCount: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  createdAt: string;
  expiresAt: string;
}

export interface OrderListResponse {
  orders: OrderSummaryDto[];
  nextCursor: number | null;
}

export interface OrderLineDto {
  productId: string;
  productName: string;
  category: Category | null;
  unitPriceMinor: number;
  quantity: number;
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  totalMinor: number;
}

export interface BackgroundTaskDto {
  type: JobType;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  /** When the next attempt is due, if it's waiting to retry. */
  nextAttemptAt: string | null;
  completedAt: string | null;
}

export interface OrderDto extends Omit<OrderSummaryDto, 'itemCount'> {
  deliveryCountry: Country;
  vatRateBps: number;
  coupon: { code: string; percentageBps: number; category: Category | null } | null;
  lines: OrderLineDto[];
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  paidAt: string | null;
  expiredAt: string | null;
  refundRequestedAt: string | null;
  refundedAt: string | null;
  paymentAttempts: { outcome: PaymentOutcome; failureReason: string | null; createdAt: string }[];
  /** Work the worker does for this order (confirmation email, refund) and how it's going. */
  backgroundTasks: BackgroundTaskDto[];
  /** What the customer can do next; the UI shows a button for each. */
  availableActions: OrderAction[];
}

export interface EmailDto {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  sentAt: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Pricing problems (422) or validation issues (400). */
    details?: (PricingError | { path: string; message: string })[];
  };
}
