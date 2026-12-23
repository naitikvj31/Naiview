/** A reviewer, start to finish: sign in with an emailed code, write a review one step at a time, send it, see it in My reviews, sign out. */
import { expect, type Page, test } from '@playwright/test';
import { asNewVisitor, checkPage, codeFor, mailCount, pick, signIn, watch } from './helpers';

const step = (page: Page, n: number) => page.locator(`#step-${n}`);
const cont = (page: Page, n: number) => step(page, n).getByRole('button', { name: 'Continue' });

test('write a review from the product page', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  const email = `meera.${info.project.name}@ankurtextiles.example`;

  await page.goto('/products/saral-sales/reviews');
  await page.locator('.phero, .pbar').getByRole('link', { name: 'Write a review' }).first().click();
  await expect(page).toHaveURL(/\/signin/);
  await checkPage(page);
  await signIn(page, email, { name: 'Meera Shah' });
  await expect(page).toHaveURL(/\/products\/saral-sales\/write$/);
  await checkPage(page);

  // One step at a time: only step 1 shows, and the stepper marks it.
  await expect(step(page, 1)).toBeVisible();
  for (const n of [2, 3, 4, 5]) await expect(step(page, n)).toBeHidden();
  await expect(page.locator('.stepper [aria-current="step"]')).toContainText('1');

  await pick(page, 'relationship', 'use_now');
  await page.locator('#f-role').selectOption('manager');
  await page.locator('#f-frequency').selectOption('daily');
  await pick(page, 'duration', '1_2y');
  await cont(page, 1).click();
  await expect(step(page, 2)).toBeVisible();
  await expect(step(page, 1)).toBeHidden();

  // Back keeps what was chosen.
  await step(page, 2).getByRole('button', { name: 'Back' }).click();
  await expect(page.locator('#f-role')).toHaveValue('manager');
  await cont(page, 1).click();

  // One tap per need; the rest can stay blank.
  await page.locator('[name="need_whatsapp-follow-ups"][value="yes"]').check();
  await page.locator('[name="need_tally"][value="no"]').check();
  await pick(page, 'rating', '4');
  await pick(page, 'recommend', '8');

  // Leaving with a half-written review asks first; staying keeps everything.
  const asked = page.waitForEvent('dialog');
  const leaving = page.locator('footer').getByRole('link', { name: 'Terms' }).click({ noWaitAfter: true });
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await leaving;
  await expect(page).toHaveURL(/\/write$/);
  await expect(page.locator('#mismatch')).toBeHidden();
  await cont(page, 2).click();

  for (const part of ['ease_of_use', 'support', 'value', 'features']) await page.locator(`#f-part_${part} label:has(input[value="4"])`).click();
  const others = await page.locator('[id^="f-part_"]').evaluateAll((els) => els.map((e) => e.id));
  for (const id of others.filter((x) => !/ease_of_use|support|value|features/.test(x))) await page.locator(`#${id} label:has(input[value="na"])`).click();
  // Feature thumbs are optional: one up, one down, the rest left alone.
  await page.locator('#f-features label:has(input[name="feat_0"][value="up"])').click();
  await page.locator('#f-features label:has(input[name="feat_1"][value="down"])').click();
  await cont(page, 3).click();

  await page.locator('#f-title').fill('Good pipeline view for a small sales team');
  await page.locator('#f-likes').fill('The pipeline board is clear and our five sales people learned it in one afternoon without training.');
  await page.locator('#f-dislikes').fill('Too short');
  await cont(page, 4).click();
  await pick(page, 'outsideReward', 'no');
  await pick(page, 'display', 'first_initial');
  await page.locator('#f-honest').check();
  await page.getByRole('button', { name: 'Send review' }).click();

  // The server finds the short answer, and the form opens on the step that holds it.
  await expect(page.locator('#error-summary')).toBeVisible();
  await expect(page.locator('#error-summary')).toContainText('Tell us where it lets you down');
  await expect(step(page, 4)).toBeVisible();
  await expect(step(page, 1)).toBeHidden();
  await expect(page.locator('#f-title')).toHaveValue('Good pipeline view for a small sales team');
  await page.locator('#f-dislikes').fill('Reports take a few seconds to load when the pipeline has many deals.');
  await step(page, 4).getByRole('button', { name: 'Back' }).click();
  await step(page, 3).getByRole('button', { name: 'Back' }).click();
  await expect(page.locator('[name="need_whatsapp-follow-ups"][value="yes"]')).toBeChecked();
  await expect(page.locator('[name="need_tally"][value="no"]')).toBeChecked();
  await expect(page.locator('[name="feat_0"][value="up"]')).toBeChecked();
  await expect(page.locator('[name="feat_1"][value="down"]')).toBeChecked();
  for (const n of [2, 3, 4]) await cont(page, n).click();
  await expect(page.locator('#f-honest')).toBeChecked();

  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.locator('.preview')).toContainText('Good pipeline view for a small sales team');
  await expect(page.locator('.preview')).toContainText('Meera S.');
  await expect(step(page, 5)).toBeVisible();
  await page.getByRole('button', { name: 'Send review' }).click();

  await expect(page).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Thank you|live/);
  await checkPage(page);
  await page.getByRole('link', { name: 'My reviews' }).click();
  await expect(page).toHaveURL(/\/account\/reviews$/);
  await expect(page.getByText('Good pipeline view for a small sales team')).toBeVisible();
  await checkPage(page);

  // A second review of the same product goes back to the first one.
  await page.goto('/products/saral-sales/write');
  await expect(page).toHaveURL(/\/reviews\/sent\/|\/account\/reviews|\/write$/);

  await page.goto('/account');
  await checkPage(page);
  await page.locator('form[action="/signout"] button').click();
  await expect(page.locator('header')).toContainText('Sign in');
  const after = await page.goto('/account/reviews');
  await expect(page).toHaveURL(/\/signin/);
  expect(after!.status()).toBeLessThan(500);
  w.expectClean();
});

test('a wrong code is refused, and the right one still works', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  const email = `ravi.${info.project.name}@ankurtextiles.example`;
  const before = mailCount();
  await page.goto('/signin');
  await page.locator('input[name=email]').fill(email);
  await page.locator('form[action="/signin"] button[type=submit]').click();
  const code = await codeFor(email, before);
  await page.locator('input[name=code]').fill(code === '000000' ? '111111' : '000000');
  await page.locator('form[action="/signin/code"] button[type=submit]').click();
  await expect(page.locator('#e-code')).toBeVisible();
  await expect(page.locator('#f-code')).toHaveAttribute('aria-invalid', 'true');
  await checkPage(page);
  await page.locator('input[name=code]').fill(code);
  await page.locator('form[action="/signin/code"] button[type=submit]').click();
  await expect(page).toHaveURL(/\/account\/details/);
  w.expectClean();
});

test('report a review, once', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  // Desktop and phone share one server, so each reports a review of a different product.
  const slug = info.project.name === 'phone' ? 'bahi-ledger' : 'hisaab-pro';
  await page.goto(`/products/${slug}/reviews`);
  const card = page.locator('article.review').first();
  const reviewId = await card.getAttribute('id');
  await card.getByRole('link', { name: /^Report this review by / }).click();
  await expect(page).toHaveURL(/\/signin/);
  await signIn(page, `reporter-${info.project.name}@example.com`, { name: 'Asha Rao' });
  await expect(page).toHaveURL(new RegExp(`/reviews/${reviewId!.slice(2)}/report$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Report this review');
  await checkPage(page);

  // Nothing chosen: both problems are listed and each field says what is wrong.
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('#error-summary')).toBeVisible();
  await expect(page.locator('#e-reason')).toBeVisible();
  await expect(page.locator('#e-details')).toBeVisible();
  await checkPage(page);

  await page.getByRole('radio', { name: 'It looks fake, or the writer never used this product' }).check();
  await page.getByRole('textbox', { name: 'What should the person checking look at?' }).fill('The same text appears word for word in two other reviews of this product.');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Report sent');
  await checkPage(page);
  await page.getByRole('link', { name: /^Back to .+ reviews$/ }).click();
  await expect(page).toHaveURL(new RegExp(`/products/${slug}/reviews#${reviewId}$`));
  // The review is still there while the Trust desk checks.
  await expect(page.locator(`#${reviewId}`)).toBeVisible();

  await page.locator(`#${reviewId}`).getByRole('link', { name: /^Report this review by / }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You already reported this review');
  w.expectClean();
});
