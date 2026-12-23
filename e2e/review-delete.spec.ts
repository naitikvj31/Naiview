/** Deleting your own review (K05): from My reviews, after ticking that it can't be undone. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch, writeReview } from './helpers';

test('a writer deletes their own review after confirming', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const title = `Clear pipeline ${tag}`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `ishaan.${tag}@kirantraders.example`, { name: 'Ishaan Rao' });
  await writeReview(page, 'saral-books', title);
  await page.getByRole('button', { name: /^Send review/ }).click();
  await expect(page).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);

  await page.goto('/account/reviews');
  await page.getByRole('link', { name: 'Delete your Saral Books review' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delete your Saral Books review?');
  await expect(page.getByText('We stop checking it and it won’t be published.')).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Delete review' }).click();
  await expect(page.getByRole('alert').first()).toContainText('Tick the box to confirm, then press Delete review.');
  await page.getByLabel('I understand this can’t be undone').check();
  await page.getByRole('button', { name: 'Delete review' }).click();
  await expect(page.getByRole('status')).toHaveText('Review deleted. The product page and its rating update within 15 minutes.');
  await expect(page.getByText(title)).toHaveCount(0);
  await checkPage(page);
  w.expectClean();
});
