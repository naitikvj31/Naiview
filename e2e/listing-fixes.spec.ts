/** Suggested fixes (K06): a buyer flags a wrong fact, the business says it's right, the desk checks the source and adds a note. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

const OWNER = 'arvind@meghdoot.example';

test('a suggested fix goes from buyer to business to desk, and the note shows until the business updates', async ({ page, browser }, info) => {
  const phone = info.project.name === 'phone';
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const feature = `Offline mode ${tag}`;
  const context = () => browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });

  const buyer = await (await context()).newPage();
  await asNewVisitor(buyer, info);
  await signIn(buyer, `kavya.${tag}@ankurtextiles.example`, { name: 'Kavya Nair' });
  await buyer.goto('/products/meghdoot-crm/reviews');
  await buyer.getByRole('link', { name: 'Suggest a fix' }).click();
  const form = buyer.getByRole('region', { name: 'Suggest a fix to a listing' });
  await expect(form.getByLabel('Product')).toHaveValue('meghdoot-crm');
  await form.getByLabel('What is wrong?').selectOption({ label: 'Features' });
  await form.getByLabel('What it should say').fill(feature);
  await form.getByLabel('Where you saw it').fill('https://meghdoot.example/features');
  const before = mailCount();
  await form.getByRole('button', { name: 'Send suggestion' }).click();
  await expect(buyer.getByRole('status')).toHaveText('Sent. The business has 7 days to fix it; then we check your source.');
  await checkPage(buyer);
  expect((await mailOf(OWNER, 'G11', before)).text).toContain(feature);

  const w = watch(page);
  await signIn(page, OWNER, { as: 'business' });
  await page.goto('/business/listings/meghdoot-crm');
  await page.getByRole('region', { name: 'Needs you' }).getByRole('link', { name: 'See fixes' }).click();
  await page.getByRole('link', { name: `Features: ${feature}` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('A buyer suggested a fix');
  await checkPage(page);
  await page.getByLabel('Why it’s right').fill('That was a beta for one customer; it is not part of any plan we sell.');
  await page.getByRole('button', { name: 'Tell NaiView it’s right' }).click();
  await expect(page.getByRole('status')).toHaveText('Sent. The desk checks the buyer’s source against your reason.');
  w.expectClean();

  const desk = await (await context()).newPage();
  await joinDesk(desk, 'Nandini Bhatt', 'nandini@naiview.com', '/');
  if (phone) await desk.getByLabel('Desk menu').click();
  await desk.getByRole('link', { name: /Listing fixes/ }).filter({ visible: true }).first().click();
  await expect(desk).toHaveURL(`${DESK}/listing-fixes`);
  await desk.getByRole('link', { name: `Features: ${feature}` }).click();
  await expect(desk.getByRole('region', { name: 'The suggestion' })).toContainText('not part of any plan we sell');
  await checkPage(desk);
  await desk.getByLabel('Our note for the product page').fill(`Features: ${feature}`);
  await desk.getByRole('button', { name: 'The suggestion is right' }).click();
  await expect(desk.getByRole('status')).toHaveText('Done. The note is on the product page within 15 minutes, and we emailed the business.');

  // Browsers keep a product page for a minute, so a new visitor reads it, as a new buyer would.
  const reader = await (await context()).newPage();
  await asNewVisitor(reader, info);
  await reader.goto('/products/meghdoot-crm/reviews');
  await expect(reader.getByRole('region', { name: 'Checked by NaiView' })).toContainText(`Features: ${feature}`);
  await checkPage(reader);

  await page.goto('/business/listings/meghdoot-crm/details');
  await page.getByRole('button', { name: 'Save changes' }).last().click();
  await expect(page.getByText('Saved. Your public page shows it within a minute.')).toBeVisible();
  const later = await (await context()).newPage();
  await asNewVisitor(later, info);
  await later.goto('/products/meghdoot-crm/reviews');
  await expect(later.getByRole('region', { name: 'Checked by NaiView' })).toHaveCount(0);
});
