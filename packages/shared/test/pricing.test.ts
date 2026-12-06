import { describe, expect, it } from 'vitest';
import {
  type PricingCoupon,
  type PricingCustomer,
  type PricingError,
  type PricingProduct,
  type PricingResult,
  type Quote,
  priceOrder,
} from '../src/pricing';

// ---------------------------------------------------------------------------
// Fixtures, mirroring /seed so each test reads like a real scenario
// ---------------------------------------------------------------------------

const product = (p: Partial<PricingProduct> & Pick<PricingProduct, 'id'>): PricingProduct => ({
  name: p.id,
  category: null,
  inStock: 100,
  allowSellingWhenOutOfStock: false,
  priceGbpMinor: 1000,
  priceEurMinor: 1200,
  ...p,
});

const P = {
  diningTable: product({ id: 'prd_001', name: 'Oak Dining Table', category: 'furniture', inStock: 5, priceGbpMinor: 49_900, priceEurMinor: 57_900 }),
  chair: product({ id: 'prd_002', name: 'Ergonomic Office Chair', category: 'furniture', inStock: 12, priceGbpMinor: 18_999, priceEurMinor: 21_999 }),
  bookshelf: product({ id: 'prd_003', name: 'Walnut Bookshelf', category: 'furniture', inStock: 0, allowSellingWhenOutOfStock: true, priceGbpMinor: 22_900, priceEurMinor: 26_500 }),
  bedsideTable: product({ id: 'prd_004', name: 'Bedside Table', category: 'furniture', inStock: 0, priceGbpMinor: 7999, priceEurMinor: 9299 }),
  headphones: product({ id: 'prd_005', name: 'Wireless Headphones', category: 'electronics', inStock: 30, priceGbpMinor: 12_999, priceEurMinor: 14_999 }),
  monitor: product({ id: 'prd_006', name: '27" 4K Monitor', category: 'electronics', inStock: 2, priceGbpMinor: 32_900, priceEurMinor: 37_900 }),
  keyboard: product({ id: 'prd_007', name: 'Mechanical Keyboard', category: 'electronics', inStock: 15, priceGbpMinor: 8999, priceEurMinor: null }),
  speaker: product({ id: 'prd_008', name: 'Smart Speaker', category: 'electronics', inStock: 20, priceGbpMinor: null, priceEurMinor: 6999 }),
  cable: product({ id: 'prd_009', name: 'USB-C Cable', inStock: 100, priceGbpMinor: 1299, priceEurMinor: 1499 }),
  cushion: product({ id: 'prd_012', name: 'Cotton Throw Cushion', inStock: 40, priceGbpMinor: 1666, priceEurMinor: 1999 }),
  discontinued: product({ id: 'prd_013', name: 'Discontinued Side Table', category: 'furniture', inStock: 3, priceGbpMinor: null, priceEurMinor: null }),
};
const allProducts = Object.values(P);

const coupon = (c: Partial<PricingCoupon> & Pick<PricingCoupon, 'code'>): PricingCoupon => ({
  expired: false,
  discountPercentage: 10,
  category: null,
  redeemed: false,
  ...c,
});

const customer = (c: Partial<PricingCustomer>): PricingCustomer => ({
  deliveryCountry: 'GB',
  orderCurrency: 'GBP',
  coupons: [],
  ...c,
});

const alice = customer({
  coupons: [
    coupon({ code: 'WELCOME10', discountPercentage: 10 }),
    coupon({ code: 'FURNITURE20', discountPercentage: 20, category: 'furniture' }),
    coupon({ code: 'SPRING15', discountPercentage: 15, expired: true }),
  ],
});
const liam = customer({
  deliveryCountry: 'IE',
  orderCurrency: 'EUR',
  coupons: [coupon({ code: 'TECH15', discountPercentage: 15, category: 'electronics' })],
});
const sophie = customer({ deliveryCountry: 'GB', orderCurrency: 'EUR' }); // UK delivery, pays in EUR
const ciara = customer({ deliveryCountry: 'IE', orderCurrency: 'GBP' }); // Irish delivery, pays in GBP
const noah = customer({ coupons: [coupon({ code: 'GADGET12', discountPercentage: '12.50', category: 'electronics' })] });

type Items = [PricingProduct, number][];

function price(who: PricingCustomer, items: Items, couponCode?: string): PricingResult {
  return priceOrder({
    customer: who,
    items: items.map(([p, quantity]) => ({ productId: p.id, quantity })),
    products: allProducts,
    couponCode,
  });
}

function expectQuote(result: PricingResult): Quote {
  if (!result.ok) throw new Error(`expected a quote, got errors: ${JSON.stringify(result.errors)}`);
  return result.quote;
}

function expectErrors(result: PricingResult): PricingError[] {
  if (result.ok) throw new Error('expected errors, got a quote');
  return result.errors;
}

const codes = (result: PricingResult) => expectErrors(result).map((e) => e.code);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('currency and VAT', () => {
  it('charges UK VAT (20%) in GBP for a GB customer', () => {
    const q = expectQuote(price(alice, [[P.diningTable, 1]]));
    expect(q).toMatchObject({ currency: 'GBP', vatRateBps: 2000, subtotalMinor: 49_900, vatMinor: 9980, totalMinor: 59_880 });
  });

  it('charges Irish VAT (23%) in EUR for an IE customer', () => {
    const q = expectQuote(price(liam, [[P.chair, 2]]));
    expect(q).toMatchObject({ currency: 'EUR', vatRateBps: 2300, subtotalMinor: 43_998, vatMinor: 10_120, totalMinor: 54_118 });
  });

  it('uses the customer currency and the delivery-country VAT independently', () => {
    // GB delivery paying in EUR: EUR price, UK VAT.
    expect(expectQuote(price(sophie, [[P.headphones, 1]]))).toMatchObject({
      currency: 'EUR', vatRateBps: 2000, subtotalMinor: 14_999, vatMinor: 3000,
    });
    // IE delivery paying in GBP: GBP price, Irish VAT.
    expect(expectQuote(price(ciara, [[P.headphones, 1]]))).toMatchObject({
      currency: 'GBP', vatRateBps: 2300, subtotalMinor: 12_999, vatMinor: 2990,
    });
  });

  it('rejects products that have no price in the customer currency', () => {
    expect(codes(price(sophie, [[P.keyboard, 1]]))).toEqual(['PRODUCT_NOT_SOLD_IN_CURRENCY']); // GBP only
    expect(codes(price(ciara, [[P.speaker, 1]]))).toEqual(['PRODUCT_NOT_SOLD_IN_CURRENCY']); // EUR only
    expect(codes(price(alice, [[P.discontinued, 1]]))).toEqual(['PRODUCT_NOT_SOLD_IN_CURRENCY']); // no price
  });
});

describe('coupons', () => {
  it('applies a category coupon only to lines in that category (worked example from the plan)', () => {
    const q = expectQuote(price(liam, [[P.chair, 2], [P.headphones, 1]], 'TECH15'));
    const [chairs, headphones] = q.lines;
    expect(chairs).toMatchObject({ subtotalMinor: 43_998, discountMinor: 0 });
    expect(headphones).toMatchObject({ subtotalMinor: 14_999, discountMinor: 2250 }); // 2249.85 → 2250
    expect(q).toMatchObject({ subtotalMinor: 58_997, discountMinor: 2250, vatMinor: 13_052, totalMinor: 69_799 });
    expect(q.coupon).toEqual({ code: 'TECH15', percentageBps: 1500, category: 'electronics' });
  });

  it('applies a coupon without a category to every line, including uncategorised products', () => {
    const q = expectQuote(price(alice, [[P.chair, 1], [P.headphones, 1], [P.cable, 1]], 'WELCOME10'));
    expect(q.lines.map((l) => l.discountMinor)).toEqual([1900, 1300, 130]);
  });

  it('charges VAT on the discounted amount, not the original price', () => {
    const q = expectQuote(price(alice, [[P.diningTable, 1]], 'FURNITURE20'));
    expect(q).toMatchObject({ subtotalMinor: 49_900, discountMinor: 9980, vatMinor: 7984, totalMinor: 47_904 });
  });

  it('handles fractional percentages exactly (12.5%)', () => {
    const q = expectQuote(price(noah, [[P.keyboard, 1]], 'GADGET12'));
    expect(q.lines[0]).toMatchObject({ subtotalMinor: 8999, discountMinor: 1125 }); // 1124.875 → 1125
  });

  it('matches codes case-insensitively and ignores surrounding spaces', () => {
    const q = expectQuote(price(alice, [[P.cable, 1]], '  welcome10 '));
    expect(q.coupon?.code).toBe('WELCOME10');
  });

  it('rejects an expired coupon', () => {
    expect(codes(price(alice, [[P.cable, 1]], 'SPRING15'))).toEqual(['COUPON_EXPIRED']);
  });

  it('rejects a coupon that a paid order has already used', () => {
    const used = customer({ coupons: [coupon({ code: 'ONCE', redeemed: true })] });
    expect(codes(price(used, [[P.cable, 1]], 'ONCE'))).toEqual(['COUPON_ALREADY_USED']);
  });

  it("rejects another customer's coupon the same way as an unknown code", () => {
    const other = expectErrors(price(alice, [[P.headphones, 1]], 'TECH15')); // Liam's coupon
    const unknown = expectErrors(price(alice, [[P.headphones, 1]], 'NOPE'));
    expect(other[0]?.code).toBe('COUPON_NOT_FOUND');
    expect(unknown[0]?.code).toBe('COUPON_NOT_FOUND');
  });

  it('rejects a category coupon when no line in the basket is in that category', () => {
    expect(codes(price(liam, [[P.chair, 1]], 'TECH15'))).toEqual(['COUPON_NOT_APPLICABLE']);
  });

  it('allows a 100% coupon and never produces a negative total', () => {
    const free = customer({ coupons: [coupon({ code: 'FREE', discountPercentage: 100 })] });
    const q = expectQuote(price(free, [[P.chair, 1]], 'FREE'));
    expect(q).toMatchObject({ discountMinor: 18_999, vatMinor: 0, totalMinor: 0 });
  });

  it('treats an empty coupon code as no coupon', () => {
    expect(expectQuote(price(alice, [[P.cable, 1]], '   ')).coupon).toBeNull();
  });
});

describe('rounding', () => {
  it('rounds VAT per line, half up', () => {
    expect(expectQuote(price(alice, [[P.cushion, 1]])).vatMinor).toBe(333); // 1666 × 20% = 333.2
    expect(expectQuote(price(liam, [[P.cushion, 1]])).vatMinor).toBe(460); // 1999 × 23% = 459.77
    const halfCent = product({ id: 'half', priceEurMinor: 50 });
    const q = priceOrder({ customer: liam, items: [{ productId: 'half', quantity: 1 }], products: [halfCent] });
    expect(expectQuote(q).vatMinor).toBe(12); // 50 × 23% = 11.5 → 12
  });

  it('always keeps totals consistent: order totals equal the sum of lines, and total = subtotal − discount + VAT', () => {
    // Deterministic pseudo-random baskets over every customer and coupon combination.
    let seed = 42;
    const rand = (n: number) => ((seed = (seed * 16_807) % 2_147_483_647), seed % n); // Park–Miller
    const pool = [P.diningTable, P.chair, P.headphones, P.cable, P.cushion];
    const scenarios: [PricingCustomer, string | undefined][] = [
      [alice, undefined], [alice, 'WELCOME10'], [alice, 'FURNITURE20'], [liam, undefined], [sophie, undefined], [ciara, undefined],
    ];

    for (let i = 0; i < 500; i++) {
      const [who, code] = scenarios[rand(scenarios.length)]!;
      const items: Items = pool.filter(() => rand(2) === 0).map((p) => [p, 1 + rand(5)]);
      if (items.length === 0) continue;
      const result = price(who, items, code);
      if (!result.ok) continue; // e.g. FURNITURE20 with no furniture
      const q = result.quote;
      for (const l of q.lines) {
        expect(l.subtotalMinor).toBe(l.unitPriceMinor * l.quantity);
        expect(l.totalMinor).toBe(l.subtotalMinor - l.discountMinor + l.vatMinor);
      }
      expect(q.subtotalMinor).toBe(q.lines.reduce((s, l) => s + l.subtotalMinor, 0));
      expect(q.vatMinor).toBe(q.lines.reduce((s, l) => s + l.vatMinor, 0));
      expect(q.totalMinor).toBe(q.subtotalMinor - q.discountMinor + q.vatMinor);
    }
  });
});

describe('basket validation', () => {
  it('rejects an empty basket', () => {
    expect(codes(price(alice, []))).toEqual(['EMPTY_ORDER']);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects quantity %s', (quantity) => {
    expect(codes(price(alice, [[P.cable, quantity]]))).toEqual(['INVALID_QUANTITY']);
  });

  it('rejects more than 99 of one product, counting duplicate lines together', () => {
    expect(codes(price(alice, [[P.cable, 100]]))).toEqual(['INVALID_QUANTITY']);
    expect(codes(price(alice, [[P.cable, 60], [P.cable, 40]]))).toEqual(['INVALID_QUANTITY']);
  });

  it('merges duplicate lines for the same product', () => {
    const q = expectQuote(price(alice, [[P.cable, 2], [P.cable, 3]]));
    expect(q.lines).toHaveLength(1);
    expect(q.lines[0]?.quantity).toBe(5);
  });

  it('rejects unknown products', () => {
    const r = priceOrder({ customer: alice, items: [{ productId: 'ghost', quantity: 1 }], products: allProducts });
    expect(codes(r)).toEqual(['PRODUCT_NOT_FOUND']);
  });

  it('rejects more than 50 different products', () => {
    const many = Array.from({ length: 51 }, (_, i) => product({ id: `bulk_${i}` }));
    const r = priceOrder({ customer: alice, items: many.map((p) => ({ productId: p.id, quantity: 1 })), products: many });
    expect(codes(r)).toEqual(['TOO_MANY_LINES']);
  });

  it('rejects orders whose total would overflow the database column', () => {
    const pricey = product({ id: 'pricey', priceGbpMinor: 2_000_000_000 });
    const r = priceOrder({ customer: alice, items: [{ productId: 'pricey', quantity: 2 }], products: [pricey] });
    expect(codes(r)).toEqual(['ORDER_TOO_LARGE']);
  });

  it('reports every problem at once so the customer can fix the basket in one go', () => {
    const r = price(sophie, [[P.keyboard, 1], [P.bedsideTable, 1], [P.cable, 0]]);
    expect(codes(r).sort()).toEqual(['INSUFFICIENT_STOCK', 'INVALID_QUANTITY', 'PRODUCT_NOT_SOLD_IN_CURRENCY']);
  });
});

describe('stock', () => {
  it('allows ordering exactly the remaining stock', () => {
    expect(price(alice, [[P.monitor, 2]]).ok).toBe(true);
  });

  it('rejects more than the remaining stock and says how many are left', () => {
    const [error] = expectErrors(price(alice, [[P.monitor, 3]]));
    expect(error).toMatchObject({ code: 'INSUFFICIENT_STOCK', productId: 'prd_006', available: 2 });
    expect(error?.message).toBe('Only 2 of "27" 4K Monitor" left in stock.');
  });

  it('rejects out-of-stock products that do not allow backorders', () => {
    const [error] = expectErrors(price(alice, [[P.bedsideTable, 1]]));
    expect(error).toMatchObject({ code: 'INSUFFICIENT_STOCK', available: 0 });
  });

  it('allows out-of-stock products that allow selling when out of stock', () => {
    expect(expectQuote(price(alice, [[P.bookshelf, 3]])).lines[0]?.quantity).toBe(3);
  });
});
