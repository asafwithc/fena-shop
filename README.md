# Fena Orders

The Orders module for a small UK and Ireland e-commerce shop. Customers browse products, build an order, apply a coupon, see VAT and totals, and simulate payment. Unpaid orders expire after 10 minutes on the server. Paid orders get a confirmation email from a background worker, with retries, and can be refunded.

**Stack:** Node.js + TypeScript (Fastify), React (Vite), PostgreSQL (Drizzle). Tested with Vitest and Playwright.

## Quick start

**Requirements:** Node.js 22.9+ (developed on 24, see `.nvmrc`) and PostgreSQL 14+.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Start Postgres. **With Docker:**

   ```bash
   docker compose up -d
   ```

   **Or with Homebrew on macOS:**

   ```bash
   brew install postgresql@17 && brew services start postgresql@17
   psql -d postgres -c "create role fena login password 'fena';" -c "create database fena owner fena;" -c "create database fena_test owner fena;"
   ```

3. Configure, create the tables and load the seed data:

   ```bash
   cp .env.example .env
   npm run db:migrate && npm run db:seed
   ```

4. Run the API, worker and web app together:

   ```bash
   npm run dev
   ```

   Open **http://localhost:5173**. The API runs on http://localhost:3000.

## Try it

Enter a customer email at the top of the page. There's no login: the brief only asks for an email.

| Email | What it shows |
|---|---|
| `liam.murphy@example.com` | Ireland, EUR, 23% VAT. 2 office chairs + 1 headphones with coupon `TECH15` (electronics only) = **€697.99** |
| `alice.smith@example.com` | UK, GBP, 20% VAT. Coupons `WELCOME10`, `FURNITURE20`, and an expired `SPRING15` |
| `sophie.taylor@example.com` | UK delivery but pays in **EUR**: GBP-only products can't be added |
| `aoife.kelly@example.com` | Several coupons, including 50% off everything |

Things to try:
- **Simulate a failed payment, then a successful one.** The confirmation email appears on the order page. About 1 in 3 emails fail on the first try on purpose, and the page shows the retry.
- **Request a refund.** It completes in the background a few seconds later.
- **Leave an order unpaid.** It expires after 10 minutes, even with the browser closed, and its stock is released. To skip the wait:
  `psql postgres://fena:fena@localhost:5432/fena -c "update orders set expires_at = now() where payment_status = 'pending'"`
- **Race for the last Desk Lamp** from two browsers: only one order succeeds, and the other sees a clear message.

The seed customers and products, and the edge cases each one covers, are listed in [seed/README.md](seed/README.md). Fena didn't provide seed data, so we wrote our own.

## Architecture

```mermaid
flowchart LR
    browser(["Browser<br/>React app"]) -->|"/api"| api["API<br/>stateless, N instances"]
    api -->|"transactions"| pg[("PostgreSQL<br/>orders, stock, jobs")]
    worker["Worker<br/>N instances"] -->|"claim jobs, expire orders"| pg
    worker -->|"emails"| mail["Email provider<br/>(simulated)"]
    worker -->|"refunds"| pay["Payment provider<br/>(simulated)"]
```

- **The API** validates requests and applies the business rules. It is stateless, so any number of instances can run behind a load balancer.
- **The worker** is a separate process for work that must happen without a request: expiring unpaid orders, sending confirmation emails and processing refunds.
- **PostgreSQL** is the source of truth and also holds the job queue. A job is written in **the same transaction** as the payment or refund request (the *transactional outbox* pattern), so it can't be lost. Workers claim jobs with `FOR UPDATE SKIP LOCKED`, retry failures with exponential backoff, and mark a job `dead` after the last attempt.
- **Every order state change is one transaction guarded by the current state.** With row locks taken in a fixed order, this keeps orders correct when many instances run at once: two customers can't buy the last item, and a payment can't race the expiry.

The full production architecture is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): diagrams, data flows, and which parts are implemented, simulated, or still needed.

## Key decisions and assumptions

- **Currency comes from the customer, VAT from the delivery country**, independently. A product with no price in the customer's currency can't be ordered.
- **VAT is charged after the discount**, rounded half up per line. Money is always integer minor units.
- **Stock and the coupon are reserved when the order is created** and released if it expires, so nobody pays for something that sold out meanwhile.
- **A failed payment keeps the order payable** until the deadline. A payment after the deadline is refused even if the worker hasn't expired the order yet.
- **Email and refunds are asynchronous.** Payment never waits for or depends on email; a refund is accepted (202) and completed by the worker.
- **Refunds return stock** and keep the coupon used. **A 100% coupon order** is confirmed without payment.

All decisions, with their reasons, are in [docs/DECISIONS.md](docs/DECISIONS.md).

## Tests

| Layer | What it covers | Command |
|---|---|---|
| Unit (39) | Pricing: currency, VAT, coupons, rounding, limits, stock; plus 500 generated baskets that must always add up | `npm test` |
| API integration (23) | Real Postgres. Five customers buying the last item at once, coupon races, idempotent and double payments, payment versus expiry, refunds, pagination | `npm test` |
| Worker integration (17) | Email retries and backoff, giving up after max attempts, a crashed worker's job taken over, concurrent workers never doing a job twice, refunds | `npm test` |
| End to end (8) | The full flow in a real browser on desktop and phone: order, failed then successful payment, email, refund, expiry, and validation | `npm run test:e2e` |

The tests focus on the cases most likely to go wrong in production: concurrency, failures and retries. To prove the concurrency tests work, the locks were removed temporarily and the tests failed. The e2e tests use your installed Chrome locally, and CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs everything against a Postgres service.

## Project layout

```
apps/
  api/      Fastify HTTP API
  worker/   Background work: order expiry, emails, refunds (simulated providers)
  web/      React app, plus Playwright end-to-end tests in e2e/
packages/
  shared/   Pricing engine, money helpers, domain and API types (pure; used by every app)
  orders/   Order lifecycle and the Postgres job queue (used by the API and worker)
  db/       Drizzle schema, SQL migrations, seed loader
seed/       Seed customers and products
docs/       Architecture, decisions, API, production readiness, AI usage
```

| Script | What it does |
|---|---|
| `npm run dev` | API, worker and web app with live reload |
| `npm run db:migrate` / `db:seed` / `db:reset` | Apply migrations / load seed data / wipe and reseed (refuses in production) |
| `npm run typecheck` | Type-check every workspace |
| `npm test` / `npm run test:e2e` | Unit and integration tests / browser tests (need the `fena_test` database) |

## Known limitations

- **No authentication** (out of scope): anyone with an order link can view it, and customers can be looked up by email.
- **Payments, refunds and email are simulated.** A real provider would confirm payments through webhooks.
- **No admin tooling**: retrying a `dead` job means updating it in SQL.
- **Orders expire within about 5 seconds after their deadline** (the sweep interval). Payment is refused exactly at the deadline, though.
- **No metrics or alerting yet**, only structured logs.

What production would need is in [docs/PRODUCTION.md](docs/PRODUCTION.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md): production design, data flows, implemented vs simulated
- [Decisions and assumptions](docs/DECISIONS.md): technology choices, pricing, order lifecycle, background jobs, front end
- [API reference](docs/API.md)
- [Production readiness](docs/PRODUCTION.md)
- [How AI was used](docs/AI_USAGE.md)
