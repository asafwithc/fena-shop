import { type Page, expect, test } from '@playwright/test';
import pg from 'pg';

// Each test runs on a desktop and a phone viewport against the same database,
// so the main flow uses a different customer per viewport (coupons are single-use).
const scenarios = {
  desktop: { email: 'liam.murphy@example.com', coupon: 'TECH15', total: '€697.99' }, // worked example in the README
  mobile: { email: 'aoife.kelly@example.com', coupon: 'VIP50', total: '€362.83' },
} as const;

async function shopAs(page: Page, email: string) {
  await page.goto('/');
  await page.getByLabel('Your email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('button', { name: 'Change' })).toBeVisible();
}

function productCard(page: Page, name: string) {
  return page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
}

test('order, failed then successful payment, confirmation email and refund', async ({ page }, testInfo) => {
  const s = scenarios[testInfo.project.name as keyof typeof scenarios];
  await shopAs(page, s.email);

  // Shop: prices in the customer's currency.
  const chair = productCard(page, 'Ergonomic Office Chair');
  await expect(chair.getByText('€219.99')).toBeVisible();
  await chair.getByRole('button', { name: 'Increase' }).click();
  await chair.getByRole('button', { name: 'Add to cart' }).click();
  await productCard(page, 'Wireless Headphones').getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByRole('link', { name: /Cart/ })).toContainText('3');

  // Checkout: live quote with the coupon.
  await page.getByRole('link', { name: /Cart/ }).click();
  await page.getByRole('button', { name: new RegExp(`^${s.coupon}`) }).click();
  await expect(page.getByText(`${s.coupon} applied`)).toBeVisible();
  await page.getByRole('button', { name: `Place order · ${s.total}` }).click();

  // Order page: pending with a countdown.
  await expect(page.getByRole('heading', { name: /Order #\d+/ })).toBeVisible();
  await expect(page.getByText('Awaiting payment').first()).toBeVisible();
  await expect(page.getByText(/within \d+:\d\d/)).toBeVisible();

  // A failed attempt keeps the order payable.
  await page.getByRole('button', { name: 'Simulate failed payment' }).click();
  await expect(page.getByText('Last attempt failed')).toBeVisible();

  // Success: paid, and the worker sends the confirmation email in the background.
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();
  await expect(page.getByText('Sent', { exact: true })).toBeVisible();
  const emailLink = page.getByRole('button', { name: /Your order #\d+ is confirmed/ });
  await emailLink.click();
  await expect(page.frameLocator('iframe.email-preview').getByText(`Total paid`)).toBeVisible();
  await expect(page.frameLocator('iframe.email-preview').getByText(s.total)).toBeVisible();

  // Refund: requested, then completed by the worker.
  await page.getByRole('button', { name: 'Request full refund' }).click();
  await page.getByRole('button', { name: 'Yes, refund' }).click();
  await expect(page.getByText('Refunded', { exact: true })).toBeVisible();
  await expect(page.getByText('Order cancelled')).toBeVisible();
});

test('an unpaid order expires on the server and the page shows it', async ({ page }) => {
  await shopAs(page, 'james.wilson@example.com');
  await productCard(page, 'Cotton Throw Cushion').getByRole('button', { name: 'Add to cart' }).click();
  await page.getByRole('link', { name: /Cart/ }).click();
  await page.getByRole('button', { name: /^Place order · £/ }).click();
  await expect(page.getByRole('heading', { name: /Order #\d+/ })).toBeVisible();

  // Pretend 10 minutes passed: move the deadline into the past directly in the database.
  const orderId = page.url().split('/').pop()!;
  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5432/fena_test' });
  await db.connect();
  try {
    await db.query(`update orders set expires_at = now() - interval '1 second' where id = $1`, [orderId]);
  } finally {
    await db.end();
  }

  await expect(page.getByText('Expired', { exact: true })).toBeVisible();
  await expect(page.getByText(/wasn't paid within 10 minutes/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Simulate successful payment' })).toHaveCount(0);
});

test('an unknown email is rejected', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your email').fill('nobody@example.com');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toHaveText('No customer found with this email address.');
});

test('products not sold in the customer currency cannot be added', async ({ page }) => {
  await shopAs(page, 'sophie.taylor@example.com'); // UK delivery, pays in EUR
  const keyboard = productCard(page, 'Mechanical Keyboard'); // GBP only
  await expect(keyboard.getByText('Not sold in EUR')).toBeVisible();
  await expect(keyboard.getByRole('button', { name: 'Add to cart' })).toHaveCount(0);
});
