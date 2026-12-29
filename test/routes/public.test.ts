/** Buyer pages, SEO rules, crawler files, security headers and /go/ links. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings, slugHistory } from '../../src/modules/catalog/tables';
import { clicks } from '../../src/modules/commerce/tables';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

let env: TestEnv;
let b: Browser;
beforeAll(async () => {
  env = await makeEnv();
  b = new Browser(env);
});
afterAll(() => env.close());

const html = async (path: string, status = 200) => {
  const res = await b.get(path);
  expect(res.status, path).toBe(status);
  return { res, body: await res.text() };
};

describe('indexable pages', () => {
  it('home page has its title, canonical and site data', async () => {
    const { res, body } = await html('/');
    const m = metaOf(body);
    expect(m.title).toBe('Business software reviews from India | NaiView');
    expect(m.robots).toBe('index, follow');
    expect(m.canonical).toBe(`${ORIGIN}/`);
    expect(m.ld.map((x) => x['@type'])).toEqual(['Organization', 'WebSite']);
    expect(res.headers.get('cache-control')).toContain('public');
    // Businesses learn about promises from the home page; the link lands on that part of the page.
    expect(body).toMatch(/id="sell">\s*Sell software\? Make a promise\./);
    expect(body).toContain('href="/for-businesses#promise"');
    expect((await html('/for-businesses')).body).toContain('id="promise"');
  });

  it('a product with 3+ reviews is indexed with a rating that matches the page', async () => {
    const { body } = await html('/products/patang-crm/reviews');
    const m = metaOf(body);
    expect(m.robots).toBe('index, follow');
    expect(m.canonical).toBe(`${ORIGIN}/products/patang-crm/reviews`);
    expect(m.title!.length).toBeGreaterThanOrEqual(30);
    expect(m.title!.length).toBeLessThanOrEqual(60);
    expect(m.description!.length).toBeGreaterThanOrEqual(70);
    expect(m.description!.length).toBeLessThanOrEqual(155);
    const app = m.ld.find((x) => x['@type'] === 'SoftwareApplication') as { aggregateRating: { ratingValue: string; reviewCount: number } };
    expect(app.aggregateRating.reviewCount).toBe(14);
    expect(body).toContain(app.aggregateRating.ratingValue);
  });

  it('filtered and sorted views wait with noindex and point to the plain page', async () => {
    for (const q of ['?sort=lowest', '?rating=5', '?source=invited']) {
      const m = metaOf((await html(`/products/patang-crm/reviews${q}`)).body);
      expect(m.robots, q).toBe('noindex, follow');
      expect(m.canonical, q).toBe(`${ORIGIN}/products/patang-crm/reviews`);
      expect(m.ld.find((x) => x['@type'] === 'SoftwareApplication')).not.toHaveProperty('aggregateRating');
    }
  });

  it('page 2 is its own page; page 1 and pages past the end do not exist', async () => {
    const m = metaOf((await html('/products/patang-crm/reviews?page=2')).body);
    expect(m.canonical).toBe(`${ORIGIN}/products/patang-crm/reviews?page=2`);
    expect(m.robots).toBe('index, follow');
    expect((await b.get('/products/patang-crm/reviews?page=1')).headers.get('location')).toBe('/products/patang-crm/reviews');
    await html('/products/patang-crm/reviews?page=9', 404);
  });

  it('a product with fewer than 3 reviews waits with noindex and shows no average', async () => {
    const { body } = await html('/products/neev-crm/reviews');
    const m = metaOf(body);
    expect(m.robots).toBe('noindex, follow');
    expect(m.ld.find((x) => x['@type'] === 'SoftwareApplication')).not.toHaveProperty('aggregateRating');
  });

  it('a category needs 5 products with 3+ reviews', async () => {
    expect(metaOf((await html('/categories/crm')).body).robots).toBe('index, follow');
    expect(metaOf((await html('/categories/hr-payroll')).body).robots).toBe('noindex, follow');
    expect(metaOf((await html('/categories/crm?min=4')).body).robots).toBe('noindex, follow');
  });

  it('compare pages: one address per pair, indexed only when both have 5+ reviews', async () => {
    const rev = await b.get('/compare/saral-sales-vs-patang-crm');
    expect(rev.status).toBe(301);
    expect(rev.headers.get('location')).toBe('/compare/patang-crm-vs-saral-sales');
    expect(metaOf((await html('/compare/patang-crm-vs-saral-sales')).body).robots).toBe('index, follow');
    expect(metaOf((await html('/compare/neev-crm-vs-patang-crm')).body).robots).toBe('noindex, follow');
    const picked = await b.get('/compare?p=taara-crm&p=chakra-crm');
    expect(picked.headers.get('location')).toBe('/compare/chakra-crm-vs-taara-crm');
    await html('/compare/patang-crm-vs-nobody', 404);
  });
});

/** Links whose spoken names match but lead to different places: a screen reader's list of links can't tell them apart. */
function sameNameElsewhere(page: string): string[] {
  const byName = new Map<string, Set<string>>();
  for (const [, attrs, inner] of page.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    const href = /\bhref="([^"]*)"/.exec(attrs!)?.[1];
    const name = (/\baria-label="([^"]*)"/.exec(attrs!)?.[1] ?? inner!.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim().toLowerCase();
    if (href && name) byName.set(name, (byName.get(name) ?? new Set()).add(href.replace(/#.*$/, '')));
  }
  return [...byName].filter(([, to]) => to.size > 1).map(([name, to]) => `${name}: ${[...to].join(' | ')}`);
}

describe('names of links', () => {
  it('never give two links one spoken name when they lead apart', async () => {
    for (const path of [
      '/', '/categories', '/categories/crm', '/search?q=crm', '/products/patang-crm/reviews', '/products/patang-crm/pricing',
      '/products/patang-crm/questions', '/products/patang-crm/alternatives', '/compare/patang-crm-vs-saral-sales', '/write-a-review',
      '/for-businesses',
    ]) {
      expect(sameNameElsewhere((await html(path)).body), path).toEqual([]);
    }
    expect((await html('/')).body).toContain('aria-label="View Patang CRM"');
    expect((await html('/products/patang-crm/alternatives')).body).toContain('aria-label="Compare with Patang CRM: Saral Sales"');
    const product = (await html('/products/patang-crm/reviews')).body;
    expect(product).toContain('aria-label="Write a review of Patang CRM"');
    // Each review's Yes and No say whose review they rate; the count stays in the name, as it changes.
    expect(product).toMatch(/<span>Yes \(<span data-count="true">\d+<\/span>\)<\/span><span class="visually-hidden">, review by [^<]+<\/span><\/a>/);
  });
});

describe('page for businesses', () => {
  it('is public, cacheable and indexed, and never reads the session', async () => {
    const { res, body } = await html('/for-businesses');
    const m = metaOf(body);
    expect(m.robots).toBe('index, follow');
    expect(m.canonical).toBe(`${ORIGIN}/for-businesses`);
    expect(m.title).toBe('List your business on NaiView for free | NaiView');
    expect(m.description!.length).toBeGreaterThanOrEqual(70);
    expect(m.description!.length).toBeLessThanOrEqual(155);
    expect(res.headers.get('cache-control')).toContain('public');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(body).toContain('<h1 class="h1">Win buyers with honest reviews</h1>');
    expect(body).toContain('action="/business/claim"');
    for (const price of ['$0', '$200', '$600', '$1,000']) expect(body).toContain(price);
    expect(body).toContain('18% GST');
    expect(body).toContain('Paid plans are not open yet');
    // The phone menu matches the wide header: no Write a review on business pages.
    const menu = /<div class="menu-panel">([\s\S]*?)<\/div>/.exec(body)![1]!;
    expect(menu).toContain('href="/business/claim"');
    expect(menu).not.toContain('/write-a-review');
  });

  it('is what the header links to, and is in the sitemap while noindex pages are not', async () => {
    expect((await html('/')).body).toContain('href="/for-businesses"');
    const core = await (await b.get('/sitemaps/core.xml')).text();
    expect(core).toContain(`${ORIGIN}/for-businesses<`);
    expect(core).not.toContain('/business/claim');
  });
});

describe('the year in titles (section 87)', () => {
  it('waits for the January data refresh', async () => {
    const dec = metaOf((await html('/products/patang-crm/reviews')).body).title!;
    expect(dec).toContain('2026');
    const realNow = env.deps.now;
    env.deps.now = () => new Date('2027-01-10T06:00:00Z');
    try {
      const jan = metaOf((await html('/products/patang-crm/reviews')).body).title!;
      expect(jan).not.toMatch(/20\d\d/);
      expect(jan.length).toBeGreaterThanOrEqual(30);
      expect(jan.length).toBeLessThanOrEqual(60);
    } finally {
      env.deps.now = realNow;
    }
  });
});

describe('pricing pages (section 87)', () => {
  it('a product with prices checked in the last 90 days has an indexed pricing page, without stars', async () => {
    const { body } = await html('/products/patang-crm/pricing');
    const m = metaOf(body);
    expect(m.robots).toBe('index, follow');
    expect(m.canonical).toBe(`${ORIGIN}/products/patang-crm/pricing`);
    expect(m.title).toBe('Patang CRM pricing: plans and costs in USD | NaiView');
    expect(m.description!.length).toBeGreaterThanOrEqual(70);
    expect(m.description!.length).toBeLessThanOrEqual(155);
    expect(m.description).toContain('starts from $12 per user / month');
    const product = m.ld.find((x) => x['@type'] === 'SoftwareApplication')!;
    expect(product.aggregateRating).toBeUndefined();
    const offers = product.offers as { price: string; priceCurrency: string }[];
    expect(offers.map((o) => o.price)).toEqual(['0.00', '12.00', '24.00']);
    expect(offers.every((o) => o.priceCurrency === 'USD')).toBe(true);
    expect(body).toContain('<h1 class="h1">Patang CRM pricing</h1>');
    expect(body).toContain('18% GST');
    expect(body).toContain('/go/lnk_PATNG2?from=pricing'); // the business's own Pricing link
    expect(body).toContain('/products/saral-sales/pricing'); // prices of other CRM software
    const sitemap = await (await b.get('/sitemaps/products-1.xml')).text();
    expect(sitemap).toContain('/products/patang-crm/pricing');
    expect(sitemap).not.toContain('/products/bharat-logistics/pricing');
  });

  it('a product with no published prices has no pricing page', async () => {
    await html('/products/bharat-logistics/pricing', 404);
  });

  it('prices checked over 90 days ago are flagged and not indexed', async () => {
    const [row] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'saral-sales'));
    const old = new Date(env.deps.now().getTime() - 120 * 86_400_000).toISOString();
    await env.deps.db.update(listings).set({ pricing: { plans: row!.pricing!.plans, checkedAt: old } }).where(eq(listings.id, row!.id));
    try {
      const { body } = await html('/products/saral-sales/pricing');
      expect(metaOf(body).robots).toBe('noindex, follow');
      expect(body).toContain('checked more than 90 days ago');
      expect(await (await b.get('/sitemaps/products-1.xml')).text()).not.toContain('/products/saral-sales/pricing');
    } finally {
      await env.deps.db.update(listings).set({ pricing: row!.pricing }).where(eq(listings.id, row!.id));
    }
  });
});

describe('compare 3 or 4 products', () => {
  it('has one address per set, in A to Z order, and waits with noindex', async () => {
    const res = await b.get('/compare/taara-crm-vs-patang-crm-vs-meghdoot-crm');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/compare/meghdoot-crm-vs-patang-crm-vs-taara-crm');
    const { body } = await html('/compare/meghdoot-crm-vs-patang-crm-vs-taara-crm');
    const m = metaOf(body);
    expect(m.robots).toBe('noindex, follow');
    expect(m.canonical).toBe(`${ORIGIN}/compare/meghdoot-crm-vs-patang-crm-vs-taara-crm`);
    expect(m.title!.length).toBeLessThanOrEqual(60);
    expect(m.description!.length).toBeLessThanOrEqual(155);
    expect(body).toContain('<h1 class="h1">Meghdoot CRM vs Patang CRM vs Taara CRM</h1>');
    expect(body).toContain('colspan="4"');
    // Removing one product leads to the pair that is left.
    expect(body).toContain('href="/compare/patang-crm-vs-taara-crm"');
    expect(body).toContain('href="/compare/meghdoot-crm-vs-taara-crm"');
  });

  it('takes up to 4 products from the compare bar, and says so beyond that', async () => {
    const three = await b.get('/compare?p=taara-crm&p=patang-crm&p=saral-sales');
    expect(three.status).toBe(301);
    expect(three.headers.get('location')).toBe('/compare/patang-crm-vs-saral-sales-vs-taara-crm');
    const five = await b.get('/compare?p=taara-crm&p=patang-crm&p=saral-sales&p=meghdoot-crm&p=chakra-crm');
    expect(five.status).toBe(422);
    expect(await five.text()).toContain('Choose up to 4 products to compare.');
    await html('/compare/a-vs-b-vs-c-vs-d-vs-e', 404);
    await html('/compare/patang-crm-vs-saral-sales-vs-patang-crm', 404);
    await html('/compare/patang-crm-vs-saral-sales-vs-no-such-thing', 404);
  });
});

describe('one address per page', () => {
  it('redirects old slugs, the bare product address, trailing slashes and capitals with 301', async () => {
    const id = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'taara-crm')))[0]!.id;
    await env.deps.db.insert(slugHistory).values({ oldSlug: 'taara-leads', listingId: id });
    const cases: [string, string][] = [
      ['/products/taara-leads/reviews', '/products/taara-crm/reviews'],
      ['/products/patang-crm', '/products/patang-crm/reviews'],
      ['/categories/crm/', '/categories/crm'],
      ['/Products/Patang-CRM/reviews', '/products/patang-crm/reviews'],
    ];
    for (const [from, to] of cases) {
      const res = await b.get(from);
      expect(res.status, from).toBe(301);
      expect(res.headers.get('location'), from).toBe(to);
    }
  });
  it('answers 404 for things that do not exist', async () => {
    await html('/products/nothing-here/reviews', 404);
    await html('/categories/nothing', 404);
  });
});

describe('crawler files', () => {
  it('keeps crawlers out of a non-production site', async () => {
    expect(await (await b.get('/robots.txt')).text()).toBe('User-agent: *\nDisallow: /\n');
  });
  it('lists only indexable pages in the sitemaps', async () => {
    const index = await (await b.get('/sitemap.xml')).text();
    expect(index).toContain(`${ORIGIN}/sitemaps/products-1.xml`);
    const products = await (await b.get('/sitemaps/products-1.xml')).text();
    expect(products).toContain('/products/patang-crm/reviews');
    expect(products).not.toContain('/products/neev-crm/reviews');
    const cats = await (await b.get('/sitemaps/categories.xml')).text();
    expect(cats).toContain('/categories/crm');
    expect(cats).not.toContain('/categories/hr-payroll');
    const compare = await (await b.get('/sitemaps/compare.xml')).text();
    expect(compare).toContain('/compare/patang-crm-vs-saral-sales');
    expect(compare).not.toContain('neev-crm');
    expect((await b.get('/sitemaps/other.xml')).status).toBe(404);
  });
  it('serves llms.txt and a security.txt that expires within a year', async () => {
    expect(await (await b.get('/llms.txt')).text()).toContain('# NaiView');
    const sec = await (await b.get('/.well-known/security.txt')).text();
    const expires = new Date(/Expires: (.*)/.exec(sec)![1]!);
    expect(expires.getTime() - env.clock.now.getTime()).toBeLessThan(365 * 86_400_000);
    // NaiView answers in English only.
    expect(sec).toContain('Preferred-Languages: en\n');
  });
});

describe('security headers', () => {
  it('sends a strict content policy and safe defaults on every page', async () => {
    const res = await b.get('/products/patang-crm/reviews');
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
  it('escapes what people type', async () => {
    const { body } = await html('/search?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;script&gt;');
  });
  it('keeps private pages out of shared caches', async () => {
    expect((await b.get('/signin')).headers.get('cache-control')).toBe('private, no-store');
  });
});

describe('/go/ links (section 84)', () => {
  const countClicks = async (linkId: string, counted?: boolean) =>
    (await env.deps.db.select().from(clicks).where(counted === undefined ? eq(clicks.linkId, linkId) : and(eq(clicks.linkId, linkId), eq(clicks.counted, counted)))).length;

  it('sends buyers to a proved website with NaiView tags, using 302', async () => {
    const res = await b.get('/go/lnk_PATNG1?from=compare');
    expect(res.status).toBe(302);
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    const to = new URL(res.headers.get('location')!);
    expect(to.origin).toBe('https://patangcrm.example');
    expect(to.searchParams.get('utm_source')).toBe('naiview');
    expect(to.searchParams.get('utm_medium')).toBe('referral');
    expect(to.searchParams.get('utm_campaign')).toBe('compare');
    expect(to.searchParams.get('nv_click')).toMatch(/^c_[A-Z0-9]{8}$/);
  });
  it('marks sponsored links as cpc', async () => {
    const to = new URL((await b.get('/go/lnk_SBOOK1')).headers.get('location')!);
    expect(to.searchParams.get('utm_medium')).toBe('cpc');
  });
  it('adds no tags when the browser asks not to be tracked', async () => {
    const gpc = new URL((await new Browser(env, { 'sec-gpc': '1' }).get('/go/lnk_PATNG1')).headers.get('location')!);
    expect(gpc.search).toBe('');
    const optOut = new Browser(env);
    optOut.cookies.set('nv_notrack', '1');
    expect(new URL((await optOut.get('/go/lnk_PATNG1')).headers.get('location')!).search).toBe('');
  });
  it('warns before an address the business has not proved, without redirecting', async () => {
    const res = await b.get('/go/lnk_SARAL1');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Check before you go');
    expect(body).toContain('https://saralsales.example/');
  });
  it('explains paused and stopped links', async () => {
    expect((await b.get('/go/lnk_MEGHD1')).status).toBe(503);
    expect((await b.get('/go/lnk_TAARA1')).status).toBe(410);
  });
  it('offers no Visit website button for a paused link, which would only say the site isn’t answering', async () => {
    for (const path of ['/products/meghdoot-crm/reviews', '/categories/crm', '/compare/meghdoot-crm-vs-patang-crm']) {
      const { body } = await html(path);
      expect(body, path).not.toContain('/go/lnk_MEGHD1');
      expect(body, path).not.toContain('/go/lnk_TAARA1');
    }
    expect((await html('/categories/crm')).body).toContain('/go/lnk_PATNG1?from=category');
  });
  it('never follows an address typed into the link', async () => {
    expect((await b.get('/go?url=https://evil.example')).status).toBe(400);
    expect((await b.get('/go/https:%2F%2Fevil.example')).status).toBe(404);
    expect((await b.get('/go/lnk_NOPE99')).status).toBe(404);
  });
  it('does not count crawlers, prefetches or a quick second click', async () => {
    const before = await countClicks('lnk_PATNG2', true);
    const person = new Browser(env);
    await person.get('/go/lnk_PATNG2');
    await person.get('/go/lnk_PATNG2');
    await new Browser(env, { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' }).get('/go/lnk_PATNG2');
    await new Browser(env, { 'sec-purpose': 'prefetch' }).get('/go/lnk_PATNG2');
    expect(await countClicks('lnk_PATNG2', true)).toBe(before + 1);
    expect(await countClicks('lnk_PATNG2', false)).toBeGreaterThanOrEqual(3);
  });
});
