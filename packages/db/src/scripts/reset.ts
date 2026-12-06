import { createDb, requireDatabaseUrl } from '../client';
import { runMigrations } from '../migrate';
import { seed, truncateAll } from '../seed';

// Local development only: wipes all data, applies migrations and reseeds.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to reset a production database.');
  process.exit(1);
}

const { db, close } = createDb(requireDatabaseUrl(), { max: 1 });
try {
  await runMigrations(db);
  await truncateAll(db);
  const counts = await seed(db);
  console.log(
    `Database reset. Seeded ${counts.customers} customers, ${counts.coupons} coupons, ${counts.products} products.`,
  );
} finally {
  await close();
}
