import { expect, type Page, test } from '@playwright/test';
import { hasHindi, specOf } from '../src/views/email/hi';
import { type EmailContext, type EmailSpec, renderEmail } from '../src/views/email/layout';
import { EMAILS, type EmailKey } from '../src/views/email/templates';

/**
 * Every designed email, opened in Chrome the way an inbox shows it: on this project's screen size, with images on and
 * off, in light and dark mode.
 */
const ctx = (base: string): EmailContext => ({
  siteUrl: 'https://naiview.com',
  adminUrl: 'https://admin.naiview.com',
  logoUrl: `${base}/brand/email-logo.png`,
  address: 'NaiView, Example Street, India',
});

// One window for all of them: each email replaces the whole page, so nothing carries over.
let page: Page;
test.beforeAll(async ({ browser }, info) => {
  page = await browser.newPage();
  expect(page.viewportSize()).toEqual(info.project.use.viewport);
});
test.afterAll(() => page.close());

for (const key of Object.keys(EMAILS) as EmailKey[]) {
  test(`email ${key} reads well on this screen, with images off and in dark mode`, async ({ baseURL }) => {
    const t = EMAILS[key];
    const c = ctx(baseURL!);
    const mail = renderEmail((t.build as (v: unknown, x: EmailContext) => EmailSpec)(t.sample, c), c);
    const width = page.viewportSize()!.width;

    // Images on: the logo is served by the site.
    await page.unrouteAll();
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setContent(mail.html, { waitUntil: 'load' });
    expect(await page.locator('img').first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

    // Images off, as many inboxes start: nothing depends on the logo.
    await page.route('**/*.png', (r) => r.abort());
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setContent(mail.html, { waitUntil: 'load' });

      // No sideways scrolling; the text column stays a readable width and uses a phone screen well.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const column = await page.locator('.nv-main').boundingBox();
      expect(column!.width).toBeLessThanOrEqual(560);
      if (width < 600) expect(column!.width).toBeGreaterThanOrEqual(width - 40);

      await expect(page.locator('h1')).toBeVisible();
      await expect(page.getByText('NaiView', { exact: true }).first()).toBeVisible();

      // Buttons are easy to tap.
      for (const b of await page.locator('a.nv-btn-a, a.nv-btn2').all()) {
        const box = await b.boundingBox();
        if (box) expect(box.height).toBeGreaterThanOrEqual(40);
      }

      // Dark mode really switches, background and text both, where the inbox keeps the style block.
      const [bg, ink] = await page.evaluate(() => [
        getComputedStyle(document.querySelector('.nv-page')!).backgroundColor,
        getComputedStyle(document.querySelector('h1')!).color,
      ]);
      expect(bg).toBe(scheme === 'dark' ? 'rgb(12, 17, 29)' : 'rgb(255, 255, 255)');
      expect(ink).toBe(scheme === 'dark' ? 'rgb(245, 245, 246)' : 'rgb(16, 24, 40)');
      // Star ratings switch too, or a dark inbox shows them in light-mode orange.
      const star = page.locator('.nv-star');
      if (await star.count()) await expect(star.first()).toHaveCSS('color', scheme === 'dark' ? 'rgb(253, 176, 34)' : 'rgb(181, 71, 8)');
    }
  });
}

/**
 * The Hindi ones share the layout, so one test a group is enough: longer words, wider letters and their own font are what
 * could push a line or a button off the screen.
 */
const hindi = (Object.keys(EMAILS) as EmailKey[]).filter(hasHindi);
for (const group of new Set(hindi.map((k) => EMAILS[k].group))) {
  test(`Hindi emails of group ${group} fit this screen`, async ({ baseURL }) => {
    const width = page.viewportSize()!.width;
    await page.unrouteAll();
    await page.route('**/*.png', (r) => r.abort());
    await page.emulateMedia({ colorScheme: 'light' });
    for (const key of hindi.filter((k) => EMAILS[k].group === group)) {
      const c = ctx(baseURL!);
      await page.setContent(renderEmail(specOf(key, () => EMAILS[key].sample, c, 'hi'), c).html, { waitUntil: 'load' });
      const seen = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        wide: document.documentElement.scrollWidth,
        column: document.querySelector('.nv-main')!.getBoundingClientRect().width,
        heading: document.querySelector('h1')!.getBoundingClientRect().height,
        spaced: getComputedStyle(document.querySelector('h1')!).letterSpacing,
        buttons: [...document.querySelectorAll('a.nv-btn-a, a.nv-btn2')].map((b) => b.getBoundingClientRect().height),
      }));
      expect(seen.lang, key).toBe('hi');
      expect(seen.wide, key).toBeLessThanOrEqual(width);
      expect(seen.column, key).toBeLessThanOrEqual(560);
      if (width < 600) expect(seen.column, key).toBeGreaterThanOrEqual(width - 40);
      expect(seen.heading, key).toBeGreaterThan(0);
      expect(seen.spaced, key).toBe('normal');
      for (const height of seen.buttons) expect(height, key).toBeGreaterThanOrEqual(40);
    }
  });
}
