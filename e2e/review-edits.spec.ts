/** K09: a writer edits a live review; the desk checks the edit while the old version stays up; then buyers see it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, signIn, watch, writeReview } from './helpers';

test('edit a live review: the desk checks it, then buyers see the new version', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const w = watch(page);
  const mod = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const wm = watch(mod);
  await asNewVisitor(page, info);
  await signIn(page, `ira.${info.project.name}@ankurtextiles.example`, { name: 'Ira Sen' });
  await writeReview(page, 'neev-crm', 'A first CRM that fits one person');
  await page.getByRole('button', { name: /^Send review/ }).click();
  await expect(page).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);
  const ref = (await page.locator('.ref').textContent())!.trim();

  await joinDesk(mod, 'Ravi Menon', 'ravi@naiview.com');
  const take = async (heading: string) => {
    await mod.goto(`${DESK}/reviews`);
    await mod.getByRole('row').filter({ hasText: ref }).getByRole('button', { name: /^Take/ }).click();
    await expect(mod.getByRole('heading', { level: 1 })).toHaveText(heading);
  };
  await take(`Review ${ref}`);
  await mod.getByLabel(/^Publish/).check();
  await mod.getByRole('button', { name: 'Continue' }).click();
  await expect(mod).toHaveURL(new RegExp(`${DESK}/reviews\\?done=publish`));

  await page.goto('/account/reviews');
  await page.getByRole('link', { name: 'Edit your Neev CRM review' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit your Neev CRM review');
  const offered = page.locator('[data-show-if]');
  await expect(offered).toBeHidden();
  await page.getByLabel('Why are you editing?').selectOption('asked');
  await expect(offered).toBeVisible();
  await page.getByLabel('Why are you editing?').selectOption('changed');
  await expect(offered).toBeHidden();
  await checkPage(page);
  await page.locator('#f-rating label:has(input[value="5"])').click();
  await page.locator('#f-likes').fill('Leads from WhatsApp land in one list, and since the January update the app works without a signal too.');
  await page.getByRole('button', { name: 'Send edit' }).click();
  await expect(page).toHaveURL(/\/edit\?sent=in_review$/);
  await expect(page.getByRole('status').filter({ hasText: 'Your edit is in' })).toBeVisible();
  await expect(page.locator('.versions')).toContainText('Being checked');
  await checkPage(page);

  // The old version stays up while the edit waits.
  await page.goto('/products/neev-crm/reviews?sort=recent');
  await expect(page.locator('.review', { hasText: 'A first CRM that fits one person' })).not.toContainText('works without a signal');

  await take(`Edit to review ${ref}`);
  await expect(mod.getByRole('table')).toContainText('works without a signal');
  await checkPage(mod);
  await mod.getByRole('button', { name: 'Publish the edit' }).click();
  await expect(mod).toHaveURL(new RegExp(`${DESK}/reviews\\?done=edit_live`));
  await expect(mod.getByRole('status')).toContainText(`The edit to ${ref} is live.`);

  // A browser keeps a public page for a minute; a reload asks again, as a person would.
  await page.goto('/products/neev-crm/reviews?sort=recent');
  await page.reload();
  const card = page.locator('.review', { hasText: 'A first CRM that fits one person' });
  await expect(card).toContainText('works without a signal');
  await expect(card).toContainText(/Edited \d{1,2} [A-Z][a-z]{2} 20\d\d/);
  await page.goto('/account/reviews');
  await page.getByRole('link', { name: 'Edit your Neev CRM review' }).click();
  await expect(page.locator('.versions li').first()).toContainText('Version 2 · 5 stars');
  await expect(page.locator('.versions li').first()).toContainText('Live');
  await checkPage(page);
  w.expectClean();
  wm.expectClean();
});
