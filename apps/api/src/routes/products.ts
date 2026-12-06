import { asc } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { products } from '@fena/db';
import type { ProductDto } from '@fena/shared';
import type { AppDeps } from '../app';

/** Read-only product catalogue, returned in the shape the brief describes (section 6.2). */
export const productRoutes: FastifyPluginAsync<AppDeps> = async (app, { db }) => {
  app.get('/products', async (): Promise<ProductDto[]> => {
    const rows = await db.select().from(products).orderBy(asc(products.id));
    return rows.map((p) => ({
      id: p.id,
      name: p.name,
      shortDescription: p.shortDescription,
      inStock: p.inStock,
      allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
      category: p.category,
      priceList: {
        ...(p.priceGbpMinor !== null && { gbpMinor: p.priceGbpMinor }),
        ...(p.priceEurMinor !== null && { eurMinor: p.priceEurMinor }),
      },
    }));
  });
};
