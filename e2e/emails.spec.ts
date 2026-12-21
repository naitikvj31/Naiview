import { expect, test } from '@playwright/test';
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
  address: 'NaiView, Example Street, Pune 411001, India',
});

for (const key of Object.keys(EMAILS) as EmailKey[]) {
  test(`email ${key} reads well on this screen, with images off and in dark mode`, async ({ page, baseURL }) => {
    const t = EMAILS[key];
    const c = ctx(baseURL!);
    const mail = renderEmail((t.build as (v: unknown, x: EmailContext) => EmailSpec)(t.sample, c), c);
    const width = page.viewportSize()!.width;

    // Images on: the logo is served by the site.
    await page.setContent(mail.html, { waitUntil: 'load' });
    expect(await page.locator('img').first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

    // Images off, as many inboxes start: nothing depends on the logo.
    await page.route('**/*.png', (r) => r.abort());
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setContent(mail.html, { waitUntil: 'load' });

      // No sideways scrolling, and the card uses the screen well.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const card = await page.locator('.nv-cardpad').boundingBox();
      expect(card!.width).toBeLessThanOrEqual(600);
      if (width < 600) expect(card!.width).toBeGreaterThanOrEqual(width - 24);

      await expect(page.locator('h1')).toBeVisible();
      await expect(page.getByText('NaiView', { exact: true }).first()).toBeVisible();

      // Buttons are easy to tap.
      for (const b of await page.locator('a.nv-btn-a, a.nv-btn2').all()) {
        const box = await b.boundingBox();
        if (box) expect(box.height).toBeGreaterThanOrEqual(40);
      }

      // Dark mode really switches, where the inbox keeps the style block.
      const bg = await page.evaluate(() => getComputedStyle(document.querySelector('.nv-cardpad')!).backgroundColor);
      expect(bg).toBe(scheme === 'dark' ? 'rgb(22, 27, 38)' : 'rgb(255, 255, 255)');
    }
  });
}
