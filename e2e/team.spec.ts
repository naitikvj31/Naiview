/** Team (A05, O05): an admin adds a person, the person sets up passkeys, then the admin changes their roles and removes them. */
import { expect, test } from '@playwright/test';
import { checkPage, DESK, joinDesk, onboardAt } from './helpers';

test('an admin adds a person, changes their roles and removes their access', async ({ page, browser }, info) => {
  await joinDesk(page, 'Arjun Das', 'arjun@naiview.com', '/listings');
  const phone = info.project.name === 'phone';
  if (phone) await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Team' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Team');
  await expect(page.getByRole('cell', { name: 'Add staff, change roles and confirm each person’s access every quarter' })).toBeVisible();
  await checkPage(page);

  await page.getByRole('button', { name: 'Make a sign-in link' }).click();
  await expect(page.getByText('Enter their full name.').first()).toBeVisible();
  await page.getByLabel('Full name').fill('Rohan Gupta');
  await page.getByLabel('Work email').fill('rohan@gmail.com');
  await page.getByRole('checkbox', { name: /^Moderator/ }).check();
  await page.getByRole('button', { name: 'Make a sign-in link' }).click();
  await expect(page.getByText('Personal addresses can’t be used.').first()).toBeVisible();
  await page.getByLabel('Work email').fill('rohan@naiview.com');
  await page.getByRole('button', { name: 'Make a sign-in link' }).click();
  await expect(page.getByText('Sign-in link for Rohan Gupta')).toBeVisible();
  const link = await page.getByLabel('Link for Rohan Gupta').inputValue();
  await checkPage(page);

  const other = await browser.newContext(phone ? { viewport: page.viewportSize()!, isMobile: true, hasTouch: true } : {});
  const rohan = await other.newPage();
  await onboardAt(rohan, link, 'rohan@naiview.com', '/reviews');

  await page.goto(`${DESK}/team`);
  await expect(page.getByRole('row', { name: /Rohan Gupta/ })).toContainText('Active');
  await page.getByRole('link', { name: 'Manage Rohan Gupta' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rohan Gupta');
  await checkPage(page);
  await page.getByRole('checkbox', { name: /^Moderator/ }).uncheck();
  await page.getByRole('checkbox', { name: /^Support agent/ }).check();
  await page.getByRole('button', { name: 'Save roles' }).click();
  await expect(page.getByText('Roles saved.')).toBeVisible();

  await rohan.goto(`${DESK}/reviews`);
  await expect(rohan).not.toHaveURL(/\/reviews$/);

  await page.getByRole('button', { name: 'Remove access' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}/);
  await page.getByLabel('Remove Rohan Gupta’s access now').check();
  await page.getByRole('button', { name: 'Remove access' }).click();
  await expect(page.getByText('Access removed.')).toBeVisible();
  await expect(page.getByText('1 person left the team: Rohan Gupta.')).toBeVisible();
  await checkPage(page);

  await rohan.goto(`${DESK}/scam-reports`);
  await expect(rohan).toHaveURL(/\/signin/);
  await other.close();
});
