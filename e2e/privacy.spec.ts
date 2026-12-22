/** Your data and privacy: take a copy of your data, and ask to delete the account, each after a fresh code from the inbox. */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { asNewVisitor, checkPage, codeFor, mailCount, mailOf, signIn, watch } from './helpers';

// A seeded reviewer with published reviews, so the page asks what happens to them.
const EMAIL = 'ananya@kirantraders.example';

test('download your data after confirming it’s you', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, EMAIL);
  await page.goto('/account');
  await page.getByRole('link', { name: 'Your data and privacy' }).first().click();
  await expect(page).toHaveURL(/\/account\/privacy$/);
  await checkPage(page);

  await page.locator('label:has(input[name=part][value=proofs])').click();
  let before = mailCount();
  await page.getByRole('button', { name: 'Request download' }).click();
  await expect(page).toHaveURL(/\/account\/privacy\/confirm\//);
  await checkPage(page);
  await expect(page.locator('.confirm-what')).toContainText('Download your data');
  const code = await codeFor(EMAIL, before, ['A23']);

  await page.locator('#f-code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Request download' }).click();
  await expect(page.locator('#e-code')).toContainText('4 tries left');

  before = mailCount();
  await page.locator('#f-code').fill(code);
  await page.getByRole('button', { name: 'Request download' }).click();
  await expect(page).toHaveURL(/done=copy/);
  await expect(page.locator('.alert-ok')).toContainText('We’re getting your copy ready');

  const ready = await mailOf(EMAIL, 'B02', before);
  const path = /\/account\/privacy\/copies\/[0-9a-f-]{36}/.exec(ready.text)?.[0];
  expect(path).toBeTruthy();
  await page.reload();
  const link = page.locator(`a[href="${path}"]`);
  await expect(link).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(file.suggestedFilename()).toMatch(/^naiview-data-\d{4}-\d{2}-\d{2}\.zip$/);
  const zip = readFileSync((await file.path())!);
  expect(zip.subarray(0, 2).toString()).toBe('PK');
  expect(zip.includes('reviews.json')).toBe(true);
  expect(zip.includes('proof-files')).toBe(false);
  w.expectClean();
});

test('ask to delete the account, then keep it', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, EMAIL);
  await page.goto('/account/privacy');

  // Keeping the reviews is the default; the typed word is not.
  await expect(page.locator('input[name=keep][value=keep]')).toBeChecked();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.locator('#error-summary')).toContainText('Type DELETE to confirm');
  await expect(page.locator('input[name=keep][value=keep]')).toBeChecked();
  await checkPage(page);

  await page.locator('#f-word').fill('delete');
  let before = mailCount();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page).toHaveURL(/\/account\/privacy\/confirm\//);
  await expect(page.locator('.confirm-what')).toContainText('Former member');
  await page.locator('#f-code').fill(await codeFor(EMAIL, before, ['A23']));
  before = mailCount();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page).toHaveURL(/done=delete/);
  await expect(page.locator('.alert-warn').first()).toContainText('Your account will be deleted on');
  await expect(page.locator('#delete')).toHaveCount(0);
  await checkPage(page);
  expect((await mailOf(EMAIL, 'B03', before)).text).toContain('Former member');

  // The account page warns too, and one tap keeps everything.
  await page.goto('/account');
  before = mailCount();
  await page.getByRole('button', { name: 'Keep my account' }).click();
  await expect(page).toHaveURL(/done=kept/);
  await expect(page.locator('.alert-ok')).toContainText('Your account is kept');
  await expect(page.getByRole('button', { name: 'Delete my account' })).toBeVisible();
  await mailOf(EMAIL, 'B05', before);
  w.expectClean();
});
