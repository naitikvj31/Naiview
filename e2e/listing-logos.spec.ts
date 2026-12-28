/** A business picks a wide, heavy picture; the page makes it square and small, the desk approves it, and buyers see it. */
import { expect, test } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { checkPage, DESK, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

const crc = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const chunk = (name: string, data = Buffer.alloc(0)) => {
  const body = Buffer.concat([Buffer.from(name), data]);
  return Buffer.concat([u32(data.length), body, u32(crc(body))]);
};
/** 900 × 300: a violet block with an orange middle. */
function wideLogo(): Buffer {
  const row = (y: number) => Buffer.concat([Buffer.of(0), ...Array.from({ length: 900 }, (_, x) => (x > 300 && x < 600 && y > 60 && y < 240 ? Buffer.of(240, 120, 20) : Buffer.of(80, 40, 160)))]);
  return Buffer.concat([
    Buffer.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', Buffer.concat([u32(900), u32(300), Buffer.of(8, 2, 0, 0, 0)])),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 300 }, (_, y) => row(y))))),
    chunk('IEND'),
  ]);
}

test('a logo goes from the business to the desk to the product page, and back to initials', async ({ page, browser }, info) => {
  const phone = info.project.name === 'phone';
  const OWNER = 'arvind@meghdoot.example';
  const w = watch(page);
  await signIn(page, OWNER, { as: 'business' });
  await page.goto('/business/listings/meghdoot-crm/details');
  const card = page.getByRole('region', { name: 'Logo', exact: true });
  await expect(card).toContainText('Buyers see your initials until you add a logo.');

  await card.getByLabel('Add a logo').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await card.getByRole('button', { name: 'Send logo' }).click();
  await expect(page.locator('#e-logo')).toContainText('SVG included, aren’t accepted.');
  await checkPage(page);

  await card.getByLabel('Add a logo').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: wideLogo() });
  await expect(card.getByRole('img', { name: 'The logo as buyers would see it' })).toBeVisible();
  await card.getByRole('button', { name: 'Send logo' }).click();
  await expect(page.getByRole('status')).toHaveText('Logo sent. We’ll email you when our team has checked it.');
  await expect(card.getByRole('img', { name: 'New Meghdoot CRM logo' })).toHaveJSProperty('naturalWidth', 160);
  await checkPage(page);

  const desk = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  const w2 = watch(desk);
  await joinDesk(desk, 'Farida Contractor', 'logos@naiview.com', '/');
  if (phone) await desk.getByLabel('Desk menu').click();
  await desk.getByRole('link', { name: /Listing changes/ }).filter({ visible: true }).first().click();
  await desk.getByRole('link', { name: 'Logo for Meghdoot CRM' }).click();
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText('Logo for Meghdoot CRM');
  await expect(desk.getByRole('img', { name: 'New Meghdoot CRM logo' })).toHaveJSProperty('naturalWidth', 160);
  await checkPage(desk);
  const before = mailCount();
  await desk.getByRole('button', { name: 'Approve the logo' }).click();
  await expect(desk).toHaveURL(`${DESK}/listing-changes?done=approved`);
  expect((await mailOf(OWNER, 'G13', before)).subject).toBe('Your change to Meghdoot CRM is live');

  const buyer = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  const w3 = watch(buyer);
  await buyer.goto('/products/meghdoot-crm/reviews');
  const logo = buyer.getByRole('img', { name: 'Meghdoot CRM logo' });
  await expect(logo).toHaveJSProperty('naturalWidth', 160);
  expect(await logo.evaluate((i) => [i.clientWidth, i.clientHeight])).toEqual([74, 74]);
  const file = await buyer.request.get((await logo.getAttribute('src'))!);
  expect((await file.body()).length).toBeLessThan(6 * 1024);
  await checkPage(buyer);
  for (const path of ['/categories/crm', '/search?q=meghdoot']) {
    await buyer.goto(path);
    await buyer.getByRole('img', { name: 'Meghdoot CRM logo' }).first().scrollIntoViewIfNeeded();
    await expect(buyer.getByRole('img', { name: 'Meghdoot CRM logo' }).first()).toHaveJSProperty('naturalWidth', 160);
    await checkPage(buyer);
  }

  await page.goto('/business/listings/meghdoot-crm/details');
  await expect(card).toContainText('Buyers see this logo.');
  await card.getByRole('button', { name: 'Remove the logo' }).click();
  await expect(page.getByRole('status')).toHaveText('Logo removed. Buyers see your initials.');
  expect(await (await page.request.get('/products/meghdoot-crm/reviews')).text()).not.toContain('/logos/');
  for (const x of [w, w2, w3]) x.expectClean();
});
