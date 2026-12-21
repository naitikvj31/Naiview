/** Proof of use and the review desk, seen from both sides: the reviewer's screens and the moderator's (A03, A04, B06, C06, C07, C20). */
import { expect, type Page, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, signIn, watch, writeReview } from './helpers';

const PDF = {
  name: 'saral-invoice.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'),
};

/** A photo over 1 MB, drawn by the browser itself: noise doesn't compress. */
async function bigPhoto(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 2000;
    const ctx = canvas.getContext('2d')!;
    const tile = ctx.createImageData(300, 200);
    for (let i = 0; i < tile.data.length; i++) tile.data[i] = i % 4 === 3 ? 255 : Math.random() * 255;
    for (let x = 0; x < 3000; x += 300) for (let y = 0; y < 2000; y += 200) ctx.putImageData(tile, x, y);
    return canvas.toDataURL('image/jpeg', 0.9);
  });
  return Buffer.from(url.split(',')[1]!, 'base64');
}

/** The file as the moderator's own browser gets it. */
const openFile = (desk: Page, path: string) =>
  desk.evaluate(async (at) => {
    const res = await fetch(at);
    return { status: res.status, type: res.headers.get('content-type'), text: await res.text() };
  }, path);

const refOf = async (page: Page) => (await page.locator('.ref').textContent())!.trim();

async function send(page: Page): Promise<string> {
  await page.getByRole('button', { name: /^Send (review|it again)/ }).click();
  await expect(page).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);
  return refOf(page);
}

async function takeReview(desk: Page, ref: string) {
  await desk.goto(`${DESK}/reviews`);
  await desk.getByRole('row').filter({ hasText: ref }).getByRole('button', { name: 'Take' }).click();
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText(`Review ${ref}`);
}

test('a review with proof, a needed change, and an appeal, from both sides', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const w = watch(page);
  const context = () => browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' });
  const [mod, senior] = [await (await context()).newPage(), await (await context()).newPage()];
  const [wm, ws] = [watch(mod), watch(senior)];
  await asNewVisitor(page, info);
  await signIn(page, `farah.${info.project.name}@ankurtextiles.example`, { name: 'Farah Khan' });

  // The picker says at once what it can't take, and shrinks a big photo before it is sent.
  await writeReview(page, 'saral-sales', 'Every deal has a next step now');
  const label = page.locator('[data-proof-label]');
  await page.locator('#f-proof').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.locator('#proof-error')).toContainText('We can open only PDF, JPG, PNG and WebP files.');
  await expect(label).toHaveText('Choose a file');
  const photo = await bigPhoto(page);
  expect(photo.length).toBeGreaterThan(1_000_000);
  await page.locator('#f-proof').setInputFiles({ name: 'screen.jpg', mimeType: 'image/jpeg', buffer: photo });
  await expect(label).toContainText('screen.jpg');
  expect(await page.locator('#f-proof').evaluate((el) => (el as HTMLInputElement).files![0]!.size)).toBeLessThan(photo.length);
  await expect(page.locator('#proof-error')).toBeHidden();
  await page.locator('#f-proof').setInputFiles(PDF);
  await expect(label).toContainText('saral-invoice.pdf');
  await checkPage(page);

  // Preview keeps the file; Remove takes it away and stays on this step; adding it again works.
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByText('File added.')).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('File added.')).toHaveCount(0);
  await expect(page.locator('#step-5')).toBeVisible();
  await page.locator('#f-proof').setInputFiles(PDF);
  const ref = await send(page);
  await expect(page.getByText('Your file is waiting for the moderator.')).toBeVisible();
  await checkPage(page);

  // The moderator joins, takes it, and has to look at the proof before deciding.
  await joinDesk(mod, 'Asha Nair', 'asha@naiview.com');
  await expect(mod.getByRole('row').filter({ hasText: ref })).toContainText('Proof attached');
  await checkPage(mod);
  await takeReview(mod, ref);
  await checkPage(mod);
  const file = (await mod.getByRole('link', { name: 'Open the file' }).getAttribute('href'))!;
  expect(await openFile(mod, file)).toEqual({ status: 200, type: 'application/pdf', text: PDF.buffer.toString() });
  await expect(mod.getByLabel('What to change')).toBeHidden();
  await expect(mod.getByLabel('Why not')).toBeHidden();
  await mod.getByLabel(/^Publish/).check();
  await mod.getByRole('button', { name: 'Continue' }).click();
  await expect(mod.locator('#error-summary')).toContainText('Open the proof and say if it shows they use Saral Sales.');
  await checkPage(mod);
  await mod.getByLabel('Yes, an invoice or receipt').check();
  await mod.getByRole('button', { name: 'Continue' }).click();
  await expect(mod).toHaveURL(new RegExp(`${DESK}/reviews\\?done=publish`));
  await expect(mod.getByRole('status')).toContainText(ref);
  await expect(mod.getByRole('row').filter({ hasText: ref })).toHaveCount(0);
  expect((await openFile(mod, file)).status).toBe(404);

  await page.reload();
  await expect(page.getByText('The file you added is deleted.')).toBeVisible();
  await checkPage(page);
  await page.goto('/products/saral-sales/reviews');
  await expect(page.locator('.review', { hasText: 'Every deal has a next step now' })).toContainText('Proof of use');

  // One change is needed: the moderator reads the email first, the reviewer changes only that.
  await writeReview(page, 'patang-crm', 'Ravi in accounts loves this');
  const second = await send(page);
  await takeReview(mod, second);
  await mod.getByLabel(/^Ask for a change/).check();
  await mod.getByLabel('What to change').selectOption('personal_info');
  await mod.getByLabel('Note to the reviewer').fill('Please take the name out of the title.');
  await mod.getByRole('button', { name: 'Continue' }).click();
  await expect(mod.locator('.mail-text')).toContainText('Please take the name out of the title.');
  await checkPage(mod);
  await mod.getByRole('button', { name: 'Send it and finish' }).click();
  await expect(mod).toHaveURL(new RegExp(`${DESK}/reviews\\?done=fix`));
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your review needs one change');
  await checkPage(page);
  await page.getByRole('link', { name: 'Change my review' }).click();
  await checkPage(page);
  await expect(page.getByText('Please take the name out of the title.')).toBeVisible();
  for (const n of [1, 2, 3]) if (await page.locator(`#step-${n}`).isVisible()) await page.locator(`#step-${n}`).getByRole('button', { name: 'Continue' }).click();
  await page.locator('#f-title').fill('Our accounts team loves this');
  await page.locator('#step-4').getByRole('button', { name: 'Continue' }).click();
  await page.locator('#f-honest').check();
  expect(await send(page)).toBe(second);

  // Not published, appealed with proof, and a senior who didn't decide it first puts it live.
  await takeReview(mod, second);
  await expect(mod.getByText('Asked for a change')).toBeVisible();
  await mod.getByLabel(/^Don’t publish/).check();
  await mod.getByLabel('Why not').selectOption('wrong_product');
  await mod.getByRole('button', { name: 'Continue' }).click();
  await mod.getByRole('button', { name: 'Send it and finish' }).click();
  await page.reload();
  await page.getByRole('link', { name: 'Ask us to look again' }).click();
  await checkPage(page);
  await page.locator('#f-body').fill('We pay for Patang CRM every month. The invoice is attached.');
  await page.locator('#f-proof').setInputFiles(PDF);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your appeal is in');
  await checkPage(page);
  await mod.goto(`${DESK}/reviews`);
  await expect(mod.getByRole('row').filter({ hasText: second })).toHaveCount(0);

  await joinDesk(senior, 'Dev Menon', 'dev@naiview.com');
  await takeReview(senior, second);
  await expect(senior.getByText('We pay for Patang CRM every month.')).toBeVisible();
  await checkPage(senior);
  await senior.getByLabel(/^Publish/).check();
  await senior.getByLabel('Yes, an invoice or receipt').check();
  await senior.getByLabel('Your answer to the writer').fill('Your invoice shows you use Patang CRM. Sorry about the wait.');
  await senior.getByRole('button', { name: 'Continue' }).click();
  await checkPage(senior);
  await senior.getByRole('button', { name: 'Send it and finish' }).click();
  await expect(senior.getByRole('row').filter({ hasText: second })).toHaveCount(0);
  await page.goto('/products/patang-crm/reviews');
  await expect(page.locator('.review', { hasText: 'Our accounts team loves this' })).toContainText('Proof of use');

  w.expectClean();
  wm.expectClean();
  ws.expectClean();
});
