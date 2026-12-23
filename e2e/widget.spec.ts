/** Reviews widget (S07): a business picks a layout, sees it, and the code works on its own website. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, ORIGIN, signIn, watch } from './helpers';

test('a business puts its NaiView reviews on its own website', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, 'riya@patangcrm.example', { as: 'business' });
  await page.goto('/business/listings/patang-crm');
  await page.getByRole('link', { name: 'Reviews widget' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Show your reviews on your website');
  const preview = page.getByRole('region', { name: 'Reviews of Patang CRM on NaiView' });
  await expect(preview.getByRole('listitem')).toHaveCount(6);
  await expect(preview.getByText(/^Overall \d\.\d from all \d+ reviews on NaiView$/)).toBeVisible();
  await checkPage(page);

  await page.getByLabel('Carousel').check();
  await page.getByLabel('4 stars and up').check();
  await page.getByRole('button', { name: 'Update preview' }).click();
  await expect(page).toHaveURL(/layout=carousel&min=4$/);
  await expect(preview.getByText(/^Showing 4–5 star reviews · Overall \d\.\d from all \d+ reviews on NaiView$/)).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Next' })).toBeVisible();
  const code = await page.locator('#code-widget').inputValue();
  expect(code).toBe(`<div data-naiview-product="patang-crm" data-layout="carousel" data-min="4"></div>\n<script async src="${ORIGIN}/widget/v1.js"></script>`);
  await checkPage(page);
  w.expectClean();

  // The same code on another company's own server, in the same browser: another origin, and NaiView's cookies stay home.
  const html = `<!doctype html><html lang="en"><title>Shop</title><h1>Our customers</h1>${code}`;
  const server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    // The test network header stands in for Cloudflare's; a real visitor's browser never sends it.
    await page.context().setExtraHTTPHeaders({});
    const shop = await page.context().newPage();
    const sent: string[] = [];
    shop.on('request', (r) => {
      if (r.url().startsWith(ORIGIN)) sent.push(r.headers().cookie ?? '');
    });
    await shop.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    const there = shop.getByRole('region', { name: 'Reviews of Patang CRM on NaiView' });
    await expect(there.getByRole('listitem').first()).toBeVisible();
    await expect(there.getByRole('link', { name: 'See all reviews' })).toHaveAttribute('href', `${ORIGIN}/products/patang-crm/reviews`);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.every((c) => c === '')).toBe(true);
  } finally {
    server.close();
  }
});
