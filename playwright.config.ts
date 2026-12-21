import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests in a real Chrome against a fresh, seeded server on port 8788.
 * Uses the Chrome already installed on this machine (channel: 'chrome'), so nothing is downloaded.
 */
const PORT = 8788;
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome', viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `rm -rf .data/e2e .data/e2e-mail.log && mkdir -p .data && PGLITE_DIR=.data/e2e npx tsx scripts/seed.ts && PGLITE_DIR=.data/e2e PORT=${PORT} MAIL_LOG=.data/e2e-mail.log LOG_LEVEL=warn npx tsx src/server.ts`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
