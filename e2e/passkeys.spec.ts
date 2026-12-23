/** Member passkeys (P05) in a real browser: add one after an email code, sign in with it, remove it. */
import { expect, test } from '@playwright/test';
import { addDevice, asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

test('a member adds a passkey, signs in with it, and removes it', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const email = `ravi.${tag}@kirantraders.example`;
  const w = watch(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await addDevice(cdp);
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Ravi Menon' });

  await page.goto('/account');
  const card = page.locator('.card', { has: page.locator('#passkeys') });
  await expect(card).toContainText('None. A passkey lets you sign in');
  await checkPage(page);
  const before = mailCount();
  await card.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Confirm it’s you');
  await checkPage(page);
  const code = /\b(\d{6})\b/.exec((await mailOf(email, 'A23', before)).text)![1]!;
  await page.locator('#f-code').fill(code);
  await page.getByRole('button', { name: 'Add passkey' }).click();
  await expect(page).toHaveURL(/\/account#passkeys$/);
  await expect(page.locator('.alert-ok')).toContainText('Passkey added.');
  await expect(card.locator('tbody tr')).toHaveCount(1);
  await expect(card).toContainText('Not yet');
  expect((await mailOf(email, 'A15', before)).subject).toBe('A passkey was added to your NaiView account');

  // Signed out: the device offers the passkey, with nothing to type.
  await page.context().clearCookies();
  await page.goto('/signin?next=%2Faccount%2Freviews');
  await page.getByRole('link', { name: 'Use a passkey' }).click();
  await expect(page).toHaveURL(/\/signin\/passkey\?as=member&next=%2Faccount%2Freviews$/);
  await checkPage(page);
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page).toHaveURL(/\/account\/reviews$/);

  await page.goto('/account');
  await expect(card).not.toContainText('Not yet');
  const removeBefore = mailCount();
  await card.getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.alert-ok')).toContainText('Passkey removed.');
  await expect(card).toContainText('None.');
  expect((await mailOf(email, 'A16', removeBefore)).subject).toBe('A passkey was removed from your NaiView account');

  // The device still holds it, but it no longer opens the account.
  await page.context().clearCookies();
  await page.goto('/signin/passkey');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.locator('[data-passkey-error]')).toContainText('That passkey isn’t on a NaiView account.');
  await w.expectClean();
});
