/** Passwords (section 43): add one after an email code, sign in with it, then reset it from the email link. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

test('a member adds a password, signs in with it, and resets it by email', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const email = `tara.${tag}@kirantraders.example`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Tara Shah' });

  await page.goto('/account');
  await expect(page.locator('#password')).toBeVisible();
  await page.getByRole('link', { name: 'Add a password' }).click();
  await expect(page).toHaveURL(/\/account\/password$/);
  await checkPage(page);

  await page.locator('#f-password').fill('tara has a long password');
  await page.getByRole('button', { name: 'Add password' }).click();
  await expect(page.locator('#error-summary')).toContainText('Leave out your name');
  await checkPage(page);

  const before = mailCount();
  await page.locator('#f-password').fill('green kites over the sea');
  await page.getByRole('button', { name: 'Add password' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Confirm it’s you');
  const code = /\b(\d{6})\b/.exec((await mailOf(email, 'A23', before)).text)![1]!;
  await page.locator('#f-code').fill(code);
  await page.getByRole('button', { name: 'Add password' }).click();
  await expect(page).toHaveURL(/\/account#password$/);
  await expect(page.locator('.alert-ok')).toContainText('Password added.');
  expect((await mailOf(email, 'A04', before)).subject).toBe('You added a password to NaiView');

  // Signed out, the password signs in; a wrong one gets the same words as an unknown email.
  await page.context().clearCookies();
  await page.goto('/signin');
  await page.getByRole('link', { name: 'Sign in with a password instead' }).click();
  await expect(page).toHaveURL(/\/signin\/password\?as=member$/);
  await checkPage(page);
  await page.locator('#f-email').fill(email);
  await page.locator('#f-password').fill('green kites over the bay');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#e-password')).toContainText('That email and password don’t match.');
  await page.locator('#f-password').fill('green kites over the sea');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account$/);

  // Forgot it: the link works once and signs every device out.
  await page.context().clearCookies();
  await page.goto('/signin/password');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await checkPage(page);
  const resetBefore = mailCount();
  await page.locator('#f-email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.locator('.alert-ok')).toContainText('we sent a link to it');
  const link = /\/signin\/reset\/[A-Za-z0-9_-]{43}/.exec((await mailOf(email, 'A06', resetBefore)).text)![0];
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await checkPage(page);
  await page.locator('#f-password').fill('quiet trains at midnight');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.locator('.alert-ok')).toContainText('Sign in with your new password.');
  expect((await page.goto(link))!.status()).toBe(410);
  await page.goto('/signin/password');
  await page.locator('#f-email').fill(email);
  await page.locator('#f-password').fill('quiet trains at midnight');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account$/);
  await w.expectClean();
});
