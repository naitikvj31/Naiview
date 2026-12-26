/** Too soon to review (C10): the form says why it stopped and that one email will come when it's time. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch, writeReview } from './helpers';

test('“Under 1 month” stops the review and promises one reminder', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `rohan.${tag}@kirantraders.example`, { name: 'Rohan Das' });
  await writeReview(page, 'saral-books', `Early days ${tag}`, '', 'lt1m');
  await page.getByRole('button', { name: /^Send review/ }).click();
  await expect(page.locator('#step-1')).toBeVisible();
  await expect(page.locator('#f-duration')).toContainText('Use Saral Books for at least a month before you review it, so your review can help others. We’ll email you once when it’s time.');
  await checkPage(page);
  w.expectClean();
});
