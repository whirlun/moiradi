import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    trace: 'on-first-retry',
  },
  webServer: {
    command: './apps/server/node_modules/.bin/tsx apps/server/src/e2e-server.ts',
    url: 'http://127.0.0.1:4173/healthz',
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
