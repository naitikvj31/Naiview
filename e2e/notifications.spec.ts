/** Notifications (R05): a sign-in from a new browser shows under Your account, and Mark all as read clears the New marks. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

test('a new sign-in shows in notifications, and marking all as read clears it', async ({ page, browser }, info) => {
  const w = watch(page);
  const email = `ishita.${info.project.name}@lotusretail.example`;
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Ishita Ghosh' });

  const phone = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  await signIn(phone, email);

  const link = page.getByRole('link', { name: 'Notifications, 1 new' });
  // The sign-in's news is written just after that page is sent.
  await expect(async () => {
    await page.goto('/account');
    await expect(link).toBeVisible({ timeout: 1000 });
  }).toPass();
  await link.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Notifications');
  await expect(page.getByRole('link', { name: /^New sign-in from .+, / })).toBeVisible();
  await expect(page.getByText('New', { exact: true })).toHaveCount(1);
  await checkPage(page);

  await page.getByRole('link', { name: 'Reviews', exact: true }).click();
  await expect(page.getByText('Nothing here yet.')).toBeVisible();
  await page.getByRole('link', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.getByRole('status')).toContainText('All marked as read.');
  await expect(page.getByText('New', { exact: true })).toHaveCount(0);
  await checkPage(page);
  w.expectClean();
});
