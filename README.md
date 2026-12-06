# Fena Orders

Orders module for a small UK/Ireland e-commerce shop: checkout with coupons and VAT, simulated payments, automatic expiry of unpaid orders, confirmation emails and refunds.

> Work in progress. Architecture, decisions, tests and AI-usage notes will be added as the phases land.

## Requirements

- Node.js 22.9+ (developed on 24, see `.nvmrc`)
- PostgreSQL 14+, either via Docker or installed locally

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Start Postgres. **With Docker:**

   ```bash
   docker compose up -d
   ```

   **Without Docker (macOS, Homebrew):**

   ```bash
   brew install postgresql@17 && brew services start postgresql@17
   psql -d postgres -c "create role fena login password 'fena';" -c "create database fena owner fena;" -c "create database fena_test owner fena;"
   ```

3. Configure the environment:

   ```bash
   cp .env.example .env
   ```

4. Create the tables and load the seed data:

   ```bash
   npm run db:migrate && npm run db:seed
   ```

5. Run the API, worker and web app together:

   ```bash
   npm run dev
   ```

   - Web app: http://localhost:5173
   - API: http://localhost:3000 (health checks at `/health/live` and `/health/ready`)

## Try it

Open http://localhost:5173 and enter a customer email at the top (there's no login; the brief asks only for an email). Good ones to try:

| Email | What it shows |
|---|---|
| `liam.murphy@example.com` | Ireland, EUR, 23% VAT. Coupon `TECH15` (electronics only). 2 chairs + 1 headphones with TECH15 = **€697.99** |
| `alice.smith@example.com` | UK, GBP, 20% VAT. `WELCOME10`, `FURNITURE20`, and an expired `SPRING15` |
| `sophie.taylor@example.com` | UK delivery but pays in **EUR**: GBP-only products can't be added |
| `aoife.kelly@example.com` | Several coupons, including 50% off everything |

Things to try:
- **Simulate a failed payment**, then a successful one. Watch the confirmation email appear on the order page; about 1 in 3 fail first and retry, which the page shows.
- **Request a refund** on a paid order. It completes in the background a few seconds later.
- **Leave an order unpaid.** It expires after 10 minutes even with the browser closed, and its stock goes back. To skip the wait:
  `psql postgres://fena:fena@localhost:5432/fena -c "update orders set expires_at = now() where payment_status = 'pending'"`
- **Put the last Desk Lamp in your cart**, buy it as another customer in a second browser, then try to order: checkout explains it's out of stock.

All seed customers and the edge cases they cover are listed in [`seed/README.md`](seed/README.md).

## Front end

React + Vite, with React Router for pages and TanStack Query for server data. Plain CSS (mobile-first, follows the system dark mode); no UI library, since visual design isn't the focus.

| Page | What it does |
|---|---|
| Shop `/` | Products with prices in the shopper's currency and stock labels. Uses the same availability rules as the server, so it never offers something checkout would reject. |
| Cart `/cart` | Quantities, coupon (with the customer's own coupons as one-click chips), and a **live quote from the server** on every change, so the preview always equals the charge. Problems appear next to the item they concern. |
| Order `/orders/:id` | Status, countdown to expiry, simulate payment success/failure, refund with confirmation, history, background tasks (email/refund status, retries) and the sent email. **Refreshes every 2 s while something can change on its own**, and stops once the order is settled. |
| Orders `/orders` | Your orders or all orders, with "load more". A table on desktop, cards on phones. |

Decisions:
- **Prices are never calculated only in the browser.** The cart asks the API for a quote (debounced). The browser shares the pricing *types* and availability rules from `@fena/shared` but trusts the server's numbers.
- **Each payment click sends a fresh idempotency key**, and the buttons are disabled while a request is in flight.
- **Polling instead of WebSockets:** simple, works through any proxy, and the order page only polls while something is pending. Server-sent events would be the next step at scale.
- **Customer email and cart are kept in `localStorage`**, so a reload doesn't lose them.
- **The customer lookup uses POST**, so emails don't end up in URLs and access logs.
- **Accessibility:** labelled inputs, errors announced with `role="alert"`, 44px touch targets, 16px inputs (no iOS zoom), keyboard focus styles. Email HTML is shown in a sandboxed iframe.

## Useful scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts API, worker and web app with live reload |
| `npm run db:migrate` | Applies pending SQL migrations |
| `npm run db:seed` | Loads `/seed` data (safe to re-run) |
| `npm run db:reset` | Wipes all data, migrates and reseeds (refuses in production) |
| `npm run db:generate` | Generates a new migration after editing `packages/db/src/schema.ts` |
| `npm run typecheck` | Type-checks every workspace |
| `npm test` | Runs the unit tests and the API and worker integration tests (needs the `fena_test` database) |

## API

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/products` | Product catalogue |
| `POST` | `/api/customers/lookup` | Customer's currency, country and coupons by email: `{ email }` |
| `POST` | `/api/orders/quote` | Prices a basket without saving it (checkout preview) |
| `POST` | `/api/orders` | Creates an order: `{ email, items: [{ productId, quantity }], couponCode? }` |
| `GET` | `/api/orders?email=&limit=&before=` | Lists orders, newest first, with cursor pagination |
| `GET` | `/api/orders/:id` | Order details, payment attempts, background tasks and the actions available now |
| `GET` | `/api/orders/:id/emails` | Emails sent for the order (simulated mailer) |
| `POST` | `/api/orders/:id/payments` | Simulates a payment: `{ outcome: "succeeded" \| "failed" }`, optional `Idempotency-Key` header |
| `POST` | `/api/orders/:id/refund` | Requests a full refund (202; the worker completes it) |

Errors always look like `{ "error": { "code", "message", "details?" } }`: 400 for a malformed request, 404 for an unknown order, 409 for an action the order's state doesn't allow, 422 for a business rule (unknown customer, pricing problems).

## Order lifecycle

| Event | `status` | `paymentStatus` | Side effects |
|---|---|---|---|
| Order created | `awaiting_payment` | `pending` | Stock and coupon reserved; 10-minute deadline set |
| Payment failed | `awaiting_payment` | `pending` | Attempt recorded; customer can retry until the deadline |
| Payment succeeded | `confirmed` | `paid` | `completedOrdersCount` +1 |
| Deadline passed | `cancelled` | `expired` | Stock and coupon released; `abandonedOrdersCount` +1 |
| Refund requested | `confirmed` | `refund_pending` | Worker picks it up |
| Refund completed | `cancelled` | `refunded` | Stock returned |

`status` describes the order and `paymentStatus` describes the money, which is why the brief asks for both.

**How correctness is kept with many instances running at once**
- Every change is one transaction, guarded by the current state (`UPDATE ... WHERE payment_status = 'pending'`). If two things race, exactly one wins and the other gets a clear error.
- Creating an order locks the customer's coupons and the products it buys, so two customers can't both get the last item or the same coupon.
- Paying locks the order, so a payment, the expiry sweep and a double-clicked "Pay" are handled one at a time.
- Rows are always locked in the same order (coupons, then products by id) to avoid deadlocks.
- All times come from the database clock, so servers with slightly different clocks agree on when an order expires.
- A payment that arrives after the deadline is refused, even if the expiry worker hasn't run yet.

**Assumptions**
- **Stock and coupons are reserved when the order is created**, not when it's paid. Otherwise a customer could pay for something that sold out while they were typing their card details. Unpaid orders give them back after 10 minutes.
- **Backorders:** for products that allow selling when out of stock, `inStock` goes below zero. The negative number is how many units are owed to customers.
- **Failed payments** don't cancel the order. There is no limit on retries within the 10 minutes.
- **Zero-total orders** (100% coupon) need no payment and are confirmed immediately.
- **Refunds** return the items to stock, as if the order was cancelled before dispatch or the goods came back. The coupon is not reissued, and the order still counts in `completedOrdersCount`. Reissuing a coupon is a customer-service decision.
- **No authentication** (out of scope). Order ids are random UUIDs, so they can't be guessed from one another, but anyone with a link can see that order. Listing orders by email, and looking up a customer's coupons by email, would need login in production.

## Background processing

The worker (`apps/worker`) does everything that must happen without an incoming request. It's a separate process, so it can be scaled and restarted independently of the API.

| Work | How it's triggered | Behaviour |
|---|---|---|
| **Order expiry** | Sweeps every 5 s for unpaid orders past their deadline | Doesn't depend on the customer or the browser. Releases stock and coupon. Payments after the deadline are also refused by the API, so the few seconds between sweeps can't be exploited. |
| **Confirmation email** | Job queued in the same transaction as the successful payment | Payment returns immediately. A failed send never changes the order. Up to 6 attempts with exponential backoff (5 s, 10 s, 20 s…), then marked `dead`. |
| **Refund** | Job queued in the same transaction as the refund request | Calls the simulated payment provider, retries failures (up to 10 attempts), then marks the order refunded and returns the stock. |

**Why a `jobs` table instead of a separate queue (Redis, SQS, pg-boss)?**
The job row is inserted in the same database transaction as the payment (the *transactional outbox* pattern). If the payment is saved, the job is too; if it rolls back, the job never existed. With a separate queue you can end up with a payment saved but its message lost, or a message for a payment that was rolled back. Postgres is already required, so this adds no infrastructure. At much higher volume, a relay would forward these rows to a dedicated broker (see production notes).

**How jobs stay safe with several workers and crashes**
- Workers claim jobs with `FOR UPDATE SKIP LOCKED`, so two workers never take the same job.
- A claimed job is leased for 60 s. If its worker crashes, the lease runs out and another worker takes it over. Nothing is lost on a restart.
- Delivery is therefore *at least once*, so every handler is safe to repeat:
  - The email is stored once per job (unique `job_id`).
  - A refund is skipped if the order is already refunded, and is sent with an idempotency key, as real providers expect.
- After the last attempt a job is marked `dead` with its last error, rather than retried forever. In production this would raise an alert. The order page shows each task's status, attempts and last error.

**Simulation:** by default 30% of emails and 20% of refunds fail temporarily, so retries are visible. Set `EMAIL_FAILURE_RATE=0` and `REFUND_FAILURE_RATE=0` to turn this off. Sent emails are stored in the `emails` table and returned by `GET /api/orders/:id/emails`.

## Pricing decisions

The pricing engine lives in [`packages/shared/src/pricing.ts`](packages/shared/src/pricing.ts). It is pure, so the API and the checkout preview use exactly the same code.

| Topic | Decision | Why |
|---|---|---|
| Money | Integer minor units; percentages as integer basis points. No floats. | Floats can't represent 0.1 exactly, so money totals drift. |
| Currency | The customer's `orderCurrency`. Products without a price in it can't be ordered. | The customer record fixes the currency; we never convert prices. |
| VAT | Standard rate of the delivery country: GB 20%, IE 23%. Charged on the price after discount. | VAT is due on what the customer actually pays. |
| Currency vs. country | Independent: a GB customer paying in EUR pays EUR prices with UK VAT. | The data allows it, and the brief ties VAT to the delivery country only. |
| Coupons | One per order. Must belong to the customer, not be expired, not already used. A category coupon discounts only that category; no category means every line. | Matches the coupon structure. A coupon that discounts nothing is rejected so the customer isn't misled. |
| Unknown coupons | Someone else's code gets the same error as a non-existent code. | Doesn't reveal which codes exist. |
| Rounding | Discount and VAT are rounded half up per line; order totals are the sum of the lines. | Every line on the receipt adds up exactly to the total. HMRC allows line-level rounding if it's applied consistently (VAT Notice 700); Irish rules should be confirmed with finance. |
| Limits | Max 99 of one product, 50 different products, and a total within the database column (about £21m). | Stops abuse and overflow; easy to raise. |
| Stock | Checked in the quote for a clear message, then enforced atomically when the order reserves stock. | Another customer may buy the last item between preview and order. |
| 100% coupons | Allowed; the total can be 0, never negative. | Valid business case (e.g. a goodwill voucher). How a zero-total order is paid is decided in the orders flow. |

## Project layout

```
apps/
  api/      Fastify HTTP API (stateless, scales horizontally)
  worker/   Background work: order expiry, confirmation emails, refunds (simulated mailer and provider)
  web/      React + Vite front end (shop, cart, orders)
packages/
  shared/   Domain types, money helpers, pricing engine and the API contract types (pure, used by all apps)
  orders/   Order lifecycle and the Postgres job queue (used by the API and the worker)
  db/       Drizzle schema, migrations, DB client and seed loader
seed/       Initial customers and products (written by us; see seed/README.md)
```
