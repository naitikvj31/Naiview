/** Security checks a browser can see: headers, cookies, redirects, script injection, forged forms. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, signIn } from './helpers';

const ORIGIN = 'http://localhost:8788';

test.describe('security', () => {
  test.skip(({ isMobile }) => isMobile, 'same server answers for every screen; run once');

  test('headers on public and private pages', async ({ request }) => {
    const pub = await request.get('/categories/crm');
    const h = pub.headers();
    const csp = h['content-security-policy']!;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(h['cross-origin-opener-policy']).toBe('same-origin');
    expect(h['set-cookie'], 'cacheable public pages never set cookies').toBeUndefined();
    expect(h['cache-control']).toContain('public');
    expect(h['x-powered-by']).toBeUndefined();

    const priv = await request.get('/signin');
    expect(priv.headers()['cache-control']).toContain('no-store');
  });

  test('session cookie flags, and sign-in never sends you off the site', async ({ page }, info) => {
    await asNewVisitor(page, info);
    for (const next of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)']) {
      await page.goto(`/signin?next=${encodeURIComponent(next)}`);
      await expect(page.locator('form[action="/signin"]')).toBeVisible();
    }
    await page.goto(`/signin?next=${encodeURIComponent('//evil.example/x')}`);
    await signIn(page, `tanvi.sec@ankurtextiles.example`, { name: 'Tanvi Rao' });
    expect(new URL(page.url()).host).toBe('localhost:8788');
    const session = (await page.context().cookies()).find((c) => /sid|session/i.test(c.name));
    expect(session, 'a session cookie exists').toBeTruthy();
    expect(session!.httpOnly).toBe(true);
    expect(session!.sameSite).toBe('Lax');
    expect(session!.expires - Date.now() / 1000).toBeLessThanOrEqual(400 * 86_400);
  });

  test('text from visitors is shown as text, never run', async ({ page }) => {
    let dialogs = 0;
    page.on('dialog', async (d) => { dialogs++; await d.dismiss(); });
    const nasty = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;
    await page.goto(`/search?q=${encodeURIComponent(nasty)}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.locator('img[src="x"]').count()).toBe(0);
    expect(await page.locator('script:not([src]):not([type="application/ld+json"])').count()).toBe(0);
    await page.goto(`/signin?next=${encodeURIComponent('/"><script>alert(3)</script>')}`);
    await page.goto(`/categories/crm?sort=${encodeURIComponent('<script>alert(4)</script>')}`);
    expect(dialogs).toBe(0);
  });

  test('forged and oversized form posts are refused', async ({ request }) => {
    // No CSRF cookie and token: refused even from our own origin.
    expect((await request.post('/signin', { form: { email: 'a@b.example' }, headers: { origin: ORIGIN } })).status()).toBe(403);
    // Another site's origin: refused.
    expect((await request.post('/signin', { form: { email: 'a@b.example' }, headers: { origin: 'https://evil.example' } })).status()).toBe(403);
    expect((await request.post('/privacy/choices', { form: { tags: 'off' }, headers: { origin: 'https://evil.example' } })).status()).toBe(403);
    // Bodies over 64 KB are refused before anything reads them.
    const big = 'x'.repeat(70 * 1024);
    expect((await request.post('/signin', { form: { email: big }, headers: { origin: ORIGIN } })).status()).toBe(413);
  });

  test('redirects take link IDs, never addresses', async ({ request }) => {
    expect((await request.get('/go?url=https://evil.example', { maxRedirects: 0 })).status()).toBe(400);
    expect((await request.get('/go/https%3A%2F%2Fevil.example', { maxRedirects: 0 })).status()).toBe(404);
    expect((await request.get('/go/lnk_NOPE99', { maxRedirects: 0 })).status()).toBe(404);
    const bot = await request.get('/go/lnk_PATNG1', { maxRedirects: 0, headers: { 'user-agent': 'Googlebot/2.1' } });
    expect(bot.status()).toBe(302);
    expect(bot.headers()['x-robots-tag']).toContain('noindex');
  });

  test('robots and crawler files are safe outside production', async ({ request }) => {
    expect(await (await request.get('/robots.txt')).text()).toContain('Disallow: /');
    const sec = await (await request.get('/.well-known/security.txt')).text();
    expect(sec).toMatch(/Contact:/);
    expect(sec).toMatch(/Expires:/);
  });
});
