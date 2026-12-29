/** V03: a buyer with a work email says yes to sharing their company's interest, and only then do pricing pages count. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

test('a buyer shares their company’s interest, the pricing page counts it, and No stops it', async ({ page }, info) => {
  const w = watch(page);
  const seen: number[] = [];
  page.on('response', (r) => {
    if (new URL(r.url()).pathname === '/account/interest/seen') seen.push(r.status());
  });
  await asNewVisitor(page, info);
  await signIn(page, `rohan.${info.project.name}${Date.now() % 1e7}@kesarfoods.example`, { name: 'Rohan Bhalla' });

  // Nothing counts before a yes.
  await page.goto('/products/patang-crm/pricing');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Patang CRM pricing');
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);

  // Asked once, on My requests; the answer starts as No.
  await page.goto('/account/requests');
  const ask = page.getByRole('group', { name: 'Let businesses see that kesarfoods.example is interested in their product?' });
  await expect(ask).toBeVisible();
  await expect(page.getByLabel('No, keep it private')).toBeChecked();
  await checkPage(page);
  await page.getByLabel('Yes, share kesarfoods.example’s interest').check();
  await page.getByRole('button', { name: 'Save my choice' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved. You share your company’s interest.');
  await checkPage(page);

  const counted = page.waitForResponse((r) => new URL(r.url()).pathname === '/account/interest/seen');
  await page.goto('/products/patang-crm/pricing');
  expect((await counted).status()).toBe(204);
  await page.goto('/account/requests');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('My requests');
  await expect(ask).toHaveCount(0);

  // No deletes what was kept, and nothing more is sent.
  await page.goto('/account/interest');
  await page.getByLabel('No, keep it private').check();
  await page.getByRole('button', { name: 'Save my choice' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved. You don’t share anything, and we deleted what we had.');
  const before = seen.length;
  await page.goto('/products/patang-crm/alternatives');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Best Patang CRM alternatives');
  await page.waitForTimeout(500);
  expect(seen.length).toBe(before);
  await page.goto('/account/interest');
  await checkPage(page);
  w.expectClean();
});
