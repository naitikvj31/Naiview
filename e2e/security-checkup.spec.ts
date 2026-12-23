/** Security checkup (P05): a new member sees what protects the account and what to do next. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

test('the account page shows a security checkup', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `neel.${info.project.name}${Date.now() % 1e7}@kirantraders.example`, { name: 'Neel Joshi' });
  await page.goto('/account');
  const card = page.getByRole('region', { name: 'Security checkup' });
  await expect(card).toContainText('Your email is confirmed.');
  await expect(card).toContainText('No passkey yet.');
  await expect(card).toContainText('Signed in on this device only.');
  await card.getByRole('link', { name: 'Add one' }).click();
  await expect(page).toHaveURL(/\/account#passkeys$/);
  await checkPage(page);
  w.expectClean();
});
