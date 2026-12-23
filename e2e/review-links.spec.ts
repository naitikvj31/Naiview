/** Review links (L01, L02, L04): a business makes one, a customer opens it and reviews, the business pauses it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, ORIGIN, signIn, watch, writeReview } from './helpers';

// Desktop and phone runs share one server, so each uses its own business.
const BIZ = {
  desktop: { slug: 'patang-crm', name: 'Patang CRM', owner: 'riya@patangcrm.example' },
  phone: { slug: 'saral-books', name: 'Saral Books', owner: 'jatin@saralbooks.example' },
} as const;

test('a business shares a review link, a customer reviews through it, and the business pauses it', async ({ page, browser }, info) => {
  const b = BIZ[info.project.name as keyof typeof BIZ];
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, b.owner, { as: 'business' });
  await page.goto(`/business/listings/${b.slug}`);
  await page.getByRole('link', { name: 'Review links' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${b.slug}/review-links$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review links');
  await checkPage(page);

  await page.getByRole('link', { name: 'New link' }).click();
  await checkPage(page);
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.locator('#error-summary')).toContainText('Give the link a name of 3 to 40 characters');
  await checkPage(page);
  await page.locator('#f-name').fill(`Expo stall ${tag}`);
  await page.locator('#f-kind label:has(input[value="event"])').click();
  await page.locator('#f-days').fill('7');
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Link ready');
  const url = await page.locator('#share-url').inputValue();
  expect(url).toMatch(new RegExp(`^${ORIGIN}/r/[A-Z]{3}-[0-9A-HJKMNP-TV-Z]{8}$`));
  await expect(page.locator('.share-qr svg')).toBeVisible();
  await checkPage(page);

  // A customer scans it, in a browser of their own.
  const ctx = await browser.newContext({ viewport: info.project.use.viewport ?? null, baseURL: ORIGIN });
  const them = await ctx.newPage();
  const tw = watch(them);
  await asNewVisitor(them, info);
  await them.goto(new URL(url).pathname);
  await expect(them.getByRole('heading', { level: 1 })).toHaveText(b.name);
  await expect(them.getByText(`Expo stall ${tag}`)).toHaveCount(0);
  await checkPage(them);
  await them.getByRole('button', { name: 'Start my review' }).click();
  await expect(them).toHaveURL(/\/signin/);
  await signIn(them, `meena.${tag}@kirantraders.example`, { name: 'Meena Joshi' });
  await expect(them).toHaveURL(new RegExp(`/products/${b.slug}/write\\?invite=[0-9a-f-]{36}$`));
  await writeReview(them, b.slug, 'Our stall visitors found it easy', new URL(them.url()).search);
  await them.getByRole('button', { name: /^Send review/ }).click();
  await expect(them).toHaveURL(/\/reviews\/sent\//);

  // The business sees one start and the link still live, never the stars.
  await page.getByRole('link', { name: 'All links' }).click();
  const row = page.locator('tr, li').filter({ hasText: `Expo stall ${tag}`, visible: true }).first();
  await expect(row).toContainText('Event link');
  await expect(row).toContainText('Live');
  await expect(row).not.toContainText('★');
  await checkPage(page);

  // Paused: the next person is told so, and sent to the product page.
  await row.getByRole('link', { name: `Expo stall ${tag}` }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Link paused. Anyone who opens it now sees that it is paused.');
  await them.goto(new URL(url).pathname);
  await expect(them.getByRole('heading', { level: 1 })).toHaveText('This link is paused for a check');
  await expect(them.getByRole('link', { name: 'Go to the product page' })).toHaveAttribute('href', `/products/${b.slug}/reviews`);
  await checkPage(them);
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Link resumed.');

  w.expectClean();
  tw.expectClean();
  await ctx.close();
});
