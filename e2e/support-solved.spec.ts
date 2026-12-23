/** “That solved it” (H02): a suggested article answers it, so no ticket is opened. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

test('a suggested article answers it, and no ticket is opened', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await page.goto('/support/new?as=reviewer');
  await signIn(page, `ira.${info.project.name}${Date.now() % 1e7}@kirantraders.example`, { name: 'Ira Sen' });
  if (!page.url().includes('/support/new')) await page.goto('/support/new?as=reviewer');
  const answers = page.getByRole('region', { name: 'These might answer it' });
  await expect(answers).toContainText('If one does, press That solved it. No ticket needed.');
  await checkPage(page);
  await answers.getByRole('button', { name: /^That solved it: / }).first().click();
  await expect(page.getByRole('status')).toContainText('We noted which article helped, so others find it faster.');
  await checkPage(page);
  await page.goto('/support/cases');
  await expect(page.getByText('No tickets yet.')).toBeVisible();
  w.expectClean();
});
