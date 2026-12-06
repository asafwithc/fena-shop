import { execSync } from 'node:child_process';

/** Fresh, seeded test database before the run. */
export default function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5432/fena_test';
  if (!url.includes('test')) throw new Error(`Refusing to reset a non-test database: ${url}`);
  execSync('npm run db:reset', { cwd: '../..', stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
}
