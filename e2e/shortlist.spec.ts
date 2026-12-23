/** Shortlist (B15): save from a product page, keep a note, compare, remove and undo; then Suggestions for you (K06). */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

test('save products to a shortlist, note one, compare them, remove and undo', async ({ page }, info) => {
  const email = `shortlist.${info.project.name}${Date.now() % 1e7}@kirantraders.example`;
  const w = watch(page);
  await asNewVisitor(page, info);

  await page.goto('/products/patang-crm/reviews');
  await page.getByRole('link', { name: 'Save to shortlist' }).click();
  await expect(page).toHaveURL(/\/signin/);
  await signIn(page, email, { name: 'Asha Verma' });
  await expect(page).toHaveURL(/\/account\/shortlist\?add=patang-crm$/);
  await page.getByRole('button', { name: 'Save to shortlist' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved to your shortlist.' })).toBeVisible();

  await page.goto('/compare/patang-crm-vs-saral-sales');
  await page.getByRole('link', { name: 'Save to shortlist' }).nth(1).click();
  await page.getByRole('button', { name: 'Save to shortlist' }).click();
  await expect(page.getByRole('heading', { name: '2 products saved' })).toBeVisible();
  await checkPage(page);

  const patang = page.getByRole('article', { name: 'Patang CRM' });
  await patang.getByLabel('Your note on Patang CRM').fill('Best support in our size group. Ask about the Hindi app.');
  await patang.getByRole('button', { name: 'Save note on Patang CRM' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Note saved.' })).toBeVisible();
  await expect(page.getByLabel('Your note on Patang CRM')).toHaveValue('Best support in our size group. Ask about the Hindi app.');

  await page.getByRole('button', { name: 'Compare these' }).click();
  await expect(page).toHaveURL(/\/compare\/(patang-crm-vs-saral-sales|saral-sales-vs-patang-crm)$/);

  await page.goto('/account/shortlist');
  await page.getByRole('button', { name: 'Remove Saral Sales' }).click();
  await expect(page.getByText('Removed Saral Sales.')).toBeVisible();
  await expect(page.getByRole('heading', { name: '1 product saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('heading', { name: '2 products saved' })).toBeVisible();
  await checkPage(page);

  // Suggestions for you (K06): what's saved and not reviewed, with a way to say "I don't use it".
  await page.goto('/account');
  await page.getByRole('link', { name: 'Suggestions for you' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Suggestions for you');
  await expect(page.getByRole('link', { name: 'Write a review of Patang CRM' })).toHaveAttribute('href', '/products/patang-crm/write');
  await checkPage(page);
  await page.getByRole('button', { name: /^I don’t use it\s?: Saral Sales$/ }).click();
  await expect(page.getByText('We won’t suggest Saral Sales again.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Write a review of Saral Sales' })).toHaveCount(0);
  await checkPage(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('It’s back in your suggestions.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Write a review of Saral Sales' })).toBeVisible();
  w.expectClean();
});
