import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CATEGORIES, COUNTRIES, CURRENCIES } from '@fena/shared';
import type { Database } from './client';
import { customers, discountCoupons, products } from './schema';

const seedDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../seed');

// Validates the JSON against the data structures in the brief (sections 6.1 and 6.2).
const couponSchema = z.object({
  code: z.string().min(1),
  expired: z.boolean(),
  discountPercentage: z.number().gt(0).lte(100),
  category: z.enum(CATEGORIES).nullable(),
});

const customerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  email: z.email(),
  deliveryCountry: z.enum(COUNTRIES),
  orderCurrency: z.enum(CURRENCIES),
  completedOrdersCount: z.number().int().nonnegative(),
  abandonedOrdersCount: z.number().int().nonnegative(),
  discountCoupons: z.array(couponSchema),
});

const minor = z.number().int().positive();
const productSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  shortDescription: z.string(),
  inStock: z.number().int(),
  allowSellingWhenOutOfStock: z.boolean(),
  category: z.enum(CATEGORIES).nullable(),
  priceList: z.object({ gbpMinor: minor.optional(), eurMinor: minor.optional() }),
});

async function loadJson<T>(file: string, schema: z.ZodType<T>): Promise<T> {
  const raw = JSON.parse(await readFile(path.join(seedDir, file), 'utf8'));
  return schema.parse(raw);
}

/**
 * Loads /seed/customers.json and /seed/products.json.
 * Idempotent: re-running updates existing rows by id instead of duplicating them.
 */
export async function seed(db: Database): Promise<{ customers: number; coupons: number; products: number }> {
  const customerData = await loadJson('customers.json', z.array(customerSchema));
  const productData = await loadJson('products.json', z.array(productSchema));

  let couponCount = 0;

  await db.transaction(async (tx) => {
    for (const c of customerData) {
      const row = {
        id: c.id,
        name: c.name,
        email: c.email.toLowerCase(),
        deliveryCountry: c.deliveryCountry,
        orderCurrency: c.orderCurrency,
        completedOrdersCount: c.completedOrdersCount,
        abandonedOrdersCount: c.abandonedOrdersCount,
      };
      await tx.insert(customers).values(row).onConflictDoUpdate({ target: customers.id, set: row });

      for (const coupon of c.discountCoupons) {
        const couponRow = {
          customerId: c.id,
          code: coupon.code,
          expired: coupon.expired,
          discountPercentage: coupon.discountPercentage.toString(),
          category: coupon.category,
        };
        await tx
          .insert(discountCoupons)
          .values(couponRow)
          .onConflictDoUpdate({ target: [discountCoupons.customerId, discountCoupons.code], set: couponRow });
        couponCount++;
      }
    }

    for (const p of productData) {
      const row = {
        id: p.id,
        name: p.name,
        shortDescription: p.shortDescription,
        inStock: p.inStock,
        allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
        category: p.category,
        priceGbpMinor: p.priceList.gbpMinor ?? null,
        priceEurMinor: p.priceList.eurMinor ?? null,
      };
      await tx.insert(products).values(row).onConflictDoUpdate({ target: products.id, set: row });
    }
  });

  return { customers: customerData.length, coupons: couponCount, products: productData.length };
}

/** Removes every row, keeping the schema. Used by tests and `db:reset`. */
export async function truncateAll(db: Database): Promise<void> {
  await db.execute(
    sql`TRUNCATE emails, jobs, payment_attempts, order_items, orders, discount_coupons, products, customers RESTART IDENTITY CASCADE`,
  );
}
