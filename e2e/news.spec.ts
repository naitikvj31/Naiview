/** NaiView news (M01, M03): the newsletter and a transparency report, each written by one person and approved by another. */
import { expect, type Page, test } from '@playwright/test';
import { checkPage, joinDesk, pick, watch } from './helpers';

const IST = 5.5 * 3_600_000;
const india = () => new Date(Date.now() + IST);

/** This month in India, as the desk offers it. */
function thisMonth(): { id: string; label: string } {
  const t = india();
  const id = t.toISOString().slice(0, 7);
  return { id, label: new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(t) };
}

/** The half-year that ended last. */
function lastHalf(): { id: string; label: string } {
  const t = india();
  const first = t.getUTCMonth() < 6;
  const year = first ? t.getUTCFullYear() - 1 : t.getUTCFullYear();
  return first ? { id: `${year}-h2`, label: `July to December ${year}` } : { id: `${year}-h1`, label: `January to June ${year}` };
}

async function open(page: Page, phone: boolean, link: string) {
  if (phone) await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: new RegExp(`^${link}`) }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(link);
}

test('a trust lead writes the newsletter and previews it, and an admin approves it', async ({ browser, page }, info) => {
  const phone = info.project.name === 'phone';
  const month = thisMonth();
  const w = watch(page);
  await joinDesk(page, 'Harshad Mehta', 'harshad@naiview.com', '/');
  await open(page, phone, 'Newsletter');
  await expect(page.getByText('No issues yet.')).toBeVisible();
  await checkPage(page);

  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(page.getByText('Write the lead line.').first()).toBeVisible();
  await checkPage(page);
  await pick(page, 'month', month.id);
  await page.getByLabel('Lead line', { exact: true }).fill('Three things changed on NaiView this month.');
  await page.getByLabel('Items', { exact: true }).fill('Compare up to 4 tools side by side.\nRead how we check every review before it goes live.');
  await page.getByLabel('Read more opens', { exact: true }).fill('/trust/how-we-check');
  await page.getByRole('button', { name: 'Preview the email' }).click();
  await expect(page.getByRole('heading', { name: `Subject: NaiView in ${month.label}` })).toBeVisible();
  await expect(page.locator('#preview pre')).toContainText('Compare up to 4 tools side by side.');
  await checkPage(page);

  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(page.getByRole('status')).toContainText('nothing goes out until they do');
  await expect(page.getByText('Waiting for a second person')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Approve NL-/ })).toHaveCount(0);
  await page.getByText(/^See the email for NL-/).click();
  await expect(page.locator('details pre')).toContainText('Read how we check every review before it goes live.');
  await checkPage(page);
  w.expectClean();

  const admin = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: phone })).newPage();
  const a = watch(admin);
  await joinDesk(admin, 'Smita Rao', 'smita@naiview.com', '/approvals');
  await expect(admin.getByText(`NaiView in ${month.label}`)).toBeVisible();
  await admin.getByRole('link', { name: /^Open NL-/ }).first().click();
  await expect(admin.getByRole('heading', { level: 1 })).toHaveText('Newsletter');
  await admin.getByRole('button', { name: /^Approve NL-/ }).first().click();
  await expect(admin.getByRole('status')).toContainText('Approved. The emails start within the hour.');
  await expect(admin.getByText(/^Sending, 0 so far$/)).toBeVisible();
  await checkPage(admin);
  a.expectClean();
});

test('an admin starts a transparency report, a trust lead approves it, and the page goes up', async ({ browser, page }, info) => {
  const phone = info.project.name === 'phone';
  const half = lastHalf();
  const w = watch(page);

  // Nothing is public before the approval.
  expect((await page.goto(`/trust/transparency/${half.id}`))!.status()).toBe(404);

  const admin = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: phone })).newPage();
  const a = watch(admin);
  await joinDesk(admin, 'Divya Nair', 'divya@naiview.com', '/');
  await open(admin, phone, 'Transparency reports');
  await checkPage(admin);
  await admin.getByRole('button', { name: 'Start the report' }).click();
  await expect(admin.getByText('Choose a half-year that has ended.').first()).toBeVisible();
  await pick(admin, 'period', half.id);
  await admin.getByRole('button', { name: 'Start the report' }).click();
  await expect(admin.getByRole('status')).toContainText('Until then its page stays down.');
  await expect(admin.getByText(`The transparency report for ${half.label}`)).toBeVisible();
  await expect(admin.getByText('Counted just now.')).toBeVisible();
  await checkPage(admin);
  a.expectClean();

  const lead = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: phone })).newPage();
  const l = watch(lead);
  await joinDesk(lead, 'Manav Shetty', 'manav@naiview.com', '/approvals');
  await expect(lead.getByText(`The transparency report for ${half.label}`)).toBeVisible();
  await lead.getByRole('link', { name: /^Open TR-/ }).first().click();
  await lead.getByRole('button', { name: /^Approve TR-/ }).first().click();
  await expect(lead.getByRole('status')).toContainText('The report is on the site now');
  await expect(lead.getByRole('link', { name: `See the report for ${half.label}` })).toBeVisible();
  await checkPage(lead);
  l.expectClean();

  await page.goto('/trust/transparency');
  await checkPage(page);
  await page.getByRole('link', { name: half.label }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Transparency report: ${half.label}`);
  await expect(page.getByText('Counts only: no review, business or person is named.')).toBeVisible();
  await checkPage(page);
  w.expectClean();
});
