# Production readiness

What it would take to run this for real. The core is designed for production already: stateless API instances, workers that share work safely, transactional state changes, retries with dead-lettering, health checks and graceful shutdown. The list below is what's missing, roughly in priority order.

## Must have before launch

**Security and access**
- **Authentication and authorisation.** Customers sign in and only see their own orders. Today anyone with an order link can view it, and customers and coupons can be looked up by email.
- **Rate limiting** on order creation, payment and customer lookup (per IP and per customer), against brute force and abuse.
- **Security headers and CORS** (e.g. `@fastify/helmet`) once the API and web app are served from different origins.
- **Secrets** (database password, provider keys) from a secrets manager, not `.env` files.

**Real payments**
- Integrate a provider such as Stripe with hosted card fields, so card data never touches our servers (keeps PCI scope small).
- Confirm payments through **signed webhooks**, not the browser, since the customer can close the tab after paying. The existing idempotent, state-guarded `payOrder` transition is what a webhook handler would call.
- A limit on failed attempts per order, and the provider's fraud checks.
- Decide what happens if a payment succeeds at the provider *after* the order expired (refund automatically, or honour it if stock allows).

**Real email**
- An email provider (SES, Postmark…) behind the existing `Mailer` interface, with its idempotency key set to the job id.
- Bounce and complaint handling.

**Infrastructure**
- **Containers** for API, worker and web (Dockerfiles), deployed with infrastructure as code.
- **Managed PostgreSQL** with automated backups, point-in-time recovery and a tested restore.
- **Connection pooling** (PgBouncer or the provider's pooler) as instance counts grow.
- **Migrations as a separate deploy step**, written to be backwards compatible so old and new instances can run side by side during rolling deploys.
- **Separate scaling:** API on CPU/request rate, workers on queue depth and job age.
- The web app built once and served from a CDN.

**Observability**
- Logs (already structured JSON) shipped to a central service, with request ids carried from API to worker jobs.
- **Metrics and alerts:** order and payment success rates, API latency and error rate, job queue depth and age of the oldest pending job, **any `dead` job**, expiry sweep lag, database connections.
- Error tracking (e.g. Sentry) for API, worker and browser; OpenTelemetry tracing.

**Operations**
- An admin endpoint or tool to inspect and **retry dead jobs** (today: set `status = 'pending'` in SQL).
- Runbooks for the alerts above.

## Should have soon after

- **Read replica** for order lists, and archiving or partitioning old orders.
- **Data protection (GDPR):** orders and the `emails` table hold personal data. Define retention, deletion on request, and keep personal data out of logs.
- **Tax:** have finance confirm VAT rounding for Ireland, and plan for reduced rates or zero-rated products (the brief assumed the standard rate for everything).
- **Business rules to confirm:** whether a refunded order's coupon is reissued, whether stock returns on refund (depends on dispatch and returns), multiple coupons per order, partial refunds.
- **Push instead of polling** (server-sent events) for order status, if polling load becomes noticeable.
- **Front end:** an error boundary, analytics, and cross-tab cart sync.
- **Load testing** of order creation on popular products (row-lock contention) and of the job queue.

## Scaling path

1. More API and worker instances (works today: no in-memory state, `SKIP LOCKED` for jobs).
2. Read replica and connection pooling.
3. If job volume outgrows Postgres polling: keep the outbox table (it's what makes enqueueing transactional), and add a relay that publishes rows to SQS/RabbitMQ/Kafka for workers to consume.
4. Very hot products: reserve stock in smaller transactions, or hold short-lived reservations, to reduce lock contention.
