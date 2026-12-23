/** Categories (Z08): an admin adds a category and renames it, and buyers can open its page. */
import { expect, test } from '@playwright/test';
import { checkPage, DESK, joinDesk } from './helpers';

test('an admin adds a category, fixes its words, and its page opens for buyers', async ({ page }, info) => {
  await joinDesk(page, 'Aditi Rao', 'aditi@naiview.com', '/');
  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Categories', exact: true }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Categories');
  await expect(page.getByRole('region', { name: 'All categories' })).toContainText('CRM software');
  await checkPage(page);

  const add = page.getByRole('region', { name: 'Add a category' });
  await add.getByRole('button', { name: 'Add category' }).click();
  await expect(page.locator('#error-summary')).toContainText('Name it in 3 to 40 characters');
  await checkPage(page);
  await page.getByLabel('Name', { exact: true }).fill('Fleet software');
  await page.getByLabel('Web address').fill('fleet-software');
  await page.getByLabel('Description').fill('Tools to track vehicles, drivers, fuel and deliveries for transport businesses.');
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByRole('status')).toContainText('Category added.');
  await expect(page.getByRole('region', { name: 'All categories' })).toContainText('/categories/fleet-software');

  await page.getByRole('link', { name: 'Edit Fleet software' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit Fleet software');
  await checkPage(page);
  await page.getByLabel('Name', { exact: true }).fill('Fleet management software');
  await page.getByLabel('In titles').fill('fleet management software');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toContainText('Saved.');
  await expect(page.getByRole('region', { name: 'All categories' })).toContainText('Fleet management software');

  await page.goto('/categories/fleet-software');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Best fleet management software in India');
  expect(page.url()).not.toContain(DESK);
});
