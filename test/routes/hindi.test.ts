/** The buyer pages in Hindi under /hi: on, they are whole pages of their own; off, nobody can tell they were built. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { categories, listings, needs } from '../../src/modules/catalog/tables';
import { robotsTxt } from '../../src/modules/discovery';
import { englishPath, inLang } from '../../src/platform/lang';
import { known } from '../../src/platform/words';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

const PAGES = [
  '/',
  '/categories',
  '/categories/crm',
  '/categories/crm/best-for/whatsapp-follow-ups',
  '/products/patang-crm/reviews',
  '/products/patang-crm/alternatives',
  '/products/patang-crm/pricing',
  '/compare',
  '/compare/patang-crm-vs-saral-sales',
  '/search',
  '/search?q=crm',
];
const hi = (path: string) => (path === '/' ? '/hi' : `/hi${path}`);
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
const alternates = (html: string) => Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1]!, m[2]!]));
const hrefs = (html: string) => [...html.matchAll(/<a [^>]*?href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));

describe('with Hindi on', () => {
  let env: TestEnv;
  let b: Browser;
  const page = async (path: string) => {
    const res = await b.get(path);
    return { status: res.status, html: await res.text(), res };
  };
  beforeAll(async () => {
    env = await makeEnv({ HINDI: 'on' });
    b = new Browser(env);
  });
  afterAll(() => env.close());

  it.each(PAGES)('%s opens in both languages, and each names the other', async (path) => {
    const [en, hindi] = [await page(path), await page(hi(path))];
    expect([en.status, hindi.status]).toEqual([200, 200]);
    expect(en.html).toContain('<html lang="en-IN"');
    expect(hindi.html).toContain('<html lang="hi-IN"');
    expect(hindi.html.match(/<h1/g)).toHaveLength(1);
    const canonical = metaOf(en.html).canonical;
    if (canonical) {
      const own = metaOf(hindi.html).canonical;
      expect(own).toBe(ORIGIN + hi(canonical.slice(ORIGIN.length) || '/'));
      expect(alternates(en.html)).toEqual({ 'en-IN': canonical, 'hi-IN': own, 'x-default': canonical });
      expect(alternates(hindi.html)).toEqual(alternates(en.html));
    }
    expect(hrefs(en.html)).toContain(hi(path));
    expect(hrefs(hindi.html)).toContain(path);
    // The Hindi stylesheet and script load on Hindi pages alone.
    expect(en.html).not.toMatch(/\/assets\/hi\./);
    expect(hindi.html).toMatch(/\/assets\/hi\.css/);
    expect(metaOf(hindi.html).title).not.toBe(metaOf(en.html).title);
  });

  it('keeps every link in Hindi where the page exists in Hindi, and no link is broken', async () => {
    const seen = new Set<string>();
    for (const path of PAGES) {
      const { html } = await page(hi(path));
      for (const href of hrefs(html)) {
        if (!href.startsWith('/')) continue;
        // The language link is the one way out to English.
        if (href !== path) expect(href, `${path} links to ${href}`).not.toMatch(/^\/(?:$|\?|categories(?:$|\?|\/[^/]+$|\/[^/]+\/best-for)|products\/[^/]+\/(?:reviews|alternatives|pricing)|compare|search)/);
        seen.add(href.split('#')[0]!);
      }
      for (const [, action] of html.matchAll(/<form [^>]*?action="([^"]+)"/g)) expect(action, path).not.toMatch(/^\/(?:search|compare|categories)/);
    }
    for (const href of seen) if (!href.startsWith('/go/')) expect([200, 302, 303], href).toContain((await b.get(href)).status);
  }, 60_000);

  it('leaves reviews, names and what companies wrote as they are, marked with their language', async () => {
    const { html } = await page('/hi/products/patang-crm/reviews');
    expect(html).toContain('Patang CRM के रिव्यू');
    expect(html).toMatch(/lang="en"[^>]*>\s*Simple CRM for Indian sales teams, with WhatsApp built in\./);
    expect(html).toMatch(/<h3[^>]*lang="en"[^>]*>[^<]*[A-Za-z]{4}/);
  });

  it('says in the page data that the page is in Hindi, about the same product as the English page', async () => {
    const ld = JSON.stringify(metaOf((await page('/hi/products/patang-crm/reviews')).html).ld);
    expect(ld).toContain('"inLanguage":"hi-IN"');
    expect(ld).toContain(`"@id":"${ORIGIN}/products/patang-crm`);
    expect(JSON.stringify(metaOf((await page('/products/patang-crm/reviews')).html).ld)).not.toContain('hi-IN');
  });

  it('lists each Hindi page in the sitemaps, once, and every one opens in Hindi and is indexable', async () => {
    const files = locs((await page('/sitemap.xml')).html);
    const urls = (await Promise.all(files.map(async (f) => locs((await page(f.slice(ORIGIN.length))).html)))).flat();
    const hindi = urls.filter((u) => /^\/hi(\/|$)/.test(u.slice(ORIGIN.length)));
    expect(new Set(urls).size).toBe(urls.length);
    expect(hindi).toEqual(expect.arrayContaining(['/', '/categories/crm', '/products/patang-crm/reviews', '/categories/crm/best-for/whatsapp-follow-ups'].map((p) => ORIGIN + hi(p))));
    const wrong: string[] = [];
    for (const u of hindi) {
      const { status, html } = await page(u.slice(ORIGIN.length));
      const m = metaOf(html);
      const [title, words] = [m.title?.length ?? 0, m.description?.length ?? 0];
      if (status !== 200 || m.canonical !== u || m.robots !== 'index, follow') wrong.push(`${u}: ${status} ${m.canonical} ${m.robots}`);
      if (title < 30 || title > 60) wrong.push(`${u}: title ${title} “${m.title}”`);
      if (words < 70 || words > 155) wrong.push(`${u}: description ${words} “${m.description}”`);
      if (!urls.includes(ORIGIN + englishPath(u.slice(ORIGIN.length)))) wrong.push(`${u}: no English page`);
    }
    expect(wrong).toEqual([]);
    expect((await page('/llms.txt')).html).toContain('/hi');
    // Outside production robots.txt blocks everything, so ask for production's.
    expect([true, false].map((on) => robotsTxt(ORIGIN, true, on).includes('Disallow: /hi/search'))).toEqual([true, false]);
  }, 120_000);

  it('gives both versions of a page the same cache tags, so one change clears both', async () => {
    for (const path of PAGES) {
      const [en, hindi] = [await b.get(path), await b.get(hi(path))];
      expect(hindi.headers.get('cache-tag'), path).toBe(en.headers.get('cache-tag'));
      expect(hindi.headers.get('cache-control'), path).toBe(en.headers.get('cache-control'));
    }
  });

  it('goes by the address alone: a member with cookies and an English browser gets the same Hindi page', async () => {
    const member = new Browser(env, { 'accept-language': 'en-GB' });
    await member.signIn('hindi.reader@shop.example', 'member', 'Hindi Reader');
    for (const path of ['/hi', '/hi/products/patang-crm/reviews', '/categories/crm']) expect(await (await member.get(path)).text(), path).toBe((await page(path)).html);
  });

  it('answers a page that does not exist in Hindi, and never offers it in another language', async () => {
    for (const path of ['/hi/no-such-page', '/hi/products/no-such/reviews', '/hi/categories/no-such', '/hi/signin', '/hi/privacy', '/hi/categories/crm/trust-map']) {
      const { status, html } = await page(path);
      expect(status, path).toBe(404);
      expect(html, path).toContain('पेज नहीं मिला');
      expect(alternates(html), path).toEqual({});
    }
    expect((await page('/no-such-page')).html).not.toContain('hreflang="hi-IN"');
    expect((await page('/signin')).html).not.toContain('href="/hi');
  });

  it('keeps redirects in Hindi', async () => {
    const at = async (path: string) => {
      const res = await b.get(path);
      return [res.status, res.headers.get('location')?.replace(ORIGIN, '')];
    };
    expect(await at('/hi/')).toEqual([301, '/hi']);
    expect(await at('/hi/categories/CRM')).toEqual([301, '/hi/categories/crm']);
    expect(await at('/hi/products/patang-crm')).toEqual([301, '/hi/products/patang-crm/reviews']);
    expect((await at('/hi/compare/saral-sales-vs-patang-crm'))[1]).toBe('/hi/compare/patang-crm-vs-saral-sales');
  });

  it('finds the category in Hindi and Hinglish, in either version of the search page', async () => {
    const found = { 'हिसाब किताब': 'accounting', 'sabse accha hisab kitab app': 'accounting', बिलिंग: 'accounting', सैलरी: 'hr-payroll', कूरियर: 'logistics', 'पेरोल सॉफ्टवेयर': 'hr-payroll' };
    for (const [q, slug] of Object.entries(found)) {
      expect(hrefs((await page(`/hi/search?q=${encodeURIComponent(q)}`)).html), q).toContain(`/hi/categories/${slug}`);
      expect(hrefs((await page(`/search?q=${encodeURIComponent(q)}`)).html), q).toContain(`/categories/${slug}`);
    }
  });

  it('has a Hindi name for every category and need in the sample catalog, and shows English for one it does not know', async () => {
    const [cats, asked] = [await env.deps.db.select().from(categories), await env.deps.db.select().from(needs)];
    const names = [...cats.flatMap((c) => [c.name, c.listName, c.description]), ...asked.flatMap((n) => [n.name, n.phrase])].filter((s) => s && /[a-z]{4}/.test(s));
    expect(inLang('hi', () => names.filter((s) => known(s) === s))).toEqual([]);
    await env.deps.db.update(categories).set({ name: 'Farm software', listName: 'farm software' }).where(eq(categories.slug, 'helpdesk'));
    expect((await page('/hi/categories/helpdesk')).html).toContain('Farm software');
  });

  it('escapes what people type and write', async () => {
    const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'neev-crm'));
    await env.deps.db.update(listings).set({ tagline: '<img src=x onerror=alert(1)> सस्ता' }).where(eq(listings.id, l!.id));
    expect((await page('/hi/products/neev-crm/reviews')).html).not.toContain('<img src=x');
    expect((await page(`/hi/search?q=${encodeURIComponent('"><script>alert(1)</script>')}`)).html).not.toContain('<script>alert(1)');
  });
});

describe('with Hindi off', () => {
  let env: TestEnv;
  let b: Browser;
  beforeAll(async () => {
    env = await makeEnv({ HINDI: 'off' });
    b = new Browser(env);
  });
  afterAll(() => env.close());

  it('answers 404 on every Hindi address', async () => {
    for (const path of [...PAGES.map(hi), '/hi/', '/hi/categories/CRM', '/hi/products/patang-crm', '/sitemaps/hi-core.xml', '/sitemaps/hi-products-1.xml']) expect((await b.get(path)).status, path).toBe(404);
  });

  it('never mentions a Hindi page', async () => {
    const files = locs(await (await b.get('/sitemap.xml')).text()).map((u) => u.slice(ORIGIN.length));
    for (const path of [...PAGES, ...files, '/robots.txt', '/llms.txt']) {
      const html = await (await b.get(path)).text();
      expect(html, path).not.toMatch(/\/hi(?:["/<?\s]|$)|hi-IN|\/hi-|assets\/hi\./m);
    }
  });
});
