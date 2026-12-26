/** G01's choice: an owner sees it on their account, on until they turn it off, and the choice is kept. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

// Desktop and phone runs share one server, so each uses its own business.
const OWNER = { desktop: 'riya@patangcrm.example', phone: 'jatin@saralbooks.example' } as const;

test('an owner turns new review emails off and on again', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, OWNER[info.project.name as keyof typeof OWNER], { as: 'business' });
  await page.goto('/account#emails');
  const box = page.getByLabel('Email me about each new review of my business’s products');
  await expect(box).toBeChecked();
  await checkPage(page);
  await box.uncheck();
  await page.getByRole('button', { name: 'Save email choices' }).click();
  await expect(page.getByRole('status').first()).toBeVisible();
  await expect(box).not.toBeChecked();
  await box.check();
  await page.getByRole('button', { name: 'Save email choices' }).click();
  await expect(box).toBeChecked();
  w.expectClean();
});
