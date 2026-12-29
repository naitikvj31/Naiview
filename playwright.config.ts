import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests in a real Chrome against a fresh, seeded server on port 8788.
 * Uses the Chrome already installed on this machine (channel: 'chrome'), so nothing is downloaded.
 */
/** E2E_PORT gives a second run its own server and database, so desktop and phone can run side by side. */
const PORT = Number(process.env.E2E_PORT ?? 8788);
const DATA = `.data/e2e-${PORT}`;
/** The staff the specs sign in as; they read the printed onboarding links. */
const STAFF = [
  ['meera', 'Meera Iyer', 'moderator,senior_moderator'],
  ['kabir', 'Kabir Rao', 'moderator,senior_moderator'],
  ['asha', 'Asha Nair', 'moderator'],
  ['dev', 'Dev Menon', 'senior_moderator'],
  ['tara', 'Tara Shah', 'moderator'],
  ['vikram', 'Vikram Bose', 'senior_moderator'],
  ['neha', 'Neha Pillai', 'trust_lead'],
  ['ravi', 'Ravi Menon', 'moderator'],
  ['sana', 'Sana Khan', 'support'],
  ['nisha', 'Nisha Rao', 'support'],
  ['imran', 'Imran Qureshi', 'support'],
  ['kavita', 'Kavita Iyer', 'support'],
  ['lata', 'Lata Menon', 'trust_lead'],
  ['arjun', 'Arjun Das', 'admin'],
  ['farhan', 'Farhan Ali', 'trust_lead'],
  ['pooja', 'Pooja Sinha', 'moderator'],
  ['omar', 'Omar Sheikh', 'trust_lead'],
  ['ira', 'Ira Bose', 'trust_lead'],
  ['rhea', 'Rhea Joshi', 'trust_lead'],
  ['yusuf', 'Yusuf Khan', 'trust_lead'],
  ['zoya', 'Zoya Ahmed', 'moderator'],
  ['noor', 'Noor Hasan', 'moderator'],
  ['meenal', 'Meenal Kapoor', 'trust_lead'],
  ['devika', 'Devika Sethi', 'senior_moderator'],
  ['kiran', 'Kiran Joshi', 'admin'],
  ['tanvi', 'Tanvi Kulkarni', 'trust_lead'],
  ['parth', 'Parth Desai', 'trust_lead'],
  ['aditi', 'Aditi Rao', 'admin'],
  ['salma', 'Salma Qadri', 'support'],
  ['hina', 'Hina Mirza', 'support'],
  ['tahir', 'Tahir Hussain', 'support'],
  ['nandini', 'Nandini Bhatt', 'trust_lead'],
  ['bharat', 'Bharat Kulkarni', 'trust_lead'],
  ['ritu', 'Ritu Saxena', 'admin'],
  ['yash', 'Yash Verma', 'moderator'],
  ['qasim', 'Qasim Ali', 'moderator'],
  ['gauri', 'Gauri Nath', 'support'],
  ['leela', 'Leela Pillai', 'trust_lead'],
  ['vivek', 'Vivek Menon', 'admin'],
  ['mira', 'Mira Shah', 'admin'],
  ['kunal', 'Kunal Batra', 'admin'],
  ['gaurav', 'Gaurav Sethi', 'trust_lead'],
  ['samir', 'Samir Gupta', 'senior_moderator'],
  ['anika', 'Anika Bhat', 'trust_lead'],
  ['indu', 'Indu Rawat', 'trust_lead'],
  ['hari', 'Hari Prasad', 'admin'],
  ['rohit', 'Rohit Malhotra', 'trust_lead'],
  ['sunita', 'Sunita Reddy', 'trust_lead'],
  ['omkar', 'Omkar Desai', 'trust_lead'],
  ['tejas', 'Tejas Kale', 'trust_lead'],
  ['uma', 'Uma Rao', 'admin'],
  ['harshad', 'Harshad Mehta', 'trust_lead'],
  ['smita', 'Smita Rao', 'admin'],
  ['divya', 'Divya Nair', 'admin'],
  ['manav', 'Manav Shetty', 'trust_lead'],
  ['bina', 'Bina Solanki', 'trust_lead'],
  ['jatin', 'Jatin Arora', 'admin'],
  ['reliability', 'Charu Bedi', 'admin'],
  ['varsha', 'Varsha Naidu', 'trust_lead'],
  ['girish', 'Girish Patil', 'trust_lead'],
  ['pallavi', 'Pallavi Wagh', 'trust_lead'],
  ['community', 'Esha Trivedi', 'moderator'],
  ['logos', 'Farida Contractor', 'trust_lead'],
  ['pipeline', 'Karan Bajwa', 'sales'],
  ['proposals', 'Anita Chopra', 'sales_manager'],
  ['billing', 'Ketan Shroff', 'admin'],
] as const;
// The test payment company and an example seller, so plans can be bought in the browser. It moves no money, and production refuses it.
const PAY = `PAYMENTS=test SELLER_LEGAL_NAME="NaiView Example Private Limited" SELLER_ADDRESS="1 Example Road, India" SELLER_GSTIN=27ABCDE1234F1Z0 SELLER_SAC=998314`;
// One process for every invite: starting tsx once per person took most of the server's start-up time.
const invites = `PGLITE_DIR=${DATA}/pg PORT=${PORT} npx tsx scripts/staff-invite.ts ${STAFF.map(([user, name, roles]) => `--email ${user}@naiview.com --name "${name}" --roles ${roles}`).join(' ')} >> ${DATA}/staff.log`;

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
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome', viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `rm -rf ${DATA} && mkdir -p ${DATA} && PGLITE_DIR=${DATA}/pg npx tsx scripts/seed.ts && ${invites} && PGLITE_DIR=${DATA}/pg npx tsx e2e/stopped-events.ts && PGLITE_DIR=${DATA}/pg PORT=${PORT} MAIL_LOG=${DATA}/mail.log LOG_LEVEL=warn ${PAY} npx tsx src/server.ts`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
