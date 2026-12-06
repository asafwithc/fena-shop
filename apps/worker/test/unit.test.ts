import { describe, expect, it } from 'vitest';
import type { OrderDto } from '@fena/orders';
import { retryDelayMs } from '@fena/orders';
import { renderOrderConfirmation } from '../src/email-template';

describe('retryDelayMs', () => {
  const noJitter = () => 0.5; // 0.8 + 0.5 × 0.4 = 1.0

  it('doubles the delay on each attempt', () => {
    expect([1, 2, 3, 4].map((n) => retryDelayMs(n, 5000, 300_000, noJitter))).toEqual([5000, 10_000, 20_000, 40_000]);
  });

  it('caps the delay', () => {
    expect(retryDelayMs(20, 5000, 300_000, noJitter)).toBe(300_000);
  });

  it('spreads retries by ±20% so failed jobs do not all retry at once', () => {
    expect(retryDelayMs(1, 10_000, 300_000, () => 0)).toBe(8000);
    expect(retryDelayMs(1, 10_000, 300_000, () => 1)).toBe(12_000);
  });
});

describe('renderOrderConfirmation', () => {
  const order = {
    number: 1001,
    currency: 'GBP',
    deliveryCountry: 'GB',
    vatRateBps: 2000,
    coupon: null,
    lines: [
      { productName: 'Lamp <script>alert(1)</script>', quantity: 2, unitPriceMinor: 1000, subtotalMinor: 2000 },
    ],
    subtotalMinor: 2000,
    discountMinor: 0,
    vatMinor: 400,
    totalMinor: 2400,
  } as unknown as OrderDto;

  it('includes the order number, lines and totals', () => {
    const email = renderOrderConfirmation(order);
    expect(email.subject).toBe('Your order #1001 is confirmed');
    expect(email.text).toContain('VAT (20%): £4.00');
    expect(email.text).toContain('Total paid: £24.00');
    expect(email.text).not.toContain('Discount');
  });

  it('shows the discount line only when a coupon was used', () => {
    const withCoupon = { ...order, coupon: { code: 'WELCOME10', percentageBps: 1000, category: null }, discountMinor: 200 };
    expect(renderOrderConfirmation(withCoupon).text).toContain('Discount (WELCOME10, 10%): −£2.00');
  });

  it('escapes product names in the HTML version', () => {
    const { html } = renderOrderConfirmation(order);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
