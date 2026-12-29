/** NaiView's sales desk (N01 to N03): a lead, a contact who agreed to emails, 15% off a manager approves, and the business accepting from its private link. */
import { expect, type Page, test } from '@playwright/test';
import { addDevice, checkPage, DESK, mailCount, mailOf, onboardingLink, watch } from './helpers';

/** Like joinDesk, but sales people land on their pipeline, not on the Trust desk's home. */
async function joinSales(page: Page, name: string, email: string) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const first = await addDevice(cdp);
  await page.goto(onboardingLink(name));
  await page.getByLabel('Company email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByText('Passkey 1, added')).toBeVisible();
  await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: first });
  await addDevice(cdp);
  await page.getByRole('button', { name: 'Add your second passkey' }).click();
  await expect(page.getByText('Your two passkeys are saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Use passkey' }).click();
  await expect(page).toHaveURL(`${DESK}/sales`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pipeline');
}

const NEVER = 'What this plan never buys: ratings, review removals, badges or faster moderation.';

test('a seller offers 15% off, a manager approves, and the business accepts from its private link', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === 'phone';
  const fresh = () => browser.newContext(phone ? { viewport: page.viewportSize()!, isMobile: true, hasTouch: true } : {});
  const site = `brightdesk-${info.project.name}.example`;
  const email = `nikhil@${site}`;

  const ws = watch(page);
  await joinSales(page, 'Karan Bajwa', 'pipeline@naiview.com');
  await expect(page).toHaveTitle('Pipeline | NaiView Sales desk');
  await expect(page.locator('a[href="/reviews"], a[href="/people"], a[href="/support"]')).toHaveCount(0);
  await checkPage(page);

  await page.getByRole('link', { name: 'New lead' }).click();
  await page.getByLabel('Company', { exact: true }).fill('Brightdesk Labs');
  await page.getByLabel('Website', { exact: true }).fill(site);
  await page.getByLabel('Value a month, in US dollars').fill('600');
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.getByRole('status')).toContainText('Lead added.');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Brightdesk Labs');
  const lead = page.url().split('?')[0]!;

  // A contact needs a source and a reason, and is shown only in part.
  await page.getByLabel('Name', { exact: true }).fill('Nikhil Joshi');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Agreed to emails?').selectOption('wrote');
  await page.getByRole('button', { name: 'Add contact' }).click();
  await expect(page.locator('#error-summary')).toContainText('Choose where the contact came from.');
  await checkPage(page);
  await page.getByLabel('Where it came from').selectOption('wrote');
  await page.getByLabel('Why we need to hold it').selectOption('asked');
  await page.getByRole('button', { name: 'Add contact' }).click();
  await expect(page.getByRole('status')).toContainText('Contact added.');
  await expect(page.getByText(email)).toHaveCount(0);

  await page.getByLabel('Plan', { exact: true }).selectOption('growth');
  await page.getByLabel('Billing', { exact: true }).selectOption('yearly');
  await page.getByLabel('Products covered').fill('5');
  await page.getByLabel('Discount, %').fill('15');
  await expect(page.getByRole('table', { name: 'Discount approvals' })).toContainText('A sales manager and an admin');
  await page.getByRole('button', { name: 'Make the proposal' }).click();
  await expect(page.getByRole('status')).toContainText('Proposal made. Nothing is sent yet.');
  await expect(page.getByText('You asked for this, so someone else approves it.')).toBeVisible();
  await checkPage(page);
  const proposal = page.url().split('?')[0]!;
  const ref = /PP-[0-9A-Z]{6}/.exec(proposal)![0];

  const boss = await (await fresh()).newPage();
  const wb = watch(boss);
  await joinSales(boss, 'Anita Chopra', 'proposals@naiview.com');
  await boss.goto(`${DESK}/sales/proposals`);
  await boss.getByRole('link', { name: ref }).click();
  await boss.getByRole('button', { name: 'Approve 15% off' }).click();
  await expect(boss.getByRole('status')).toContainText('Approved.');
  await checkPage(boss);

  await page.goto(proposal);
  let before = mailCount();
  await page.getByRole('button', { name: 'Send the proposal' }).click();
  await expect(page.getByRole('status')).toContainText('Sent. The link works for 14 days.');
  const mail = await mailOf(email, 'H17', before);
  expect(mail.text).toContain(NEVER);
  const link = /http\S+\/proposals\/PP-[0-9A-Z]{6}\.[0-9a-f]{32}/.exec(mail.text)![0];

  // The business needs no account: the link alone opens it.
  const biz = await (await fresh()).newPage();
  const wz = watch(biz);
  await biz.goto(link);
  await expect(biz.getByRole('heading', { level: 1 })).toHaveText('Growth plan for Brightdesk Labs');
  await expect(biz.getByText(NEVER)).toBeVisible();
  await expect(biz.getByText('You pay nothing here. NaiView will be in touch to set up payment.')).toBeVisible();
  await checkPage(biz);
  await biz.getByRole('button', { name: 'Accept the proposal' }).click();
  await expect(biz.locator('#error-summary')).toContainText('Tick the box to say you can accept this.');
  await biz.getByLabel('I can accept this for Brightdesk Labs').check();
  before = mailCount();
  await biz.getByRole('button', { name: 'Accept the proposal' }).click();
  await expect(biz.getByRole('heading', { level: 1 })).toHaveText('Proposal accepted');
  await checkPage(biz);
  await mailOf('pipeline@naiview.com', 'K15', before);

  await page.goto(lead);
  await expect(page.getByText('Get in touch to set up payment').first()).toBeVisible();
  await page.getByLabel('Move to').selectOption('won');
  await page.getByRole('button', { name: 'Change stage' }).click();
  await expect(page.getByRole('status')).toContainText('Stage changed.');
  await checkPage(page);
  await page.goto(`${DESK}/sales`);
  await expect(page.getByText('New MRR this month')).toBeVisible();
  await checkPage(page);
  for (const w of [ws, wb, wz]) w.expectClean();
});
