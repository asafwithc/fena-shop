import { type Category, type Country, type Currency, VAT_RATE_BPS } from './domain';
import { MAX_MINOR_AMOUNT, applyBps, percentToBps } from './money';

/*
 * Pricing engine: turns a basket into a priced quote, or explains why it can't.
 *
 * Pure functions only (no database, no clock), so the same code prices the
 * checkout preview in the browser, creates the order in the API, and is easy
 * to unit test.
 *
 * Rules (see README "Pricing decisions" for the reasoning):
 *  - Currency comes from the customer's orderCurrency; VAT rate from their deliveryCountry.
 *  - A product without a price in that currency cannot be ordered.
 *  - At most one coupon. It must belong to the customer, not be expired and not be
 *    used already. A category coupon discounts only lines in that category; a coupon
 *    with no category discounts every line. A coupon that discounts nothing is rejected.
 *  - Per line: subtotal = unit × qty; discount = subtotal × coupon%; VAT on (subtotal − discount).
 *    Each amount is rounded half up per line, and order totals are the sum of the lines.
 *  - Stock is checked here for a friendly preview. The API re-checks atomically when
 *    reserving stock, because another customer may buy the item in between.
 */

export const MAX_QUANTITY_PER_LINE = 99;
export const MAX_LINES_PER_ORDER = 50;

export interface PricingCustomer {
  deliveryCountry: Country;
  orderCurrency: Currency;
  coupons: PricingCoupon[];
}

export interface PricingCoupon {
  code: string;
  expired: boolean;
  /** Number or Postgres numeric string, e.g. 12.5 or "12.50". */
  discountPercentage: number | string;
  category: Category | null;
  /** True once a paid order has used it. */
  redeemed: boolean;
}

export interface PricingProduct {
  id: string;
  name: string;
  category: Category | null;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  priceGbpMinor: number | null;
  priceEurMinor: number | null;
}

export interface BasketItem {
  productId: string;
  quantity: number;
}

export interface PriceOrderInput {
  customer: PricingCustomer;
  items: BasketItem[];
  /** Every product referenced by `items`; extra products are ignored. */
  products: PricingProduct[];
  couponCode?: string | null;
}

export interface QuoteLine {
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

export interface AppliedCoupon {
  code: string;
  percentageBps: number;
  category: Category | null;
}

export interface Quote {
  currency: Currency;
  deliveryCountry: Country;
  vatRateBps: number;
  coupon: AppliedCoupon | null;
  lines: QuoteLine[];
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  totalMinor: number;
}

export type PricingErrorCode =
  | 'EMPTY_ORDER'
  | 'TOO_MANY_LINES'
  | 'INVALID_QUANTITY'
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_NOT_SOLD_IN_CURRENCY'
  | 'INSUFFICIENT_STOCK'
  | 'COUPON_NOT_FOUND'
  | 'COUPON_EXPIRED'
  | 'COUPON_ALREADY_USED'
  | 'COUPON_NOT_APPLICABLE'
  | 'ORDER_TOO_LARGE';

export interface PricingError {
  code: PricingErrorCode;
  message: string;
  productId?: string;
  /** For INSUFFICIENT_STOCK: how many can still be ordered. */
  available?: number;
}

export type PricingResult = { ok: true; quote: Quote } | { ok: false; errors: PricingError[] };

/** Coupon codes are matched case-insensitively, ignoring surrounding spaces. */
export function normaliseCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

export function priceFor(product: PricingProduct, currency: Currency): number | null {
  return currency === 'GBP' ? product.priceGbpMinor : product.priceEurMinor;
}

/** How many units can be ordered right now; `null` means unlimited (backorders allowed). */
export function availableQuantity(product: PricingProduct): number | null {
  return product.allowSellingWhenOutOfStock ? null : Math.max(product.inStock, 0);
}

function couponApplies(coupon: { category: Category | null }, lineCategory: Category | null): boolean {
  return coupon.category === null || coupon.category === lineCategory;
}

export function priceOrder(input: PriceOrderInput): PricingResult {
  const { customer } = input;
  const currency = customer.orderCurrency;
  const vatRateBps = VAT_RATE_BPS[customer.deliveryCountry];
  const errors: PricingError[] = [];

  // 1. Basket shape. Duplicate lines for the same product are merged.
  if (input.items.length === 0) {
    return { ok: false, errors: [{ code: 'EMPTY_ORDER', message: 'Add at least one product to your order.' }] };
  }

  const merged = new Map<string, number>();
  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      errors.push({
        code: 'INVALID_QUANTITY',
        message: 'Quantity must be a whole number of at least 1.',
        productId: item.productId,
      });
      continue;
    }
    merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);
  }

  if (merged.size > MAX_LINES_PER_ORDER) {
    errors.push({
      code: 'TOO_MANY_LINES',
      message: `An order can contain at most ${MAX_LINES_PER_ORDER} different products.`,
    });
  }

  // 2. Each product: exists, sold in this currency, in stock.
  const productsById = new Map(input.products.map((p) => [p.id, p]));
  const pricedLines: { product: PricingProduct; quantity: number; unitPriceMinor: number }[] = [];

  for (const [productId, quantity] of merged) {
    const product = productsById.get(productId);
    if (!product) {
      errors.push({ code: 'PRODUCT_NOT_FOUND', message: 'This product no longer exists.', productId });
      continue;
    }

    if (quantity > MAX_QUANTITY_PER_LINE) {
      errors.push({
        code: 'INVALID_QUANTITY',
        message: `You can order at most ${MAX_QUANTITY_PER_LINE} of "${product.name}".`,
        productId,
      });
      continue;
    }

    const unitPriceMinor = priceFor(product, currency);
    if (unitPriceMinor === null) {
      errors.push({
        code: 'PRODUCT_NOT_SOLD_IN_CURRENCY',
        message: `"${product.name}" is not available in ${currency}.`,
        productId,
      });
      continue;
    }

    const available = availableQuantity(product);
    if (available !== null && quantity > available) {
      errors.push({
        code: 'INSUFFICIENT_STOCK',
        message:
          available === 0
            ? `"${product.name}" is out of stock.`
            : `Only ${available} of "${product.name}" left in stock.`,
        productId,
        available,
      });
      continue;
    }

    pricedLines.push({ product, quantity, unitPriceMinor });
  }

  // 3. Coupon.
  let coupon: AppliedCoupon | null = null;
  const requestedCode = input.couponCode ? normaliseCouponCode(input.couponCode) : '';

  if (requestedCode) {
    const match = customer.coupons.find((c) => normaliseCouponCode(c.code) === requestedCode);
    if (!match) {
      // Same message whether the code doesn't exist or belongs to someone else.
      errors.push({ code: 'COUPON_NOT_FOUND', message: `Coupon "${requestedCode}" is not valid for this customer.` });
    } else if (match.expired) {
      errors.push({ code: 'COUPON_EXPIRED', message: `Coupon "${requestedCode}" has expired.` });
    } else if (match.redeemed) {
      errors.push({ code: 'COUPON_ALREADY_USED', message: `Coupon "${requestedCode}" has already been used.` });
    } else {
      coupon = {
        code: normaliseCouponCode(match.code),
        percentageBps: percentToBps(match.discountPercentage),
        category: match.category,
      };
      // Only judge applicability once every line is valid, otherwise the
      // customer would get a misleading message about a basket they're fixing.
      if (errors.length === 0 && !pricedLines.some((l) => couponApplies(coupon!, l.product.category))) {
        errors.push({
          code: 'COUPON_NOT_APPLICABLE',
          message: `Coupon "${requestedCode}" only applies to ${match.category} products, and there are none in your order.`,
        });
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // 4. Amounts, line by line.
  const lines: QuoteLine[] = pricedLines.map(({ product, quantity, unitPriceMinor }) => {
    const subtotalMinor = unitPriceMinor * quantity;
    const discountMinor =
      coupon && couponApplies(coupon, product.category) ? applyBps(subtotalMinor, coupon.percentageBps) : 0;
    const vatMinor = applyBps(subtotalMinor - discountMinor, vatRateBps);
    return {
      productId: product.id,
      productName: product.name,
      category: product.category,
      unitPriceMinor,
      quantity,
      subtotalMinor,
      discountMinor,
      vatMinor,
      totalMinor: subtotalMinor - discountMinor + vatMinor,
    };
  });

  const sum = (pick: (l: QuoteLine) => number) => lines.reduce((acc, l) => acc + pick(l), 0);
  const quote: Quote = {
    currency,
    deliveryCountry: customer.deliveryCountry,
    vatRateBps,
    coupon,
    lines,
    subtotalMinor: sum((l) => l.subtotalMinor),
    discountMinor: sum((l) => l.discountMinor),
    vatMinor: sum((l) => l.vatMinor),
    totalMinor: sum((l) => l.totalMinor),
  };

  if (quote.subtotalMinor > MAX_MINOR_AMOUNT || quote.totalMinor > MAX_MINOR_AMOUNT) {
    return {
      ok: false,
      errors: [{ code: 'ORDER_TOO_LARGE', message: 'This order is too large to process. Please split it up.' }],
    };
  }

  return { ok: true, quote };
}
