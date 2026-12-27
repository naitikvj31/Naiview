/** Save a review to finish later (C11): it comes back on the next visit, the tick is asked again, and it goes when deleted. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch, writeReview } from './helpers';

test('save a review as a draft, come back to it, then delete it', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `tara.${tag}@kirantraders.example`, { name: 'Tara Iyer' });
  await writeReview(page, 'saral-books', `Half done ${tag}`);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toContainText('Draft saved. Only you can see it, and it stays for 30 days.');
  await expect(page.locator('#f-title')).toHaveValue(`Half done ${tag}`);
  await expect(page.locator('#f-honest')).not.toBeChecked();
  await checkPage(page);

  await page.goto('/products/saral-books/write');
  await expect(page.getByText('is back. The honesty tick is asked again when you send it.')).toBeVisible();
  await page.getByRole('button', { name: 'Delete draft' }).click();
  await expect(page.getByRole('status')).toContainText('Draft deleted.');
  await expect(page.locator('#f-title')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Delete draft' })).toHaveCount(0);
  w.expectClean();
});
