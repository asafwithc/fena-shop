import { defineConfig } from 'drizzle-kit';

// Only used to generate SQL migrations from src/schema.ts; no database connection needed.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './migrations',
  casing: 'snake_case',
});
