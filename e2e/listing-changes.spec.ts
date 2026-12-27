/** G13: a business asks to move its product to another category; the desk refuses with a reason, and the business reads why. */
import { expect, test } from '@playwright/test';
import { checkPage, DESK, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

const OWNER = 'arvind@meghdoot.example';

test('a category change goes from the business to the desk and comes back with the reason', async ({ page, browser }, info) => {
  const phone = info.project.name === 'phone';
  const tag = `${info.project.name}${Date.now() % 1e7}`;

  const w = watch(page);
  await signIn(page, OWNER, { as: 'business' });
  await page.goto('/business/listings/meghdoot-crm/details');
  await page.getByRole('link', { name: 'Ask to change the name or category' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Change the name or category');
  await checkPage(page);
  await page.getByRole('combobox', { name: 'New category' }).selectOption({ label: 'Helpdesk software' });
  await page.getByLabel('Why change the category').fill(`Most teams now use our field app for support tickets, ${tag}.`);
  await page.getByRole('button', { name: 'Ask to change the category' }).click();
  await expect(page.getByRole('status')).toHaveText('Sent. We’ll email you when our team decides.');
  await expect(page.getByText('Category from CRM software to Helpdesk software')).toBeVisible();
  w.expectClean();

  const desk = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  await joinDesk(desk, 'Bharat Kulkarni', 'bharat@naiview.com', '/');
  if (phone) await desk.getByLabel('Desk menu').click();
  await desk.getByRole('link', { name: /Listing changes/ }).filter({ visible: true }).first().click();
  await expect(desk).toHaveURL(`${DESK}/listing-changes`);
  await desk.getByRole('link', { name: 'Category: CRM software to Helpdesk software' }).click();
  await expect(desk.getByRole('region', { name: 'The request' })).toContainText(tag);
  await checkPage(desk);
  await desk.getByLabel('Why not').fill('most of its reviews are about field sales, not support tickets');
  const before = mailCount();
  await desk.getByRole('button', { name: 'Refuse the change' }).click();
  await expect(desk.getByRole('status')).toHaveText('Refused. Nothing changed on the page, and we emailed the person who asked.');
  expect((await mailOf(OWNER, 'G13', before)).text).toContain('because most of its reviews are about field sales, not support tickets.');

  await page.goto('/business/listings/meghdoot-crm/change');
  await expect(page.getByText(/we didn’t change the category from CRM software to Helpdesk software, because most of its reviews are about field sales/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask to change the category' })).toBeVisible();
});
