import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { discountCoupons, paymentAttempts } from '@fena/db';
import { completeRefund, expireDueOrders, payOrder } from '@fena/orders';
import { setupTestApp } from './helpers';

const t = setupTestApp();

const ALICE = 'alice.smith@example.com'; // GB / GBP, WELCOME10, FURNITURE20, expired SPRING15
const LIAM = 'liam.murphy@example.com'; // IE / EUR, TECH15 (electronics)

const pay = (id: string, outcome: 'succeeded' | 'failed', key?: string) =>
  t.post(`/api/orders/${id}/payments`, { outcome }, key ? { 'idempotency-key': key } : {});

describe('customer lookup', () => {
  it("returns the customer's currency, country and coupons, showing which are expired or used", async () => {
    await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }], couponCode: 'WELCOME10' });
    const res = await t.post('/api/customers/lookup', { email: 'ALICE.smith@example.com' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      name: 'Alice Smith',
      deliveryCountry: 'GB',
      orderCurrency: 'GBP',
      coupons: [
        { code: 'FURNITURE20', percentageBps: 2000, category: 'furniture', expired: false, used: false },
        { code: 'SPRING15', expired: true, used: false },
        { code: 'WELCOME10', expired: false, used: true },
      ],
    });
  });

  it('returns 422 for an unknown email', async () => {
    const res = await t.post('/api/customers/lookup', { email: 'nobody@example.com' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('CUSTOMER_NOT_FOUND');
  });
});

describe('quote', () => {
  it('prices a basket without creating an order', async () => {
    const res = await t.post('/api/orders/quote', {
      email: LIAM,
      items: [{ productId: 'prd_002', quantity: 2 }, { productId: 'prd_005', quantity: 1 }],
      couponCode: 'TECH15',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().quote).toMatchObject({ currency: 'EUR', discountMinor: 2250, vatMinor: 13_052, totalMinor: 69_799 });
    expect(await t.stockOf('prd_002')).toBe(12); // nothing reserved
  });

  it('rejects an email that does not belong to a customer', async () => {
    const res = await t.post('/api/orders/quote', { email: 'nobody@example.com', items: [{ productId: 'prd_009', quantity: 1 }] });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('CUSTOMER_NOT_FOUND');
  });
});

describe('create order', () => {
  it('creates a pending order, reserves stock and the coupon, and gives 10 minutes to pay', async () => {
    const before = Date.now();
    const order = await t.createOrder({
      email: '  Alice.Smith@Example.com ', // emails are matched case-insensitively
      items: [{ productId: 'prd_001', quantity: 2 }],
      couponCode: 'furniture20',
    });

    expect(order).toMatchObject({
      status: 'awaiting_payment',
      paymentStatus: 'pending',
      currency: 'GBP',
      coupon: { code: 'FURNITURE20', percentageBps: 2000, category: 'furniture' },
      totalMinor: 95_808, // 99 800 − 19 960 + 15 968 VAT
      availableActions: ['pay'],
    });
    expect(order.number).toBeGreaterThanOrEqual(1001);
    const minutesToPay = (Date.parse(order.expiresAt) - before) / 60_000;
    expect(minutesToPay).toBeGreaterThan(9.9);
    expect(minutesToPay).toBeLessThan(10.1);

    expect(await t.stockOf('prd_001')).toBe(3);
    expect((await t.coupon('cus_001', 'FURNITURE20')).redeemedByOrderId).toBe(order.id);
  });

  it('returns every pricing problem with a 422', async () => {
    const res = await t.post('/api/orders', {
      email: ALICE,
      items: [{ productId: 'prd_004', quantity: 1 }, { productId: 'prd_008', quantity: 1 }],
      couponCode: 'SPRING15',
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.details.map((d: { code: string }) => d.code).sort()).toEqual([
      'COUPON_EXPIRED',
      'INSUFFICIENT_STOCK',
      'PRODUCT_NOT_SOLD_IN_CURRENCY',
    ]);
  });

  it('rejects malformed requests with a 400', async () => {
    const res = await t.post('/api/orders', { email: 'not-an-email', items: [] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('INVALID_REQUEST');
  });

  it('sells the last item to exactly one of several simultaneous customers', async () => {
    // Desk Lamp has 1 in stock and doesn't allow backorders.
    const emails = [ALICE, 'james.wilson@example.com', 'noah.brown@example.com', 'ciara.byrne@example.com', LIAM];
    const results = await Promise.all(
      emails.map((email) => t.post('/api/orders', { email, items: [{ productId: 'prd_010', quantity: 1 }] })),
    );

    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    const rejected = results.filter((r) => r.statusCode === 422);
    expect(rejected).toHaveLength(4);
    for (const r of rejected) expect(r.json().error.details[0].code).toBe('INSUFFICIENT_STOCK');
    expect(await t.stockOf('prd_010')).toBe(0);
  });

  it('lets a coupon be used by only one of two simultaneous orders', async () => {
    const body = { email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }], couponCode: 'WELCOME10' };
    const results = await Promise.all([t.post('/api/orders', body), t.post('/api/orders', body)]);

    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 422]);
    expect(results.find((r) => r.statusCode === 422)!.json().error.details[0].code).toBe('COUPON_ALREADY_USED');
  });

  it('allows backorders below zero stock when the product permits it', async () => {
    await t.createOrder({ email: ALICE, items: [{ productId: 'prd_003', quantity: 2 }] });
    expect(await t.stockOf('prd_003')).toBe(-2);
  });

  it('confirms a zero-total order (100% coupon) without payment', async () => {
    await t.db.insert(discountCoupons).values({ customerId: 'cus_001', code: 'FREE', discountPercentage: '100' });
    const order = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }], couponCode: 'FREE' });
    expect(order).toMatchObject({ totalMinor: 0, paymentStatus: 'paid', status: 'confirmed', availableActions: ['refund'] });
    expect((await t.customer('cus_001')).completedOrdersCount).toBe(6);
  });
});

describe('payments', () => {
  it('keeps the order payable after a failed attempt, then confirms it on success', async () => {
    const order = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });

    const failed = await pay(order.id, 'failed');
    expect(failed.statusCode).toBe(200);
    expect(failed.json()).toMatchObject({ paymentStatus: 'pending', availableActions: ['pay'] });

    const paid = (await pay(order.id, 'succeeded')).json();
    expect(paid).toMatchObject({ paymentStatus: 'paid', status: 'confirmed', availableActions: ['refund'] });
    expect(paid.paidAt).not.toBeNull();
    expect(paid.paymentAttempts.map((a: { outcome: string }) => a.outcome)).toEqual(['failed', 'succeeded']);
    expect((await t.customer('cus_001')).completedOrdersCount).toBe(6);
  });

  it('refuses to take payment twice', async () => {
    const order = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });
    await pay(order.id, 'succeeded');
    const again = await pay(order.id, 'succeeded');
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('ORDER_NOT_PAYABLE');
  });

  it('treats a repeated request with the same idempotency key as one payment, even when simultaneous', async () => {
    const order = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });
    const key = 'double-click-0001';
    const results = await Promise.all([pay(order.id, 'succeeded', key), pay(order.id, 'succeeded', key)]);

    expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
    const attempts = await t.db.select().from(paymentAttempts).where(eq(paymentAttempts.orderId, order.id));
    expect(attempts).toHaveLength(1);
    expect((await t.customer('cus_001')).completedOrdersCount).toBe(6); // counted once
  });

  it('rejects an idempotency key that was used for a different order', async () => {
    const a = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });
    const b = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });
    await pay(a.id, 'failed', 'shared-key-0001');
    const res = await pay(b.id, 'succeeded', 'shared-key-0001');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('refuses payment after the 10-minute deadline even if the worker has not run yet', async () => {
    const order = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_006', quantity: 2 }], couponCode: 'WELCOME10' });
    await t.makeOverdue(order.id);

    const res = await pay(order.id, 'succeeded');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ORDER_EXPIRED');

    const after = (await t.get(`/api/orders/${order.id}`)).json();
    expect(after).toMatchObject({ paymentStatus: 'expired', status: 'cancelled', availableActions: [] });
    expect(await t.stockOf('prd_006')).toBe(2); // stock returned
    expect((await t.coupon('cus_001', 'WELCOME10')).redeemedByOrderId).toBeNull(); // coupon usable again
    expect((await t.customer('cus_001')).abandonedOrdersCount).toBe(1);
  });

  it('never ends up both paid and expired when payment and the expiry sweep race', async () => {
    for (let i = 0; i < 10; i++) {
      const order = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });
      await t.makeOverdue(order.id);
      await Promise.allSettled([payOrder(t.db, order.id, { outcome: 'succeeded' }), expireDueOrders(t.db)]);

      const after = (await t.get(`/api/orders/${order.id}`)).json();
      expect(after.paymentStatus).toBe('expired');
      expect(after.paidAt).toBeNull();
      expect(after.paymentAttempts).toHaveLength(0);
    }
    expect(await t.stockOf('prd_009')).toBe(100); // every unit returned exactly once
  });
});

describe('expiry sweep', () => {
  it('expires only overdue unpaid orders, and running it again does nothing', async () => {
    const overdue = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_010', quantity: 1 }] });
    const fresh = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });
    const paid = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });
    await pay(paid.id, 'succeeded');
    await t.makeOverdue(overdue.id);
    await t.makeOverdue(paid.id);

    expect(await expireDueOrders(t.db)).toBe(1);
    expect(await expireDueOrders(t.db)).toBe(0);

    expect((await t.get(`/api/orders/${overdue.id}`)).json().paymentStatus).toBe('expired');
    expect((await t.get(`/api/orders/${fresh.id}`)).json().paymentStatus).toBe('pending');
    expect((await t.get(`/api/orders/${paid.id}`)).json().paymentStatus).toBe('paid');
    expect(await t.stockOf('prd_010')).toBe(1);
  });
});

describe('refunds', () => {
  it('accepts a refund request for a paid order, and the worker step completes it', async () => {
    const order = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_006', quantity: 1 }] });
    await pay(order.id, 'succeeded');

    const requested = await t.post(`/api/orders/${order.id}/refund`, {});
    expect(requested.statusCode).toBe(202);
    expect(requested.json()).toMatchObject({ paymentStatus: 'refund_pending', availableActions: [] });

    const again = await t.post(`/api/orders/${order.id}/refund`, {});
    expect(again.statusCode).toBe(202); // repeating is harmless

    expect(await completeRefund(t.db, order.id)).toBe(true);
    expect(await completeRefund(t.db, order.id)).toBe(false); // processed once

    const after = (await t.get(`/api/orders/${order.id}`)).json();
    expect(after).toMatchObject({ paymentStatus: 'refunded', status: 'cancelled' });
    expect(after.refundedAt).not.toBeNull();
    expect(await t.stockOf('prd_006')).toBe(2);
    expect((await t.customer('cus_001')).completedOrdersCount).toBe(6); // stays counted (see README)
  });

  it('refuses refunds for orders that were never paid', async () => {
    const order = await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: 1 }] });
    const res = await t.post(`/api/orders/${order.id}/refund`, {});
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('REFUND_NOT_ALLOWED');
  });
});

describe('order management', () => {
  it('lists orders newest first, filtered by email, with cursor pagination', async () => {
    for (let i = 0; i < 3; i++) await t.createOrder({ email: ALICE, items: [{ productId: 'prd_009', quantity: i + 1 }] });
    await t.createOrder({ email: LIAM, items: [{ productId: 'prd_009', quantity: 1 }] });

    const first = (await t.get(`/api/orders?email=${encodeURIComponent(ALICE)}&limit=2`)).json();
    expect(first.orders).toHaveLength(2);
    expect(first.orders.map((o: { itemCount: number }) => o.itemCount)).toEqual([3, 2]);
    expect(first.nextCursor).not.toBeNull();

    const second = (await t.get(`/api/orders?email=${encodeURIComponent(ALICE)}&limit=2&before=${first.nextCursor}`)).json();
    expect(second.orders.map((o: { itemCount: number }) => o.itemCount)).toEqual([1]);
    expect(second.nextCursor).toBeNull();

    expect((await t.get('/api/orders')).json().orders).toHaveLength(4);
  });

  it('returns 404 for unknown or malformed order ids', async () => {
    expect((await t.get('/api/orders/00000000-0000-0000-0000-000000000000')).statusCode).toBe(404);
    expect((await t.get('/api/orders/not-a-uuid')).statusCode).toBe(404);
  });

  it('returns order lines in the order the customer added them', async () => {
    const order = await t.createOrder({
      email: ALICE,
      items: [{ productId: 'prd_012', quantity: 1 }, { productId: 'prd_001', quantity: 1 }, { productId: 'prd_009', quantity: 1 }],
    });
    expect(order.lines.map((l) => l.productId)).toEqual(['prd_012', 'prd_001', 'prd_009']);
  });
});
