/** VendorOnboarding: a business lists a product NaiView doesn't have, the desk checks it, and the business manages it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, signIn, watch } from './helpers';

test('list a new product, the desk publishes it, the business manages it', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `anil.${info.project.name}@koshledger.example`, { as: 'business', name: 'Anil Kumar', company: 'Kosh Labs' });
  await page.goto('/business/claim?q=kosh+ledger');
  await page.getByRole('link', { name: 'List it on NaiView' }).click();
  await expect(page).toHaveURL(/\/business\/new$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('List a new product');
  await expect(page.getByLabel('Website')).toHaveValue('koshledger.example');
  await checkPage(page);

  await page.getByRole('button', { name: 'Send for checking' }).click();
  await expect(page.locator('#error-summary')).toContainText('Choose a category.');
  await checkPage(page);
  await page.getByLabel('Product or service name').fill('Kosh Ledger');
  await page.getByLabel('Category').selectOption({ label: 'CRM software' });
  await page.locator('#f-type label', { hasText: 'Software or app' }).click();
  await page.getByLabel('One line about it').fill('Sales ledger and follow-ups for small distributors.');
  await page.getByRole('button', { name: 'Send for checking' }).click();
  await expect(page).toHaveURL(/\/business\?sent=kosh-ledger$/);
  await expect(page.getByRole('status')).toContainText('A person checks Kosh Ledger before it goes live');
  const card = page.locator('.card', { hasText: 'Kosh Ledger' });
  await expect(card).toContainText('Being checked');
  await expect(card.getByRole('link', { name: 'Open dashboard' })).toHaveCount(0);
  await checkPage(page);

  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const wd = watch(desk);
  await joinDesk(desk, 'Omar Sheikh', 'omar@naiview.com');
  await desk.goto(`${DESK}/listings`);
  await expect(desk.getByRole('heading', { name: /^New listings waiting/ })).toBeVisible();
  await checkPage(desk);
  await desk.getByRole('link', { name: 'Check Kosh Ledger' }).click();
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText('Kosh Ledger');
  await expect(desk.getByText('Signed in with a work email at koshledger.example')).toBeVisible();
  await checkPage(desk);
  await desk.getByRole('button', { name: 'Publish Kosh Ledger' }).click();
  await expect(desk).toHaveURL(new RegExp(`${DESK}/listings\\?done=published&l=kosh-ledger$`));
  await expect(desk.getByRole('status')).toContainText('Kosh Ledger is live.');

  await page.goto('/business');
  await page.locator('.card', { hasText: 'Kosh Ledger' }).getByRole('link', { name: 'Open dashboard' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kosh Ledger');
  await page.goto('/products/kosh-ledger/reviews');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Kosh Ledger');
  await checkPage(page);
  w.expectClean();
  wd.expectClean();
});
