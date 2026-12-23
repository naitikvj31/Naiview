/** Files on a support case (H02): a member attaches a screenshot, sees it on the case, and support opens it on the desk. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, signIn, watch } from './helpers';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 500 }, () => 7)]);

test('attach a file to a support case, and support opens it', async ({ page, browser }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await page.goto('/support/new');
  await signIn(page, `meher.${info.project.name}@ankurtextiles.example`, { name: 'Meher Gill' });
  if (!page.url().endsWith('/support/new')) await page.goto('/support/new');
  await page.getByLabel('My review', { exact: true }).check();
  await page.getByLabel('Subject').fill('My review shows under the wrong product');
  await page.getByLabel('What happened?').fill('The review I wrote shows under another product. A screenshot of the page is attached.');
  await page.getByLabel('Attach files').setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: PNG });
  await checkPage(page);
  await page.getByRole('button', { name: 'Send to support' }).click();
  const sent = page.getByRole('status').filter({ hasText: /Sent\. Your case is C-\d{6}\./ });
  await expect(sent).toBeVisible();
  const ref = /C-\d{6}/.exec((await sent.textContent())!)![0];
  await expect(page.getByText('PNG picture, 1 KB')).toBeVisible();
  await expect(page.getByText('screen.png')).toHaveCount(0);
  await checkPage(page);
  const mine = await page.request.get(new URL((await page.getByRole('link', { name: 'Open file 1' }).getAttribute('href'))!, page.url()).toString());
  expect(mine.status()).toBe(200);
  expect(mine.headers()['content-type']).toBe('image/png');
  w.expectClean();

  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const d = watch(desk);
  await joinDesk(desk, 'Gauri Nath', 'gauri@naiview.com', '/support');
  await desk.getByRole('link', { name: ref }).click();
  await expect(desk.getByRole('heading', { name: 'Files the customer sent' })).toBeVisible();
  await expect(desk.getByText('PNG picture, 1 KB')).toBeVisible();
  await checkPage(desk);
  // The desk host resolves only inside the browser, so the page itself fetches the file.
  const href = (await desk.getByRole('link', { name: 'Open file 1' }).getAttribute('href'))!;
  const file = await desk.evaluate(async (u) => {
    const r = await fetch(u);
    return { status: r.status, cache: r.headers.get('cache-control'), first: [...new Uint8Array(await r.arrayBuffer()).slice(0, 8)] };
  }, href);
  expect(file).toEqual({ status: 200, cache: 'private, no-store', first: [...PNG.subarray(0, 8)] });
  d.expectClean();
});
