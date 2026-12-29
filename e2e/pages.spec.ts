/** Every public page on every screen: loads clean, passes the page checks, has good search tags, and links only to pages that work. */
import { expect, test } from '@playwright/test';
import { checkPage, ORIGIN, watch } from './helpers';

const PAGES: { path: string; status?: number; indexable?: boolean }[] = [
  { path: '/', indexable: true },
  { path: '/categories', indexable: true },
  { path: '/categories/crm', indexable: true },
  { path: '/categories/accounting' },
  { path: '/categories/crm?sort=reviews' },
  { path: '/categories/crm?need=tally&need=hindi' },
  { path: '/categories/crm/best-for/whatsapp-follow-ups', indexable: true },
  { path: '/categories/hr-payroll/best-for/pf-esi' },
  { path: '/search?q=tally' },
  { path: '/products/patang-crm/reviews', indexable: true },
  { path: '/products/patang-crm/alternatives', indexable: true },
  { path: '/products/patang-crm/pricing', indexable: true },
  { path: '/products/meghdoot-crm/pricing', indexable: true },
  { path: '/products/vetan-payroll/reviews' },
  { path: '/compare' },
  { path: '/compare/patang-crm-vs-saral-sales', indexable: true },
  { path: '/search?q=crm' },
  { path: '/write-a-review' },
  { path: '/signin' },
  { path: '/business' },
  { path: '/for-businesses', indexable: true },
  { path: '/business/claim' },
  { path: '/trust/how-we-check', indexable: true },
  { path: '/trust/guidelines', indexable: true },
  { path: '/trust/security', indexable: true },
  { path: '/trust/security/report', indexable: true },
  { path: '/trust/subprocessors', indexable: true },
  { path: '/trust/transparency' },
  { path: '/join', indexable: true },
  { path: '/privacy', indexable: true },
  { path: '/terms', indexable: true },
  { path: '/privacy/choices' },
  { path: '/go/lnk_SARAL1' },
  { path: '/products/no-such-product/reviews', status: 404 },
];

for (const p of PAGES) {
  test(`page ${p.path}`, async ({ page }) => {
    const w = watch(page);
    const res = await page.goto(p.path);
    expect(res!.status()).toBe(p.status ?? 200);
    await checkPage(page);

    const meta = await page.evaluate(() => ({
      title: document.title,
      description: document.querySelector('meta[name=description]')?.getAttribute('content') ?? '',
      robots: document.querySelector('meta[name=robots]')?.getAttribute('content') ?? '',
      canonical: document.querySelector('link[rel=canonical]')?.getAttribute('href') ?? '',
      ld: Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map((s) => s.textContent ?? ''),
    }));
    // Every page: a title that ends with the brand and fits in a search result.
    expect(meta.title).toMatch(/ \| NaiView$/);
    expect(meta.title.length, meta.title).toBeLessThanOrEqual(60);
    expect(meta.description.length, meta.description).toBeLessThanOrEqual(155);
    // Pages people share get a description for the link preview; error pages don't need one.
    if (!p.status) expect(meta.description.length, `${p.path} description`).toBeGreaterThanOrEqual(50);
    // Pages meant for Google: the full title and description rules.
    if (p.indexable) {
      expect(meta.title.length, meta.title).toBeGreaterThanOrEqual(30);
      expect(meta.description.length, meta.description).toBeGreaterThanOrEqual(70);
    }
    for (const block of meta.ld) expect(() => JSON.parse(block)).not.toThrow();
    if (p.indexable) {
      expect(meta.robots).not.toContain('noindex');
      expect(new URL(meta.canonical).origin).toBe(ORIGIN);
    }

    // The skip link is the first thing a keyboard reaches (sign-in puts the cursor in the email field instead, on purpose).
    const first = await page.evaluate(() => document.querySelector('a[href], button, input:not([type=hidden]), select, textarea')?.textContent?.trim());
    expect(first).toBe('Skip to content');
    if (!(await page.locator('[autofocus]').count())) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe('Skip to content');
    }
    w.expectClean();
  });
}

test('no broken links between pages', async ({ page, request, isMobile }) => {
  test.skip(isMobile, 'links are the same on every screen');
  test.setTimeout(120_000);
  const seen = new Set<string>();
  for (const p of PAGES.filter((x) => !x.status)) {
    await page.goto(p.path);
    const hrefs = await page.locator('a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
    for (const h of hrefs) seen.add(h.split('#')[0]!);
  }
  const broken: string[] = [];
  for (const href of [...seen].filter((h) => h && !h.startsWith('/go/'))) {
    const r = await request.get(href);
    if (r.status() >= 400) broken.push(`${r.status()} ${href}`);
  }
  expect(broken, broken.join('\n')).toEqual([]);
  expect(seen.size).toBeGreaterThan(40);
});

test('images that search engines and social sites fetch are there', async ({ page, request, isMobile }) => {
  test.skip(isMobile, 'same files on every screen');
  await page.goto('/products/patang-crm/reviews');
  const og = await page.locator('meta[property="og:image"]').getAttribute('content');
  const touch = await page.locator('link[rel=apple-touch-icon]').getAttribute('href');
  await page.goto('/'); // the Organization block, with the logo, is on the home page
  const logo = await page.evaluate(() => {
    for (const s of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
      const d = JSON.parse(s.textContent ?? '{}');
      for (const x of [d, ...(d['@graph'] ?? [])]) if (x.logo) return x.logo as string;
    }
    return null;
  });
  expect(await page.locator('meta[name="twitter:card"]').getAttribute('content')).toBe('summary_large_image');
  for (const url of [og!, touch!, logo!]) {
    expect(url, 'image address').toBeTruthy();
    const r = await request.get(url);
    expect(r.status(), url).toBe(200);
    expect(r.headers()['content-type'], url).toBe('image/png');
  }
});

test('the phone menu on business pages offers what the wide header does', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the menu shows on a phone only');
  const w = watch(page);
  await page.goto('/for-businesses');
  await page.locator('summary[aria-label="Menu"]').click();
  const menu = page.locator('.menu-panel');
  await expect(menu.getByRole('link', { name: 'Find your business' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Write a review' })).toHaveCount(0);
  await checkPage(page);
  w.expectClean();
});
