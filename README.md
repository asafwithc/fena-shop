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

## Useful scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts API, worker and web app with live reload |
| `npm run db:migrate` | Applies pending SQL migrations |
| `npm run db:seed` | Loads `/seed` data (safe to re-run) |
| `npm run db:reset` | Wipes all data, migrates and reseeds (refuses in production) |
| `npm run db:generate` | Generates a new migration after editing `packages/db/src/schema.ts` |
| `npm run typecheck` | Type-checks every workspace |
| `npm test` | Runs the unit tests and the API integration tests (needs the `fena_test` database) |

## API

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/products` | Product catalogue |
| `POST` | `/api/orders/quote` | Prices a basket without saving it (checkout preview) |
| `POST` | `/api/orders` | Creates an order: `{ email, items: [{ productId, quantity }], couponCode? }` |
| `GET` | `/api/orders?email=&limit=&before=` | Lists orders, newest first, with cursor pagination |
| `GET` | `/api/orders/:id` | Order details, payment attempts and the actions available now |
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
- **No authentication** (out of scope). Order ids are random UUIDs, so they can't be guessed from one another, but anyone with a link can see that order. Listing orders by email would need login in production.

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
  worker/   Background jobs: expiry, emails, refunds
  web/      React + Vite front end
packages/
  shared/   Domain types, money helpers and the pricing engine (pure, used by all apps)
  orders/   Order lifecycle: create, pay, refund, expire (used by the API and the worker)
  db/       Drizzle schema, migrations, DB client and seed loader
seed/       Initial customers and products (written by us; see seed/README.md)
```
