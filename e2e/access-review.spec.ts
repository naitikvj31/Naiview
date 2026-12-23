/** Quarterly access review (O05): an admin confirms a teammate still needs their roles. */
import { expect, test } from '@playwright/test';
import { checkPage, joinDesk, watch } from './helpers';

test('an admin confirms a teammate’s access for the quarter, but not their own', async ({ page, browser }, info) => {
  const phone = info.project.name === 'phone';
  const mate = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  await joinDesk(mate, 'Yash Verma', 'yash@naiview.com');

  const w = watch(page);
  await joinDesk(page, 'Ritu Saxena', 'ritu@naiview.com', '/');
  if (phone) await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Team' }).filter({ visible: true }).first().click();
  const review = page.getByRole('region', { name: 'Quarterly access review' });
  await expect(review).toContainText('People confirmed:');
  await checkPage(page);

  await page.getByRole('link', { name: 'Manage Ritu Saxena' }).click();
  await expect(page.getByText('This is you.')).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Manage Yash Verma' }).click();
  const card = page.getByRole('region', { name: 'Access review' });
  await expect(card).toContainText('Do they still need Moderator?');
  await card.getByRole('button', { name: 'They still need these roles' }).click();
  await expect(page.getByRole('status')).toHaveText('Confirmed for this quarter. It’s in the audit log.');
  await expect(page.getByRole('region', { name: 'Access review' })).toContainText('by Ritu Saxena');
  await checkPage(page);
  w.expectClean();
});
