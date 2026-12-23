/** Changing the account's email (A09 to A12): the new address proves itself, the old one can cancel. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

test('a member asks to move to a new email, and the old address cancels it', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const oldEmail = `neha.${tag}@kirantraders.example`;
  const newEmail = `neha.${tag}@newjob.example`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, oldEmail, { name: 'Neha Kapoor' });

  await page.goto('/account');
  await expect(page.locator('#email')).toBeVisible();
  await page.getByRole('link', { name: 'Change your email' }).click();
  await expect(page).toHaveURL(/\/account\/email$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Change your email');
  await checkPage(page);

  await page.locator('#f-email').fill(oldEmail);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.locator('#e-email')).toContainText('That’s already your email.');

  const before = mailCount();
  await page.locator('#f-email').fill(newEmail);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Confirm it’s you');
  await expect(page.getByRole('main')).toContainText('newjob.example');
  await checkPage(page);
  const code = /\b(\d{6})\b/.exec((await mailOf(newEmail, 'A10', before)).text)![1]!;
  await page.locator('#f-code').fill(code);
  await page.getByRole('button', { name: 'Confirm new email' }).click();
  await expect(page).toHaveURL(/\/account#email$/);
  await expect(page.locator('.alert-ok')).toContainText('New address confirmed.');
  await expect(page.locator('#email').locator('..')).toContainText('Moving to');
  await checkPage(page);

  // The old address's email carries the only link that cancels without signing in.
  const told = await mailOf(oldEmail, 'A09', before);
  const link = /\/account\/email\/cancel\/[0-9a-f-]{36}\.[0-9a-f]{32}/.exec(told.text)![0];
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Cancel the email change?' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Cancel and sign out every device' }).click();
  await expect(page.getByRole('heading', { name: 'Change cancelled' })).toBeVisible();
  await checkPage(page);
  expect((await mailOf(newEmail, 'A12', before)).subject).toBe('The change to your NaiView email was cancelled');

  await page.goto('/account');
  await expect(page).toHaveURL(/\/signin/);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  w.expectClean();
});
