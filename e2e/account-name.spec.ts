/** Changing your name and how it shows on reviews (K05). */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, pick, signIn, watch } from './helpers';

test('a member corrects their name and picks initials for new reviews', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `anjali.${tag}@kirantraders.example`, { name: 'Anjli Mehra' });
  await page.goto('/account');
  await page.getByRole('link', { name: 'Change your name or how it shows' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your name');
  await expect(page.getByLabel('Your name')).toHaveValue('Anjli Mehra');
  await checkPage(page);
  await page.getByLabel('Your name').fill('A');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Your name needs at least 2 letters.').first()).toBeVisible();
  await page.getByLabel('Your name').fill('Anjali Mehra');
  await pick(page, 'display', 'initials');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved. New reviews use this name; reviews you already sent keep theirs.');
  await expect(page.getByText('Anjali Mehra')).toBeVisible();
  await expect(page.getByText('Initials', { exact: true })).toBeVisible();
  await checkPage(page);
  w.expectClean();
});
