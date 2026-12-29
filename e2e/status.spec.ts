/** NaiView status (Q03): a visitor sees all is working; an admin posts a problem, fixes it and writes the review. */
import { expect, test } from '@playwright/test';
import { checkPage, DESK, joinDesk, ORIGIN, watch } from './helpers';

test('a problem goes on the status page, gets fixed and gets a written review', async ({ page }) => {
  test.setTimeout(120_000);
  const w = watch(page);
  await page.goto('/status');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('NaiView status');
  await expect(page.getByRole('status').first()).toContainText('All systems working');
  await expect(page.getByRole('img', { name: 'Widgets, last 90 days: no problems' })).toBeVisible();
  await checkPage(page);
  // A browser that still calls India's zone Asia/Calcutta gets India from the list, not a second India.
  await page.context().addCookies([{ name: 'nv_tz', value: 'Asia/Calcutta', url: ORIGIN }]);
  await page.reload();
  await expect(page.getByLabel('Times in')).toHaveValue('Asia/Kolkata');
  await expect(page.getByLabel('Times in').locator('option', { hasText: /^India$/ })).toHaveCount(1);
  await page.context().clearCookies({ name: 'nv_tz' });

  await joinDesk(page, 'Kiran Joshi', 'kiran@naiview.com', '/');
  const menu = page.locator('summary[aria-label="Desk menu"]');
  if (await menu.isVisible()) await menu.click();
  await page.locator('a[href="/incidents"]:visible').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Status page');
  await checkPage(page);

  await page.getByRole('link', { name: 'Post a problem' }).click();
  await page.getByRole('button', { name: 'Post it' }).click();
  await expect(page.getByText('Choose at least one part of NaiView.').first()).toBeVisible();
  await page.getByLabel('What people see').fill('Widgets are slower than usual');
  await page.getByLabel('Widgets').check();
  await page.getByLabel('Slower than usual').check();
  await page.getByLabel('First update').fill('Widgets take 6 seconds to load. Reviews and sign-in work.');
  await checkPage(page);
  await page.getByRole('button', { name: 'Post it' }).click();
  await expect(page).toHaveURL(new RegExp(`^${DESK}/incidents/[0-9a-f-]{36}\\?done=posted$`));
  await expect(page.getByRole('status')).toContainText('It’s on the public status page now.');
  const incident = page.url().split('?')[0]!;

  await page.goto('/status');
  await expect(page.getByRole('status').first()).toContainText('Widgets are slower than usual');
  await expect(page.getByRole('region', { name: 'Widgets are slower than usual' })).toContainText('Looking into it');
  await page.goto('/help');
  await expect(page.getByText('Widgets are slower than usual')).toBeVisible();

  await page.goto(incident);
  await page.getByLabel('Fixed').check();
  await page.getByLabel('Update', { exact: true }).fill('Rolled back a database change. Widgets load at normal speed again.');
  await page.getByRole('button', { name: 'Post the update' }).click();
  await expect(page.getByRole('status')).toContainText('Marked fixed.');
  await page.getByLabel('What happened and what you changed').fill('Widgets were slow for a few minutes after a database change. Rolled back; changes now go to 5% of traffic first.');
  await page.getByRole('button', { name: 'Publish the review' }).click();
  await expect(page.getByRole('status')).toContainText('Review saved.');
  await checkPage(page);

  await page.goto('/status');
  await expect(page.getByRole('status').first()).toContainText('All systems working');
  await expect(page.getByRole('region', { name: 'Past incidents' })).toContainText('changes now go to 5% of traffic first');
  await page.getByText('Show as a table').click();
  await expect(page.locator('table.tbl tbody tr', { hasText: 'Widgets' })).toContainText('Slower than usual');
  await checkPage(page);
  w.expectClean();
});
