import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

if (existsSync('../../.env')) process.loadEnvFile('../../.env');

export default defineConfig({
  test: {
    globalSetup: './test/global-setup.ts',
    // Test files share one database, so run them one after another.
    fileParallelism: false,
    testTimeout: 15_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5432/fena_test',
    },
  },
});
