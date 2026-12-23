/** Review summary filters (K08): verified only and company size, picked one after another, each kept by the next. */
import { expect, test } from '@playwright/test';
import { checkPage, watch } from './helpers';

test('a buyer narrows reviews to verified ones from small companies', async ({ page }) => {
  const w = watch(page);
  await page.goto('/products/patang-crm/reviews');
  const all = await page.locator('.review').count();
  await page.locator('#f-verified').selectOption('1');
  await expect(page).toHaveURL(/verified=1/);
  const chips = page.locator('.review .chips .chip').filter({ hasText: /Verified|Proof of use|Email confirmed|Not verified/ });
  await expect(chips.first()).toBeVisible();
  for (const t of await chips.allTextContents()) expect(t).toMatch(/^(Verified|Proof of use) · /);
  await expect(page.locator('#reviews-h')).toContainText(' of ');
  await expect(page.locator('#reviews')).toContainText(/These \d+ reviews average \d\.\d★, against \d\.\d★ for all \d+\./);
  // Section 52: the parts and the recommend share are worked out again for these reviews.
  const these = page.locator('#reviews details').filter({ hasText: 'In these reviews' });
  await these.locator('summary').click();
  await expect(these).toContainText(/\d\.\d from \d+/);

  await page.locator('#f-size').selectOption('small');
  await expect(page).toHaveURL(/verified=1&size=small|size=small.*verified=1/);
  await expect(page.locator('#f-verified')).toHaveValue('1');
  expect(await page.locator('.review').count()).toBeLessThanOrEqual(all);
  await checkPage(page);

  await page.locator('#f-verified').selectOption('');
  await expect(page).not.toHaveURL(/verified=1/);
  await expect(page.locator('#f-size')).toHaveValue('small');
  w.expectClean();
});

test('tapping a star bar shows only the reviews with those stars', async ({ page }) => {
  const w = watch(page);
  await page.goto('/products/patang-crm/reviews');
  await page.getByRole('link', { name: /^5 stars \d+%: show the \d+ reviews?$/ }).click();
  await expect(page).toHaveURL(/rating=5#reviews$/);
  await expect(page.locator('#f-rating')).toHaveValue('5');
  const stars = await page.locator('.review .stars').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(stars.length).toBeGreaterThan(0);
  for (const s of stars) expect(s).toBe('5 out of 5 stars');
  await checkPage(page);
  w.expectClean();
});

test('How we count opens the rules behind every number on the page', async ({ page }) => {
  const w = watch(page);
  await page.goto('/products/patang-crm/reviews');
  await page.getByRole('link', { name: 'How we count' }).click();
  await expect(page).toHaveURL(/\/trust\/how-we-check#counting$/);
  await expect(page.locator('#counting')).toBeInViewport();
  await expect(page.getByRole('main')).toContainText('Helpful votes change only the order of reviews, never the stars.');
  await checkPage(page);
  w.expectClean();
});
