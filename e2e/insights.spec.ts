/** Review insights (K10): from the reviews page, the periods, and the CSV download. */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

// Desktop and phone runs share one server, so each uses its own business.
const BIZ = {
  desktop: { slug: 'patang-crm', owner: 'riya@patangcrm.example' },
  phone: { slug: 'saral-books', owner: 'jatin@saralbooks.example' },
} as const;

test('review insights: periods, hidden small groups and the CSV', async ({ page }, info) => {
  const b = BIZ[info.project.name as keyof typeof BIZ];
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, b.owner, { as: 'business' });

  await page.goto(`/business/listings/${b.slug}/reviews`);
  await page.getByRole('link', { name: 'Review insights' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${b.slug}/insights$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Review insights' })).toBeVisible();
  const periods = page.getByRole('navigation', { name: 'Period' });
  await expect(periods.getByRole('link', { name: '30 days' })).toHaveAttribute('aria-current', 'page');
  for (const label of ['Average stars', 'Published reviews', 'Would recommend', 'Link to published']) await expect(page.locator('.stat').filter({ hasText: label })).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Stars for each part' }).locator('li')).toHaveCount(5);
  await expect(page.getByRole('region', { name: 'New reviews by source' }).locator('.src-list > li')).toHaveCount(6);
  await checkPage(page);

  await periods.getByRole('link', { name: '12 months' }).click();
  await expect(page).toHaveURL(/period=12m$/);
  await expect(periods.getByRole('link', { name: '12 months' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('compared with the 12 months before.')).toBeVisible();
  // A group under 5 shows no number.
  for (const row of await page.getByRole('region', { name: 'By company size' }).locator('li').all()) {
    await expect(row.locator('.small')).toHaveText(/^(Hidden: fewer than 5 reviews|\d\.\d average · ([5-9]|\d{2,}) reviews)$/);
  }
  await checkPage(page);

  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download CSV' }).click()]);
  expect(file.suggestedFilename()).toBe(`naiview-insights-${b.slug}-12m.csv`);
  const csv = await readFile((await file.path())!, 'utf8');
  expect(csv).toContain('Group,Name,Reviews or answers,Value');
  expect(csv).toMatch(/One-time links,Published,\d+,/);
  expect(csv).not.toMatch(/@/);
  w.expectClean();
});
