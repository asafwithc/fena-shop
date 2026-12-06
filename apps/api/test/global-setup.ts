import { createDb, runMigrations } from '@fena/db';

/** Runs once before all test files: bring the test database schema up to date. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5432/fena_test';
  if (!url.includes('test')) {
    throw new Error(`Refusing to run tests against a database that doesn't look like a test database: ${url}`);
  }
  const { db, close } = createDb(url, { max: 1 });
  try {
    await runMigrations(db);
  } finally {
    await close();
  }
}
