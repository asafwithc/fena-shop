import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

if (existsSync('../../.env')) process.loadEnvFile('../../.env');

// End-to-end tests run their own API, worker and web server on separate ports
// against the test database, so they never touch development data or a running `npm run dev`.
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5432/fena_test';
const API_PORT = 3100;
const WEB_PORT = 5174;

const serverEnv = {
  DATABASE_URL,
  NODE_ENV: 'test',
  LOG_LEVEL: 'warn',
};

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    // Locally, use the installed Chrome (no browser download). CI installs Playwright's Chromium.
    ...(process.env.CI ? {} : { channel: 'chrome' }),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'npm run start -w @fena/api',
      cwd: '../..',
      url: `http://localhost:${API_PORT}/health/ready`,
      env: { ...serverEnv, API_PORT: String(API_PORT) },
      reuseExistingServer: false,
    },
    {
      command: 'npm run start -w @fena/worker',
      cwd: '../..',
      // The worker has no HTTP port: wait for its startup log line instead.
      wait: { stdout: /worker started/ },
      env: {
        ...serverEnv,
        LOG_LEVEL: 'info',
        WORKER_POLL_INTERVAL_MS: '200',
        EXPIRY_SWEEP_INTERVAL_MS: '500',
        EMAIL_FAILURE_RATE: '0',
        REFUND_FAILURE_RATE: '0',
        REFUND_DELAY_MS: '0',
      },
      reuseExistingServer: false,
    },
    {
      // The production build, served by `vite preview` (which reuses the dev proxy settings).
      command: `npx vite build && npx vite preview --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      env: { WEB_PORT: String(WEB_PORT), API_PROXY_TARGET: `http://localhost:${API_PORT}` },
      reuseExistingServer: false,
    },
  ],
});
