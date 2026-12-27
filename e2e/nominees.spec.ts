/** Name a nominee from the privacy page (B07), and the nominee says no from the email's link. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

test('name a nominee, then they say no from the email', async ({ page }, info) => {
  const w = watch(page);
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const nominee = `kabir.${tag}@nominee.example`;
  await asNewVisitor(page, info);
  await signIn(page, `aarav.${tag}@nominee.example`, { name: 'Aarav Shah' });
  await page.goto('/account/privacy');
  const card = page.getByRole('region', { name: 'Your nominee' });
  await card.getByRole('button', { name: 'Name nominee' }).click();
  await expect(page.locator('#error-summary')).toContainText('Enter their full name.');
  await checkPage(page);

  const before = mailCount();
  await page.getByLabel('Their full name').fill('Kabir Mehta');
  await page.getByLabel('Their email').fill(nominee);
  await page.getByRole('button', { name: 'Name nominee' }).click();
  await expect(page.getByRole('status')).toContainText('Nominee saved. We’ve emailed them to say so.');
  await expect(page.getByRole('region', { name: 'Your nominee' })).toContainText('Kabir Mehta');
  await checkPage(page);

  const mail = await mailOf(nominee, 'B07', before);
  const link = /http\S+\/privacy\/nominee\/decline\?t=[0-9a-f.-]+/.exec(mail.text)![0];
  await page.goto(new URL(link).pathname + new URL(link).search);
  await expect(page.getByRole('heading', { name: 'Stop being a nominee?' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'I don’t want to be a nominee' }).click();
  await expect(page.getByRole('heading', { name: 'You’re not their nominee' })).toBeVisible();

  await page.goto('/account/privacy');
  await expect(page.getByRole('region', { name: 'Your nominee' }).getByRole('button', { name: 'Name nominee' })).toBeVisible();
  w.expectClean();
});
