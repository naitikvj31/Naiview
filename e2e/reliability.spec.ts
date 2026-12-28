/** Reliability (Q05): an admin finds what stopped, looks up a reference, tries events again and drops one with a note. */
import { expect, test } from '@playwright/test';
import { checkPage, joinDesk, watch } from './helpers';

test('an admin clears stopped events and looks up an error', async ({ page }, info) => {
  const clean = watch(page);
  await joinDesk(page, 'Charu Bedi', 'reliability@naiview.com', '/my-work');
  await expect(page.getByRole('main')).toContainText('3 events stopped');

  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Reliability' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reliability');
  await expect(page.getByRole('main')).toContainText('GET /products/:slug/reviews');
  await checkPage(page);

  await page.getByRole('textbox', { name: 'Reference' }).fill('NV-e2e7f3k1142a');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByRole('main')).toContainText('requestId e2e7f3k1142a');
  await checkPage(page);

  await page.getByRole('link', { name: 'Open stopped review.moved' }).click();
  await expect(page.getByText('1 event may send an email twice')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Try again/ })).toHaveCount(3);
  await checkPage(page);

  await page.getByText(/^Drop event/).first().click();
  await page.getByLabel('Why drop it?').first().fill('short');
  await page.getByRole('button', { name: /^Drop it/ }).first().click();
  await expect(page.getByRole('main')).toContainText('Say why in 10 to 300 characters.');
  await checkPage(page);
  await page.getByLabel('Why drop it?').first().fill('The review was deleted since');
  await page.getByRole('button', { name: /^Drop it/ }).first().click();
  await expect(page.getByText('Dropped. The audit log keeps your note.')).toBeVisible();

  // Without the tick only the safe one goes.
  await page.getByRole('button', { name: 'Try all again' }).click();
  await expect(page.getByText('Trying 1 event again.')).toBeVisible();
  await page.getByLabel('Also try those that may send an email twice').check();
  await page.getByRole('button', { name: 'Try all again' }).click();
  await expect(page.getByText('Trying 1 event again.')).toBeVisible();
  await page.goto(new URL('/reliability', page.url()).href);
  await expect(page.getByRole('main')).not.toContainText('review.moved');
  await checkPage(page);
  clean.expectClean();
});
