/** Billing in a real browser, with the test payment company: choosing a plan, billing details behind two-step sign-in, paying, the tax invoice, a booked cancel and its undo, and the desk's Billing in USD. */
import { expect, test } from '@playwright/test';
import { fromBase32, hotp, stepAt } from '../src/modules/identity/two-step-domain';
import { gstinCheck } from '../src/platform/gstin';
import { asNewVisitor, checkPage, DESK, joinDesk, pick, signIn, watch } from './helpers';

// Desktop and phone runs can share one server, so each claims a different listing.
const TARGET = {
  desktop: { slug: 'bharat-logistics', name: 'Bharat Logistics', company: 'Bharat Logistics', domain: 'bharatlogistics.example' },
  phone: { slug: 'meghdoot-hr', name: 'Meghdoot HR', company: 'Meghdoot Cloud', domain: 'meghdoothr.example' },
} as const;
const GSTIN = `29ABCDE1234F1Z${gstinCheck('29ABCDE1234F1Z')}`;

test('an owner buys a plan, gets the tax invoice, books a cancel and undoes it, and the desk sees it', async ({ page }, info) => {
  test.setTimeout(120_000);
  const w = watch(page);
  await asNewVisitor(page, info);
  const t = TARGET[info.project.name as keyof typeof TARGET];

  await page.goto('/for-businesses');
  await expect(page.getByText('Open now').first()).toBeVisible();
  await checkPage(page);

  await signIn(page, `billing@${t.domain}`, { as: 'business', name: 'Kiran Bhat', company: t.name });
  await page.goto(`/business/claim/${t.slug}`);
  await page.getByRole('button', { name: `Claim ${t.name}` }).click();
  await page.goto('/business');
  await page.getByRole('link', { name: 'Billing', exact: true }).click();
  await expect(page.locator('h1')).toHaveText('Billing and invoices');
  await expect(page.getByRole('heading', { name: 'Choose a plan' })).toBeVisible();
  await checkPage(page);

  // Billing details need a recent second step, and this owner has none yet.
  await page.getByRole('link', { name: 'Choose Growth' }).click();
  await expect(page.locator('h1')).toHaveText('Start your Growth plan');
  const checkout = page.url();
  await checkPage(page);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/\/account\/two-step\?need=business$/);
  await pick(page, 'method', 'app');
  await page.getByRole('button', { name: 'Continue' }).click();
  const secret = fromBase32((await page.locator('main code').first().innerText()).replace(/\s/g, ''));
  await page.locator('#f-code').fill(await hotp(secret, stepAt(Date.now())));
  await page.getByRole('button', { name: 'Check the code' }).click();
  await page.locator('#f-saved').check();
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByRole('status')).toContainText('Two-step sign-in is on.');

  await page.goto(checkout);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.locator('#error-summary')).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Legal name').fill(`${t.name} Private Limited`);
  await page.getByLabel('Address').fill('4 Sample Street, India');
  await page.locator('#f-state').selectOption('27');
  await page.getByLabel('GSTIN').fill(GSTIN);
  await page.getByLabel('Invoice email').fill(`accounts@${t.domain}`);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.locator('#e-gstin')).toContainText('This GSTIN is for Karnataka, and you chose Maharashtra.');
  await page.locator('#f-state').selectOption('29');
  await page.getByRole('button', { name: 'Save and continue' }).click();

  // Karnataka is another state from the seller's Maharashtra, so the GST is IGST.
  await expect(page.getByRole('heading', { name: '2. Pay' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Order summary' })).toContainText('$108.00');
  await page.getByRole('button', { name: 'Pay $708.00 and start Growth' }).click();
  await expect(page.locator('#e-agree')).toBeVisible();
  await page.locator('#f-agree').check();
  await page.getByRole('button', { name: 'Pay $708.00 and start Growth' }).click();
  await expect(page.getByText('This stands in for the payment company in development.')).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Pay with a test card' }).click();
  await expect(page.getByRole('status')).toContainText('Payment received.');
  await expect(page.getByRole('region', { name: 'Your plan' })).toContainText('Paid');
  await checkPage(page);

  await page.getByRole('link', { name: /^NV\/\d\d-\d\d\/\d{4}$/ }).click();
  await expect(page.locator('h1')).toHaveText('Tax invoice');
  await expect(page.locator('main')).toContainText('IGST (18%)');
  await expect(page.locator('main')).toContainText('$708.00');
  await expect(page.locator('main')).toContainText(GSTIN);
  await checkPage(page);
  await page.goBack();

  // Cancelling is booked for the period's end in two clicks, and undone in one.
  await page.getByRole('link', { name: 'Cancel plan' }).click();
  await expect(page.locator('h1')).toHaveText('Cancel your plan');
  await checkPage(page);
  await page.getByRole('button', { name: /^Cancel on / }).click();
  await expect(page.getByRole('status')).toContainText('Booked.');
  await expect(page.getByRole('region', { name: 'Your plan' })).toContainText('moves to Free');
  await page.getByRole('button', { name: 'Undo the change' }).click();
  await expect(page.getByRole('status')).toContainText('Undone.');
  await checkPage(page);

  await joinDesk(page, 'Ketan Shroff', 'billing@naiview.com', '/billing');
  await expect(page).toHaveURL(`${DESK}/billing`);
  await expect(page.locator('h1')).toHaveText('Billing in USD');
  await expect(page.locator('main')).toContainText(`${t.name} Private Limited`);
  await checkPage(page);

  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Businesses and plans' }).filter({ visible: true }).first().click();
  await expect(page.locator('h1')).toHaveText('Businesses and plans');
  await checkPage(page);
  await page.getByRole('link', { name: t.company, exact: true }).click();
  await expect(page.locator('h1')).toHaveText(t.company);
  await expect(page.locator('main')).toContainText('Review invites this month');
  await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible();
  await checkPage(page);
  w.expectClean();
});
