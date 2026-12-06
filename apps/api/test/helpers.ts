import { afterAll, beforeEach } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createDb, customers, discountCoupons, orders, products, seed, truncateAll } from '@fena/db';
import type { OrderDto } from '@fena/orders';
import { buildApp } from '../src/app';

/**
 * Shared test context: a real Postgres test database, reset and reseeded before
 * every test, and the Fastify app exercised through `inject` (no open port).
 */
export function setupTestApp() {
  const handle = createDb(process.env.DATABASE_URL!, { max: 10 });
  const app = buildApp({ db: handle.db });

  beforeEach(async () => {
    await truncateAll(handle.db);
    await seed(handle.db);
  });

  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  const { db } = handle;

  return {
    app,
    db,

    post: (url: string, body: unknown, headers: Record<string, string> = {}) =>
      app.inject({ method: 'POST', url, payload: body as object, headers }),
    get: (url: string) => app.inject({ method: 'GET', url }),

    async createOrder(body: { email: string; items: { productId: string; quantity: number }[]; couponCode?: string }) {
      const res = await app.inject({ method: 'POST', url: '/api/orders', payload: body });
      if (res.statusCode !== 201) throw new Error(`createOrder failed: ${res.statusCode} ${res.body}`);
      return res.json<OrderDto>();
    },

    async stockOf(productId: string) {
      const [row] = await db.select({ inStock: products.inStock }).from(products).where(eq(products.id, productId));
      return row!.inStock;
    },

    async customer(id: string) {
      const [row] = await db.select().from(customers).where(eq(customers.id, id));
      return row!;
    },

    async coupon(customerId: string, code: string) {
      const [row] = await db
        .select()
        .from(discountCoupons)
        .where(sql`${discountCoupons.customerId} = ${customerId} AND ${discountCoupons.code} = ${code}`);
      return row!;
    },

    /** Moves an order's deadline into the past, as if 10 minutes had gone by. */
    async makeOverdue(orderId: string) {
      await db.update(orders).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(orders.id, orderId));
    },
  };
}
