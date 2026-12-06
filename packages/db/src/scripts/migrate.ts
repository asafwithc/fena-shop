import { createDb, requireDatabaseUrl } from '../client';
import { runMigrations } from '../migrate';

const { db, close } = createDb(requireDatabaseUrl(), { max: 1 });
try {
  await runMigrations(db);
  console.log('Migrations applied.');
} finally {
  await close();
}
