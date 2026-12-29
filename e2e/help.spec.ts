/** Help center (H01): a visitor finds an answer, says it didn't help, and support reads why on the desk. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, watch } from './helpers';

test('search help, read an article, say it didn’t help, and support marks it read', async ({ page, browser }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Help center' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('How can we help?');
  await checkPage(page);

  await page.getByRole('navigation', { name: 'Articles for' }).getByRole('link', { name: 'Businesses' }).click();
  await expect(page.getByRole('link', { name: 'Print a QR code that asks for reviews' })).toBeVisible();

  await page.getByLabel('Search help articles').fill('edit my review');
  await page.getByRole('button', { name: 'Search help' }).click();
  await page.getByRole('link', { name: 'Edit a review after it’s published' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit a review after it’s published');
  await expect(page.getByRole('listitem').filter({ hasText: 'up to 3 times in 30 days' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'My reviews' })).toBeVisible();
  await checkPage(page);

  await page.getByRole('button', { name: 'No' }).click();
  await expect(page.getByRole('heading', { name: /What went wrong/ })).toBeVisible();
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(page.getByText('Choose what went wrong.').first()).toBeVisible();
  await page.getByLabel('Didn’t solve it').check();
  const note = `No Edit button on ${info.project.name}`;
  await page.getByLabel(/Anything else/).fill(note);
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Thanks for telling us.' })).toBeVisible();
  await checkPage(page);
  w.expectClean();

  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  await joinDesk(desk, 'Nisha Rao', 'nisha@naiview.com', '/scam-reports');
  // Phones reach the desk's links through its menu.
  if (info.project.name === 'phone') await desk.getByLabel('Desk menu').click();
  await desk.getByRole('link', { name: /Help feedback/ }).filter({ visible: true }).first().click();
  const card = desk.getByRole('listitem').filter({ hasText: note });
  await expect(card.getByText('Didn’t solve it')).toBeVisible();
  await checkPage(desk);
  await card.getByRole('button', { name: 'Mark read' }).click();
  await expect(desk.getByRole('status').filter({ hasText: 'Marked read.' })).toBeVisible();
});
