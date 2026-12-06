# Seed data

Fena did not provide initial customer and product data, so this data was written by us, following the structures in sections 6.1 and 6.2 of the brief. Each record is there to exercise a specific business rule.

## Customers

| Customer | Country / currency | What it covers |
|---|---|---|
| Alice Smith (`cus_001`) | GB / GBP | Happy path. Has a valid all-category coupon, a furniture-only coupon and an expired coupon. |
| Liam Murphy (`cus_002`) | IE / EUR | Irish VAT (23%). Electronics-only coupon and an expired coupon. |
| Sophie Taylor (`cus_003`) | GB / **EUR** | Delivery country and currency differ: UK VAT on EUR prices. GBP-only products can't be ordered. |
| Ciara Byrne (`cus_004`) | IE / **GBP** | The reverse: Irish VAT on GBP prices. EUR-only products can't be ordered. No coupons. |
| James Wilson (`cus_005`) | GB / GBP | No coupons, high abandoned-order count. |
| Aoife Kelly (`cus_006`) | IE / EUR | Several valid coupons (only one may be applied per order), a large 50% discount, and an expired category coupon. |
| Noah Brown (`cus_007`) | GB / GBP | Fractional discount (12.5%), to test rounding. |

`WELCOME10` exists for both Alice and Sophie. Coupons belong to a customer, so the same code must be checked against the ordering customer's own coupons.

## Products

| Product | What it covers |
|---|---|
| `prd_001`, `prd_002`, `prd_005`, `prd_009` | Normal in-stock items in each category (furniture, electronics, none). |
| `prd_003` Walnut Bookshelf | Out of stock, **can** be sold (backorder). |
| `prd_004` Bedside Table | Out of stock, **cannot** be sold. |
| `prd_006` 4K Monitor (2 left), `prd_010` Desk Lamp (1 left) | Low stock: quantity limits and two customers ordering the last item at once. |
| `prd_007` Mechanical Keyboard | Priced in GBP only. |
| `prd_008` Smart Speaker | Priced in EUR only. |
| `prd_011` Laptop Stand | Out of stock, can be sold, no category. |
| `prd_012` Throw Cushion | Prices chosen so VAT is not a whole number of minor units (1666 × 20% = 333.2; 1999 × 23% = 459.77). |
| `prd_013` Discontinued Side Table | No price in any currency, so it can never be ordered. |

All emails use the reserved `example.com` domain.
