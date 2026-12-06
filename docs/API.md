# API

Base URL locally: `http://localhost:3000`. The web app reaches it through Vite's proxy at `/api`.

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

### Example

```bash
curl -X POST localhost:3000/api/orders -H 'content-type: application/json' \
  -d '{"email":"liam.murphy@example.com","items":[{"productId":"prd_002","quantity":2},{"productId":"prd_005","quantity":1}],"couponCode":"TECH15"}'
```

A pricing failure returns every problem at once, so a client can show each next to the item it concerns:

```json
{
  "error": {
    "code": "PRICING_FAILED",
    "message": "The order could not be priced.",
    "details": [
      { "code": "INSUFFICIENT_STOCK", "message": "Only 2 of \"27\" 4K Monitor\" left in stock.", "productId": "prd_006", "available": 2 },
      { "code": "COUPON_EXPIRED", "message": "Coupon \"SPRING15\" has expired." }
    ]
  }
}
```

Health checks: `GET /health/live` (process is up) and `GET /health/ready` (database reachable; 503 otherwise).

The request and response types are defined once in [`packages/shared/src/api.ts`](../packages/shared/src/api.ts) and used by both the API and the web app.
