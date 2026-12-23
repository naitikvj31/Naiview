/** The desk's home and my work (O01, Z09): real counts, the next thing to do, and “Go to anything”. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, signIn, watch, writeReview } from './helpers';

test('the desk opens on its home, and “Go to anything” takes a review in one click', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  await asNewVisitor(page, info);
  await signIn(page, `kavya.${info.project.name}${Date.now() % 1e7}@lotusprints.example`, { name: 'Kavya Rao' });
  await writeReview(page, 'saral-books', 'GST returns are ready before the CA asks');
  await page.getByRole('button', { name: /^Send review/ }).click();
  await expect(page).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);
  const ref = (await page.locator('.ref').textContent())!.trim();

  const mod = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const w = watch(mod);
  await joinDesk(mod, 'Noor Hasan', 'noor@naiview.com', '/');
  const tiles = mod.locator('.desk-stats');
  await expect(tiles).toContainText('In queue');
  await expect(tiles).toContainText('Decided within 24 h');
  await expect(mod.getByRole('region', { name: 'Reviews written, last 14 days' })).toContainText('Busiest:');
  await expect(mod.getByRole('region', { name: 'On the desk now' })).toContainText('Noor Hasan');
  await mod.getByText('Show as a table').click();
  await expect(mod.getByRole('columnheader', { name: 'Reviews written' })).toBeVisible();
  await checkPage(mod);

  await mod.locator('.desk-head').getByRole('link', { name: /^My work/ }).click();
  await expect(mod).toHaveURL(`${DESK}/my-work`);
  await expect(mod.getByRole('heading', { level: 1 })).toHaveText('My work');
  await expect(mod.getByRole('region', { name: 'Next up' })).toContainText(/Review R-[0-9A-Z]{8} for/);
  await checkPage(mod);

  await mod.getByLabel('Reference, email or name').fill('R-');
  await mod.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(mod.getByText('Type at least 3 characters.')).toBeVisible();
  await mod.getByLabel('Reference, email or name').fill(ref.toLowerCase());
  await mod.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(mod.getByRole('status')).toContainText(`${ref} for Saral Books is in the queue.`);
  await mod.getByRole('button', { name: 'Take it' }).click();
  await expect(mod.getByRole('heading', { level: 1 })).toHaveText(`Review ${ref}`);
  await mod.getByLabel(/^Publish/).check();
  await mod.getByRole('button', { name: 'Continue' }).click();
  await expect(mod).toHaveURL(new RegExp(`${DESK}/reviews\\?done=publish`));

  await mod.goto(`${DESK}/`);
  await expect(tiles).toContainText('By you: 1');
  await expect(mod.getByRole('region', { name: 'On the desk now' })).toContainText('1 decided today');
  w.expectClean();
});
