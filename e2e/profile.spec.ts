/** B07: a reviewer turns on a public profile, a buyer reaches it from the review, and turning it off breaks the link. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, signIn, watch, writeReview } from './helpers';

test('turn on a public profile, reach it from the review, turn it off', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const w = watch(page);
  const title = 'Every enquiry has an owner now';
  await asNewVisitor(page, info);
  await signIn(page, `kavya.${info.project.name}@lotusprints.example`, { name: 'Kavya Raman' });
  await writeReview(page, 'saral-sales', title);
  await page.getByRole('button', { name: /^Send review/ }).click();
  await expect(page).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);
  const ref = (await page.locator('.ref').textContent())!.trim();

  const mod = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  await joinDesk(mod, 'Pooja Sinha', 'pooja@naiview.com');
  await mod.getByRole('row').filter({ hasText: ref }).getByRole('button', { name: /^Take/ }).click();
  await mod.getByLabel(/^Publish/).check();
  await mod.getByRole('button', { name: 'Continue' }).click();
  await expect(mod).toHaveURL(new RegExp(`${DESK}/reviews\\?done=publish`));

  await page.goto('/account');
  const card = page.locator('.card', { has: page.locator('#profile') });
  await expect(card).toContainText('Off. Turn it on to show your name as “Kavya R.”');
  await card.getByRole('button', { name: 'Turn on my public profile' }).click();
  await expect(page).toHaveURL(/\/account#profile$/);
  await expect(page.getByRole('status')).toContainText('Your public profile is on.');
  await checkPage(page);
  const link = card.getByRole('link', { name: 'See your profile' });
  const profileUrl = (await link.getAttribute('href'))!;
  expect(profileUrl).toMatch(/^\/reviewers\/[0-9a-z]{10}$/);
  await link.click();
  await page.getByRole('link', { name: 'Manage my profile' }).click();
  await expect(page).toHaveURL(/\/account#profile$/);

  // A buyer, signed out, follows the name on the review.
  const buyer = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  const wb = watch(buyer);
  await asNewVisitor(buyer, info);
  await buyer.goto('/products/saral-sales/reviews?sort=recent');
  const review = buyer.locator('article.review', { hasText: title });
  await review.getByRole('link', { name: 'Kavya R.', exact: true }).click();
  await expect(buyer).toHaveURL(new RegExp(`${profileUrl}$`));
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('Kavya R.');
  await expect(buyer.getByRole('main').getByRole('heading', { name: 'Reviews (1)', level: 2 })).toBeVisible();
  await expect(buyer.locator('article.review', { hasText: title })).toBeVisible();
  await expect(buyer.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
  await expect(buyer.getByRole('link', { name: 'Manage my profile' })).toHaveCount(0);
  await checkPage(buyer);

  await page.goto('/account');
  await card.getByRole('button', { name: 'Turn it off' }).click();
  await expect(page.getByRole('status')).toContainText('Your public profile is off. Its link no longer works.');
  await expect(card.getByRole('button', { name: 'Turn on my public profile' })).toBeVisible();
  const gone = await buyer.goto(profileUrl);
  expect(gone?.status()).toBe(404);
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('We couldn’t find that page');
  w.expectClean();
  wb.expectClean();
});
