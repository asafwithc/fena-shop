# Fena Orders

An Orders module for a small UK and Ireland online shop. Customers pick products, apply a coupon, see VAT and the total, and simulate a payment. Unpaid orders expire after 10 minutes. Paid orders get a confirmation email and can be refunded.

**Built with:** Node.js + TypeScript (Fastify), React, PostgreSQL.

## Run it locally

You need **Node.js 22.9+** and **PostgreSQL 14+**.

```bash
npm install
docker compose up -d          # starts Postgres (or use your own, see below)
cp .env.example .env
npm run db:migrate && npm run db:seed
npm run dev                   # API, worker and web app
```

Open **http://localhost:5173**.

No Docker? On macOS:

```bash
brew install postgresql@17 && brew services start postgresql@17
psql -d postgres -c "create role fena login password 'fena';" -c "create database fena owner fena;" -c "create database fena_test owner fena;"
```

**Try it:** enter `liam.murphy@example.com` at the top of the page (there's no login). Add 2 office chairs and 1 pair of headphones, apply coupon `TECH15`, and the total is **€697.99**. Then simulate a failed payment, a successful one, and a refund. Other test customers are listed in [seed/README.md](seed/README.md). Fena didn't send seed data, so I wrote it myself, with each customer and product covering an edge case.

## Architecture

The diagram shows how I'd run it in production. Locally, the same three programs run on one machine.

```mermaid
flowchart TB
    browser(["Customer's browser"])
    cdn["CDN<br/>serves the React app"]
    lb["Load balancer"]
    api["API servers × N<br/>handle requests"]
    worker["Workers × N<br/>background tasks"]
    db[("PostgreSQL<br/>orders, stock, coupons, job queue")]
    email["Email service"]
    pay["Payment service"]

    browser --> cdn
    browser -->|"API calls"| lb --> api
    api -->|"read / write"| db
    worker -->|"pick up jobs,<br/>expire unpaid orders"| db
    worker -->|"send emails"| email
    worker -->|"refunds"| pay
```

| Part | What it does |
|---|---|
| **Web app** (React) | Shop, cart, checkout, order pages. Works on phones and desktops. |
| **API** (Fastify) | Checks requests, applies the business rules, saves to the database. It keeps nothing in memory, so you can run many copies. |
| **Worker** | A separate program for things that must happen without a user request: expiring unpaid orders, sending emails, processing refunds. Many copies can run safely. |
| **PostgreSQL** | Stores everything, including the job queue for the worker. |

| | Built | Simulated | Needed for production |
|---|---|---|---|
| Web app, API, worker, database | ✅ | | Run several copies of each, behind a load balancer |
| Job queue, retries, order expiry | ✅ | | — |
| Payments | | ✅ (you pick success or failure) | A real provider like Stripe, confirming payments through webhooks |
| Emails | | ✅ (saved in the database, 30% fail on purpose to show retries) | A real email service |
| Login | | | Required. Out of scope for this task. |
| Monitoring | Logs only | | Metrics and alerts |

## Key decisions

- **Every order change is one database transaction.** Changes only apply if the order is still in the expected state, for example "still unpaid". If two things happen at once, only one wins. Two customers can't buy the last item, and a payment can't sneak in after the order expired.
- **Stock and the coupon are reserved when the order is created**, and released if it expires. Nobody pays for something that sold out while they were paying.
- **The worker does slow or unreliable work.** Payment saves a "send email" job in the same transaction and replies straight away. If the email fails, the worker retries with growing delays (5 s, 10 s, 20 s…) and gives up after 6 tries. The order stays paid either way, and no email is ever lost.
- **I used a Postgres table as the job queue, not RabbitMQ or Redis.** The job must be saved together with the payment, which a separate queue can't do in one step. Postgres was already there, so this adds nothing to run.
- **Money is stored in whole pennies and cents**, never decimals, so totals never drift.
- **One pricing module** is used by both the checkout preview and the real order, so the preview always matches the charge.

## Assumptions

- Prices use the customer's currency. VAT uses their delivery country (UK 20%, Ireland 23%). The two can differ: a UK customer can pay in EUR.
- A product with no price in the customer's currency can't be ordered.
- VAT is charged after the discount and rounded per line.
- One coupon per order. A category coupon only discounts that category, and a coupon that wouldn't discount anything is rejected.
- A failed payment keeps the order payable until the 10 minutes are up.
- A refund returns the items to stock, and the coupon stays used.
- Products that allow selling when out of stock can go below zero stock (backorders).
- An order with a 100% coupon is confirmed without payment.

## Known limitations

- No login: anyone with an order's link can view it.
- Payments and emails are simulated.
- Orders expire up to 5 seconds after their deadline (the worker checks every 5 s). A payment is still refused exactly at the deadline.
- No admin screen to retry an email that failed 6 times.

## Tests

```bash
npm test            # unit and integration tests (needs the fena_test database)
npm run test:e2e    # browser tests (uses your installed Chrome)
```

I focused on what's most likely to break in real use:

- **Pricing** (39 tests): currencies, VAT, coupons, rounding, and stock limits.
- **API with a real database** (23 tests): 5 customers buying the last item at once, double-clicking "Pay", and a payment racing the expiry.
- **Worker** (17 tests): email retries, giving up, a worker crashing mid-job, and several workers never doing the same job twice.
- **Browser** (8 tests, desktop and phone): the full order, pay, email and refund flow, plus expiry.

To check that the concurrency tests really work, I removed the locks: the tests failed. CI runs everything on every push.

## Production readiness

Before going live, I'd add:

- **Login**, so customers only see their own orders. Also rate limiting.
- **A real payment provider**, with payments confirmed through webhooks.
- **A real email service.**
- **Containers and a managed database** with backups, plus database migrations as a separate deploy step.
- **Monitoring:** alerts for failed payments, a growing job queue, and emails that failed every retry.

The design already supports running several API servers and workers at once.

## How I used AI

I built this with **Claude Code** as a pair programmer, in six small phases. I approved each phase before it was committed. The AI wrote most of the code and tests, and checked its work by running the tests and clicking through the app in a browser. I kept notes on every decision so I can explain it.

A few examples:

- **Planning.** I asked it to plan the whole process. It pointed out rules hidden in the data, for example that a customer's currency and country can differ, and that some products have no price in a currency.
- **Missing information.** No seed data came with the task. It drafted an email to ask for it, then we wrote our own seed data covering edge cases.
- **Asking instead of guessing.** I asked it to clean the folder structure and come up with a cleaner overall design. It asked what I meant before changing anything, then moved the tests into their own folders.
- **Catching bugs.** The tests caught a database query that counted order items wrong, and a timing bug where the order page said an email was sent but didn't show it. Both were fixed.
- **Changing course with a reason.** It first planned to use a queue library, then explained why a plain Postgres table was safer here.
