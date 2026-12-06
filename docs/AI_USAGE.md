# How AI was used

I built this with **Claude Code** (Anthropic's coding agent, in the Claude desktop app) as a pair programmer. I decided the scope and order of work, answered its questions where the brief was ambiguous, reviewed and approved each phase before it was committed, and kept notes on every decision so I can explain it. The AI wrote most of the code and tests, ran them, and checked its own work in a real browser.

## How the work was organised

The work ran in six phases. Each one ended with tests passing, a short summary, and my go-ahead before committing:

1. Setup: monorepo, Postgres, schema, seed data
2. Pricing engine with unit tests
3. Orders API, with concurrency handled and integration tests
4. Background worker: expiry, emails, refunds
5. React UI, tested in the browser
6. End-to-end tests, CI and documentation

Small, reviewable steps kept me in control of the design. Each phase was also a natural point to stop and ask "do I understand this?"

## Representative examples

### 1. Analysing the requirements and planning
> **Prompt:** "read this summarize and come up with a plan"

The AI summarised the brief and, more usefully, pointed out the **business rules hidden in the data structures**:
- A customer's currency and delivery country are independent: a UK customer can pay in EUR.
- A product may have no price in the customer's currency.
- `allowSellingWhenOutOfStock` implies backorders.
- Coupon categories limit what a coupon discounts.
- `completedOrdersCount` and `abandonedOrdersCount` must change with order outcomes.

It proposed a stack and a phased plan, and listed the tricky cases to design for: two customers buying the last item, a payment racing the 10-minute expiry, double clicks, and lost emails.

### 2. Handling missing information
The brief says seed data is provided, but none came with it. The AI noticed this and drafted a short email asking Fena for the data. When I decided to write our own, it designed seed data where **every record tests a rule**: mixed currency and country, expired and category coupons, GBP-only and EUR-only products, last-item stock, and prices that make VAT round awkwardly ([seed/README.md](../seed/README.md)).

### 3. Making decisions together
- **Database setup:** my machine had no Docker. The AI asked whether to install Postgres with Homebrew, have me install Docker, or use an embedded Postgres, and explained the trade-offs. I chose Homebrew. The repo still ships a `docker-compose.yml` for reviewers.
- **Changing course with a reason:** the first plan used the pg-boss queue library. While building the worker, the AI recommended a small job table in Postgres instead, written in the same transaction as the payment (the transactional outbox pattern). That guarantees an email job can't be lost or created for a rolled-back payment, and adds no infrastructure. It explained the change before making it, and documented it.

### 4. Asking instead of guessing
> **Prompt:** "cant you strip test and logic files"

My request was ambiguous. Rather than guess, the AI asked whether I meant separate commits, separate test folders, or smaller files. I chose test folders, so tests were moved out of `src/` into `test/` folders.

### 5. Checking that tests actually test something
Passing tests prove little on their own, so in several phases the AI deliberately broke the code to confirm the tests catch it:
- Removing the VAT rounding made 7 pricing tests fail.
- Removing the product row lock made the "five customers buy the last item" test fail.
- Removing the job lock made the "several workers never process a job twice" test fail, 3 runs out of 3.

Each phase was also checked live: `curl` against the running API, watching the worker retry real simulated failures, and clicking through the UI in a browser at desktop and phone sizes, in light and dark mode.

### 6. Problems found and fixed along the way

| Problem | How it was found |
|---|---|
| The order list showed 0 items for every order: a SQL subquery used unqualified column names that resolved to the wrong table | An integration test |
| Creating and expiring an order locked rows in different orders, a possible deadlock | Code review before testing |
| A code comment claimed the migration tool takes a lock; it doesn't | Review; the comment was corrected |
| After a failed order, checkout kept showing a stale total and an active button | Browser testing |
| Order and payment badges both said "Awaiting payment" | Browser testing |
| A coupon button's tooltip hid the coupon code from screen readers | Reading the page's accessibility tree |
| The e2e tests couldn't start a second Vite dev server, so they now run against the production build, which is closer to real use anyway | Running the e2e suite |
| Timing bug: the order page could show the email task as "Sent" while the email list stayed empty. Its last poll ran just before the email was stored, and polling stopped once the task completed | The e2e suite, run from a fresh copy of the repo |

## What I'd say about the approach

- AI was fastest at implementation and at seeing edge cases early. It was most valuable when asked to **prove** things: tests that fail when the code is wrong, live checks, and a browser walkthrough.
- The design decisions (reserving stock at order time, the outbox, line-level VAT rounding, refunds returning stock) are written down with reasons in [DECISIONS.md](DECISIONS.md). I reviewed each one, and I can explain and defend them.
