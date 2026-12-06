import { createDb, requireDatabaseUrl } from '../client';
import { seed } from '../seed';

const { db, close } = createDb(requireDatabaseUrl(), { max: 1 });
try {
  const counts = await seed(db);
  console.log(`Seeded ${counts.customers} customers, ${counts.coupons} coupons, ${counts.products} products.`);
} finally {
  await close();
}
