import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests in a real Chrome against a fresh, seeded server on port 8788.
 * Uses the Chrome already installed on this machine (channel: 'chrome'), so nothing is downloaded.
 */
/** E2E_PORT gives a second run its own server and database, so desktop and phone can run side by side. */
const PORT = Number(process.env.E2E_PORT ?? 8788);
const DATA = `.data/e2e-${PORT}`;
/** One new staff member per project; the staff spec reads the printed onboarding links. */
const invite = (user: string, name: string) =>
  `PGLITE_DIR=${DATA}/pg PORT=${PORT} npx tsx scripts/staff-invite.ts --email ${user}@naiview.com --name "${name}" --roles moderator,senior_moderator`;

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
    command: `rm -rf ${DATA} && mkdir -p ${DATA} && PGLITE_DIR=${DATA}/pg npx tsx scripts/seed.ts && ${invite('meera', 'Meera Iyer')} > ${DATA}/staff.log && ${invite('kabir', 'Kabir Rao')} >> ${DATA}/staff.log && PGLITE_DIR=${DATA}/pg PORT=${PORT} MAIL_LOG=${DATA}/mail.log LOG_LEVEL=warn npx tsx src/server.ts`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
