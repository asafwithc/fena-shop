# Architecture

## Proposed production architecture

```mermaid
flowchart TB
    browser(["Customer browser"])
    cdn["CDN<br/>static React build"]
    lb["Load balancer<br/>TLS, health checks"]
    api["API instances × N<br/>stateless, scale on traffic"]
    worker["Worker instances × N<br/>scale on queue depth"]
    pg[("PostgreSQL primary<br/>orders, stock, coupons, jobs (outbox)")]
    replica[("Read replica<br/>order lists")]
    email["Email provider<br/>e.g. SES, Postmark"]
    pay["Payment provider<br/>e.g. Stripe"]
    obs["Logs, metrics, alerts, tracing"]

    browser -->|"static files"| cdn
    browser -->|"/api"| lb
    lb --> api
    api -->|"transactions"| pg
    api -.->|"read-only queries"| replica
    pg -.->|"replication"| replica
    worker -->|"claim jobs (SKIP LOCKED)<br/>expire overdue orders"| pg
    worker -->|"confirmation emails"| email
    worker -->|"refunds"| pay
    pay -.->|"payment webhooks"| lb
    api -.-> obs
    worker -.-> obs
```

| Component | Responsibility | Scales by |
|---|---|---|
| **Web app** | Shop, cart, checkout, order pages. Static files, so a CDN serves them. | CDN |
| **API** | Validates requests, applies business rules, writes in transactions, replies fast. Holds no state between requests. | Adding instances behind the load balancer |
| **Worker** | Everything that must happen without a request: expiring unpaid orders, confirmation emails, refunds. | Adding instances; they share work safely via `SKIP LOCKED` |
| **PostgreSQL** | Source of truth for orders, stock and coupons, and the job queue (outbox). Locks and constraints protect the business rules. | Vertical scaling, a read replica for listing, archiving old orders |
| **Email / payment providers** | External services the worker calls. Retries and idempotency keys protect against their failures. | Theirs |
| **Observability** | Structured logs from every process; metrics and alerts on payment success rate, queue depth and dead jobs. | Managed service |

### What is implemented, simulated or still needed

| Component | Locally | Production |
|---|---|---|
| Web app, API, worker | ✅ Implemented, run as separate processes (`npm run dev`) | Same code, containerised, several instances each |
| PostgreSQL with migrations | ✅ Implemented | Managed Postgres with backups and point-in-time recovery |
| Job queue (outbox) with retries, leases, dead jobs | ✅ Implemented in Postgres | Same; add a relay to a broker (SQS/RabbitMQ) only if volume demands it |
| Expiry of unpaid orders | ✅ Implemented (worker sweep every 5 s, plus a deadline check on payment) | Same |
| Health checks, graceful shutdown | ✅ Implemented | Used by the load balancer and orchestrator |
| Structured logs | ✅ Implemented (pino) | Shipped to a log service |
| Payment processing | 🟡 Simulated: the customer picks success or failure | Real provider (hosted card fields) and **webhooks** to confirm payments |
| Refund provider | 🟡 Simulated: delay and a configurable failure rate | Real provider refund API with idempotency keys |
| Email delivery | 🟡 Simulated: stored in an `emails` table, configurable failure rate | Email provider; bounce handling |
| Authentication | ❌ Out of scope (the brief says so) | Required before launch: customers see only their own orders |
| CDN, load balancer, autoscaling | ❌ Not needed locally | Needed |
| Metrics, alerting, tracing, read replica | ❌ Not implemented | Needed; see [PRODUCTION.md](PRODUCTION.md) |

## Data flows

### Paying for an order

The payment and the email job are saved in **one transaction**, and the API replies without waiting for the email.

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant A as API
    participant DB as PostgreSQL
    participant W as Worker
    participant M as Email provider

    B->>A: POST /orders/:id/payments (Idempotency-Key)
    A->>DB: BEGIN, lock order, check deadline,<br/>record attempt, mark paid,<br/>insert "send email" job, COMMIT
    A-->>B: 200, order is paid
    loop every second
        W->>DB: claim ready jobs (FOR UPDATE SKIP LOCKED, 60 s lease)
    end
    W->>M: send confirmation email
    alt delivered
        W->>DB: mark job completed
    else temporary failure
        W->>DB: back to pending, retry after 5 s, 10 s, 20 s…
    end
    B->>A: GET /orders/:id (polls every 2 s while something is pending)
    A-->>B: email status: sent, or retrying with the last error
```

If the worker crashes after claiming the job, its lease expires and another worker picks it up. Handlers are safe to repeat: the email is stored once per job, and a refund is skipped if it already happened.

### Creating an order

1. The API locks the customer's coupons and the products being bought (always in that order, to avoid deadlocks).
2. It prices the basket with the shared pricing engine, using the freshly locked stock.
3. It inserts the order and its lines (prices are copied, so later changes don't affect it), reserves stock and the coupon, and sets a deadline 10 minutes ahead using the database clock.
4. Commit. If another customer bought the last item a moment earlier, step 2 sees it and the API returns a clear 422.

### Expiring an unpaid order

```mermaid
sequenceDiagram
    participant W as Worker (every 5 s)
    participant DB as PostgreSQL
    W->>DB: SELECT overdue unpaid orders FOR UPDATE SKIP LOCKED
    W->>DB: UPDATE ... SET expired WHERE still pending AND past deadline
    W->>DB: release coupon, return stock, abandoned count +1
    Note over W,DB: One transaction. A payment arriving at the same moment<br/>waits for the lock, then sees "expired" and is refused.
```

### Refunding

`POST /orders/:id/refund` changes `paid → refund_pending` and queues a refund job in the same transaction (202 Accepted). The worker calls the provider, retrying failures, then marks the order `refunded` and returns the stock.

## Local setup versus production

Locally all three processes run on one machine against one Postgres, and the external services are simulated in the worker (`apps/worker/src/simulated`). Swapping in real providers means implementing the same small `Mailer` and `PaymentProvider` interfaces; nothing else changes.
