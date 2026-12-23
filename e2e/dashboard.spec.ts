/** Business dashboard (S03): the numbers, the weekly chart and its table, health, and what needs the team. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

// Desktop and phone runs share one server, so each uses its own business.
const BIZ = {
  desktop: { slug: 'patang-crm', owner: 'riya@patangcrm.example' },
  phone: { slug: 'saral-books', owner: 'jatin@saralbooks.example' },
} as const;

test('business dashboard: tiles, weekly reviews, health and what needs you', async ({ page }, info) => {
  const b = BIZ[info.project.name as keyof typeof BIZ];
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, b.owner, { as: 'business' });

  await page.goto(`/business/listings/${b.slug}`);
  for (const label of ['Rating', 'New reviews, 30 days', 'Website visits, 30 days', 'Buyer requests, 30 days', 'Replied within 2 days']) await expect(page.locator('.stat').filter({ hasText: label })).toHaveCount(1);
  await expect(page.locator('.stat').filter({ hasText: 'Rating' }).locator('.n')).toHaveText(/^\d\.\d$/);

  const weekly = page.getByRole('region', { name: 'Reviews published per week' });
  await expect(weekly.locator('.vbars li')).toHaveCount(12);
  await weekly.getByText('Show as a table').click();
  await expect(weekly.locator('tbody tr')).toHaveCount(12);
  const sum = (await weekly.locator('tbody td.num').allTextContents()).reduce((t, n) => t + Number(n), 0);
  await expect(weekly.locator('figcaption')).toContainText(sum ? `${sum} live review` : 'No reviews went live');

  const health = page.getByRole('region', { name: 'Reputation health' });
  await expect(health.locator('.groups li')).toHaveCount(5);
  await expect(health.locator('.stat .n')).toHaveText(/^\d{1,3} \/ 100$/);
  await expect(health).toContainText('never changes your rating');
  await checkPage(page);

  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs.getByRole('heading', { name: 'Needs you' })).toBeVisible();
  const reply = needs.getByRole('link', { name: 'Reply' });
  if (await reply.count()) {
    await reply.click();
    await expect(page).toHaveURL(new RegExp(`/business/listings/${b.slug}/reviews$`));
    await checkPage(page);
  }
  w.expectClean();
});
