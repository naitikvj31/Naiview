/** Company security (Y04) in a real browser: a new business's owner turns on two-step, asks it of everyone, sets a time-out and adds a domain. */
import { expect, test } from '@playwright/test';
import { fromBase32, hotp, stepAt } from '../src/modules/identity/two-step-domain';
import { asNewVisitor, checkPage, mailCount, mailOf, pick, signIn, watch } from './helpers';

test('an owner sets company security for the team', async ({ page }, info) => {
  test.setTimeout(90_000);
  const w = watch(page);
  const n = `${info.project.name}${Date.now() % 1e7}`;
  const domain = `tola${n}.example`;
  const email = `meera@${domain}`;
  await asNewVisitor(page, info);
  await signIn(page, email, { as: 'business', name: 'Meera Joshi', company: 'Tola Apps' });
  await page.goto(`/business/new`);
  await page.getByLabel('Product or service name').fill(`Tola ${n}`);
  await page.getByLabel('Category').selectOption({ label: 'CRM software' });
  await page.locator('#f-type label', { hasText: 'Software or app' }).click();
  await page.getByLabel('One line about it').fill('Follow-ups for small sales teams.');
  await page.getByRole('button', { name: 'Send for checking' }).click();
  await expect(page).toHaveURL(/\/business\?sent=/);

  await page.goto('/business/team');
  await page.getByRole('link', { name: 'Company security' }).click();
  await expect(page.locator('h1')).toHaveText('Company security');
  await expect(page.locator('.chip', { hasText: 'Scale plan' })).toBeVisible();
  await checkPage(page);

  // Saving needs two-step sign-in first.
  await page.getByLabel('Require a passkey or authenticator app for every teammate').check();
  await page.getByRole('button', { name: 'Save security settings' }).click();
  await expect(page).toHaveURL(/\/account\/two-step\?need=business$/);
  await expect(page.locator('.alert', { hasText: 'Your business needs it' })).toContainText('security settings');
  await pick(page, 'method', 'app');
  await page.getByRole('button', { name: 'Continue' }).click();
  const secret = fromBase32((await page.locator('main code').first().innerText()).replace(/\s/g, ''));
  await page.locator('#f-code').fill(await hotp(secret, stepAt(Date.now())));
  await page.getByRole('button', { name: 'Check the code' }).click();
  await page.locator('#f-saved').check();
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByRole('status')).toHaveText('Two-step sign-in is on. We emailed you to confirm.');

  await page.goto('/business/security');
  await page.getByLabel('Sign out after no activity').fill('5');
  await page.getByRole('button', { name: 'Save security settings' }).click();
  await expect(page.locator('#error-summary')).toContainText('Choose 15 to 240 minutes, or leave it empty.');
  await checkPage(page);
  await page.getByLabel('Require a passkey or authenticator app for every teammate').check();
  await page.getByLabel('Sign out after no activity').fill('60');
  const before = mailCount();
  await page.getByRole('button', { name: 'Save security settings' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved. We emailed the owners.');
  await expect(page.getByLabel('Require a passkey or authenticator app for every teammate')).toBeChecked();
  await expect(page.getByLabel('Sign out after no activity')).toHaveValue('60');
  await mailOf(email, 'F14', before);

  await page.getByLabel('Add a domain').fill('gmail.com');
  await page.getByRole('button', { name: 'Add domain' }).click();
  await expect(page.getByText('gmail.com is a public email service. Add a domain your company owns.')).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Add a domain').fill(`tolaapps${n}.example`);
  await page.getByRole('button', { name: 'Add domain' }).click();
  await expect(page.getByRole('status')).toContainText('Domain added.');
  const row = page.locator('li', { hasText: `tolaapps${n}.example` });
  await expect(row).toContainText('Waiting for DNS');
  await expect(row.locator('code')).toHaveText(/^naiview-verify=[0-9a-f]{20}$/);
  await row.getByRole('button', { name: `Check now for tolaapps${n}.example` }).click();
  await expect(page.getByRole('status')).toContainText('The record isn’t there yet.');
  await checkPage(page);
  await page.locator('li', { hasText: `tolaapps${n}.example` }).getByRole('button', { name: `Remove tolaapps${n}.example` }).click();
  await expect(page.getByRole('status')).toContainText('Domain removed.');
  w.expectClean();
});
