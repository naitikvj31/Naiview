/** Print kit (L03): designs with a QR code, Hindi, the wording check, and a sheet that prints on its own. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

test('print kit: QR designs, Hindi, wording check, and the print sheet', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, 'riya@patangcrm.example', { as: 'business' });
  await page.goto('/business/listings/patang-crm');
  await page.getByRole('link', { name: 'Print kit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Print kit' })).toBeVisible();
  await expect(page.getByRole('img', { name: /QR code for localhost:\d+\/w\/patang-crm/ }).first()).toBeVisible();
  await expect(page.getByLabel('Copy it into your invoice template')).toHaveValue(/Review us on NaiView: localhost:\d+\/w\/patang-crm$/);
  await checkPage(page);

  await page.getByRole('navigation', { name: 'Language' }).getByRole('link', { name: 'हिन्दी' }).click();
  await expect(page.getByText('Patang CRM इस्तेमाल किया?').first()).toBeVisible();

  await page.getByLabel('The line you want to print').fill('Loved it? Leave us 5 stars and get 10% off!');
  await page.getByRole('button', { name: 'Check wording' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Change 3 things before printing' })).toBeVisible();
  await expect(page).toHaveURL(/lang=hi/);
  await page.getByLabel('The line you want to print').fill('Tell other buyers honestly how we did.');
  await page.getByRole('button', { name: 'Check wording' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Looks good.' })).toBeVisible();

  await page.getByRole('link', { name: 'Print inserts' }).click();
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
  await expect(page.locator('.print-insert')).toHaveCount(10);
  await checkPage(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('heading', { level: 1 })).toBeHidden();
  await expect(page.locator('.hdr')).toBeHidden();
  await expect(page.locator('.print-insert').first()).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  w.expectClean();

  // The printed link, scanned by a customer who isn't signed in, ends at the review form after sign-in.
  const res = await page.request.get('/w/patang-crm', { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers().location).toBe('/products/patang-crm/write');
});
