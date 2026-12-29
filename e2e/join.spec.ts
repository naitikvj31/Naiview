/** Join NaiView (J01): pick a role from sign-in and reach its way in. */
import { expect, test } from '@playwright/test';
import { checkPage, watch } from './helpers';

test('sign-in leads to the roles, and each built role has a way in', async ({ page }) => {
  const w = watch(page);
  await page.goto('/signin');
  await page.getByRole('link', { name: 'See how each role joins' }).click();
  await expect(page).toHaveURL(/\/join$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join NaiView');
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText(['Buyer or reviewer', 'Business owner or marketer', 'Agency', 'Developer', 'NaiView team', 'Sign-in at a glance']);
  await expect(page.locator('table tbody tr')).toHaveCount(4);
  await checkPage(page);

  await page.getByRole('link', { name: 'Join as a reviewer' }).click();
  await expect(page).toHaveURL(/\/signin\?as=member$/);
  await page.goBack();
  await page.getByRole('link', { name: 'Claim your business' }).click();
  await expect(page).toHaveURL(/\/business\/claim$/);
  await page.goBack();
  await page.getByRole('link', { name: 'Set up your agency' }).click();
  await expect(page).toHaveURL(/\/signin\?.*agency/);
  await page.goBack();
  await page.getByRole('link', { name: 'Read the API guide' }).click();
  await expect(page).toHaveURL(/\/developers$/);
  w.expectClean();
});
