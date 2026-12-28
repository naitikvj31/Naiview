/** G05 SEO console and A06 email templates, in a real browser: an admin reads both. */
import { expect, test } from '@playwright/test';
import { checkPage, joinDesk, watch } from './helpers';

test('an admin reads the SEO console and the email templates', async ({ page }, info) => {
  const w = watch(page);
  await joinDesk(page, 'Mira Shah', 'mira@naiview.com', '/');
  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'SEO console' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SEO console');
  await expect(page.getByRole('heading', { name: 'Page types' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Product reviews' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Redirects (301)' })).toBeVisible();
  await expect(page.getByText('Google Search Console, which isn’t connected yet')).toBeVisible();
  await checkPage(page);
  await page.getByRole('link', { name: 'Check again now' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SEO console');

  const old = `/old-guide-${info.project.name}`;
  await page.getByRole('button', { name: 'Add redirect' }).click();
  await expect(page.getByText('Enter the old address on NaiView.').first()).toBeVisible();
  await checkPage(page);
  await page.getByLabel('From', { exact: true }).fill(old);
  await page.getByLabel('To', { exact: true }).fill('/help');
  await page.getByRole('button', { name: 'Add redirect' }).click();
  await expect(page.getByRole('status')).toContainText('Redirect added.');
  await expect(page.getByRole('button', { name: `Remove the redirect from ${old}` })).toBeVisible();
  await checkPage(page);

  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Email templates' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Email templates');
  await checkPage(page);
  await page.getByRole('link', { name: 'J. Support cases' }).click();
  await page.getByRole('link', { name: /^J01 / }).click();
  await expect(page.getByRole('heading', { level: 2 })).toContainText('Subject:');
  await checkPage(page);
  w.expectClean();
});
