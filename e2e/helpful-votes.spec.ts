/** Helpful votes (boards 34 and 35): in place when signed in, through the vote page without JavaScript or signed out. */
import { expect, type Locator, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

// Desktop and phone runs share one server, so each votes on its own product's reviews.
const SLUG = { desktop: 'neev-crm', phone: 'meghdoot-crm' } as const;
const count = async (l: Locator) => Number(await l.locator('[data-count]').textContent());

test('vote a review helpful, change the vote and take it back, without leaving the page', async ({ page }, info) => {
  const slug = SLUG[info.project.name as keyof typeof SLUG];
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `voter.${info.project.name}${Date.now() % 1e7}@voters.example`);
  await page.goto(`/products/${slug}/reviews`);
  const card = page.locator('article.review').first();
  const yes = card.locator('a[data-vote="yes"]');
  const no = card.locator('a[data-vote="no"]');
  const note = card.locator('.vote-note');
  await expect(yes).toHaveAttribute('role', 'button');
  await expect(note).toBeHidden();
  const [y, n] = [await count(yes), await count(no)];

  await yes.click();
  await expect(note).toHaveText('Thanks. Tap Yes again to take your vote back.');
  await expect(yes).toHaveAttribute('aria-pressed', 'true');
  await expect(yes.locator('[data-count]')).toHaveText(String(y + 1));
  expect(new URL(page.url()).pathname).toBe(`/products/${slug}/reviews`);

  await no.click();
  await expect(no).toHaveAttribute('aria-pressed', 'true');
  await expect(yes).toHaveAttribute('aria-pressed', 'false');
  await expect(no.locator('[data-count]')).toHaveText(String(n + 1));
  await expect(yes.locator('[data-count]')).toHaveText(String(y));

  // Space works too, as on a button.
  await no.focus();
  await page.keyboard.press(' ');
  await expect(note).toHaveText('Your vote is taken back.');
  await expect(no.locator('[data-count]')).toHaveText(String(n));
  await expect(no).toHaveAttribute('aria-pressed', 'false');
  await checkPage(page);
  w.expectClean();
});

test('without JavaScript, Yes opens the vote page, which saves the vote', async ({ browser }, info) => {
  const slug = SLUG[info.project.name as keyof typeof SLUG];
  const ctx = await browser.newContext({ ...info.project.use, javaScriptEnabled: false, baseURL: info.project.use.baseURL });
  const page = await ctx.newPage();
  await asNewVisitor(page, info);
  await page.goto(`/products/${slug}/reviews`);
  const card = page.locator('article.review').nth(1);
  const title = (await card.locator('.review-title').textContent())!.trim();
  await card.locator('a[data-vote="yes"]').click();
  // Signed out: sign in first, then the vote page.
  await expect(page).toHaveURL(/\/signin/);
  await signIn(page, `novote.${info.project.name}${Date.now() % 1e7}@voters.example`);
  await expect(page).toHaveURL(/\/reviews\/[^/]+\/helpful$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Was this review helpful?');
  await expect(page.getByText(title)).toBeVisible();
  await checkPage(page);

  await page.getByRole('button', { name: 'Yes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toHaveText(/Saved: you found it helpful\./);
  await expect(page.getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Take my vote back' }).click();
  await expect(page.getByText('Your vote is taken back.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take my vote back' })).toHaveCount(0);
  await page.getByRole('link', { name: /Back to .* reviews/ }).click();
  await expect(page).toHaveURL(new RegExp(`/products/${slug}/reviews`));
  await ctx.close();
});
