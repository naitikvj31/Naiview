/** Lists that grow: category pages, the compare picker, rankings and sitemaps with more products than one page holds. */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { categories, listings } from '../../src/modules/catalog/tables';
import { refreshListingStats } from '../../src/modules/discovery';
import { adjustedScore } from '../../src/modules/discovery/domain';
import { listingStats } from '../../src/modules/discovery/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

const EXTRA = 45;
let env: TestEnv;
let b: Browser;
let crm: string;
let inCrm: number;

beforeAll(async () => {
  env = await makeEnv();
  b = new Browser(env);
  const { db } = env.deps;
  crm = (await db.select().from(categories).where(eq(categories.slug, 'crm')))[0]!.id;
  await db.insert(listings).values(
    Array.from({ length: EXTRA }, (_, i) => ({
      id: uuidv7(env.clock.now.getTime() + i),
      slug: `extra-${String(i).padStart(2, '0')}`,
      name: `Extra ${String(i).padStart(2, '0')}`,
      companyName: 'Extra Labs',
      websiteDomain: `extra${i}.example`,
      primaryCategoryId: crm,
      // One of them is still a draft, and must never show.
      state: i === 0 ? 'draft' : 'unclaimed',
      pricing: i === 1 ? { plans: [{ name: 'Free', priceCents: 0, unit: '', bestFor: 'Trying it', trialDays: null }], checkedAt: env.clock.now.toISOString() } : null,
    })),
  );
  inCrm = (await db.select().from(listings).where(eq(listings.primaryCategoryId, crm))).filter((l) => l.state === 'claimed' || l.state === 'unclaimed').length;
});
afterAll(() => env.close());

const html = async (path: string, status = 200) => {
  const res = await b.get(path);
  expect(res.status, path).toBe(status);
  return res.text();
};
const productsOn = (body: string) => [...body.matchAll(/name="p" value="([^"]+)"/g)].map((m) => m[1]!);

describe('a category with more products than one page', () => {
  it('shows 20 a page, each product once, and carries the rank numbers on', async () => {
    const pages = Math.ceil(inCrm / 20);
    expect(pages).toBeGreaterThan(2);
    const seen: string[] = [];
    for (let n = 1; n <= pages; n++) seen.push(...productsOn(await html(n === 1 ? '/categories/crm' : `/categories/crm?page=${n}`)));
    expect(seen).toHaveLength(inCrm);
    expect(new Set(seen).size).toBe(inCrm);
    expect(seen).not.toContain('extra-00');
    const second = await html('/categories/crm?page=2');
    expect(second).toContain(`Page 2 of ${pages}`);
    const list = metaOf(second).ld.find((x) => x['@type'] === 'ItemList') as { itemListElement: { position: number }[] };
    expect(list.itemListElement[0]!.position).toBe(21);
  });

  it('gives page 2 its own address, and page 1 and pages past the end none', async () => {
    const m = metaOf(await html('/categories/crm?page=2'));
    expect(m.canonical).toBe(`${ORIGIN}/categories/crm?page=2`);
    expect(m.robots).toBe('index, follow');
    expect(m.title).toContain('(page 2)');
    expect(m.title!.length).toBeLessThanOrEqual(60);
    const first = await b.get('/categories/crm?page=1');
    expect(first.status).toBe(301);
    expect(first.headers.get('location')).toBe('/categories/crm');
    await html('/categories/crm?page=99', 404);
  });

  it('keeps the sort and filters from page to page, and those views out of search', async () => {
    const body = await html('/categories/crm?sort=reviews&page=2');
    expect(body).toContain('href="/categories/crm?sort=reviews"');
    expect(body).toContain('href="/categories/crm?sort=reviews&amp;page=3"');
    expect(metaOf(body).robots).toBe('noindex, follow');
    expect(metaOf(body).canonical).toBe(`${ORIGIN}/categories/crm`);
  });

  it('finds free plans on any page', async () => {
    const free = productsOn(await html('/categories/crm?free=1'));
    expect(free).toContain('extra-01');
    expect(free).not.toContain('extra-02');
  });
});

describe('the compare picker', () => {
  it('asks for a category first, then offers only its products', async () => {
    const start = await html('/compare');
    expect(start).not.toContain('First product');
    expect(start).toContain('<option value="crm">');
    const picked = await html('/compare?category=crm');
    expect(picked).toContain('<option value="patang-crm">');
    expect(picked).toContain('<option value="extra-44">');
    expect(picked).not.toContain('extra-00');
    const other = await html('/compare?category=hr-payroll&pa=patang-crm&pb=saral-sales');
    expect(other).not.toContain('<option value="patang-crm">');
  });

  it('opens the comparison only from its button', async () => {
    const res = await b.get('/compare?category=crm&pa=saral-sales&pb=patang-crm&go=1');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/compare/patang-crm-vs-saral-sales');
    expect(await html('/compare?category=crm&pa=patang-crm&pb=patang-crm&go=1', 422)).toContain('Choose two different products to compare.');
  });

  it('one product ticked on a category page brings its category and itself', async () => {
    const body = await html('/compare?p=patang-crm', 422);
    expect(body).toMatch(/<option value="crm" selected/);
    expect(body).toMatch(/<option value="patang-crm" selected/);
  });
});

describe('rankings', () => {
  it('one new number moves every product in the category to the right score', async () => {
    const { db } = env.deps;
    const ids = (await db.select({ id: listings.id }).from(listings).where(eq(listings.primaryCategoryId, crm))).map((l) => l.id);
    await db.update(listingStats).set({ adjusted: 1 }).where(inArray(listingStats.listingId, ids));
    const patang = (await db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
    await refreshListingStats(env.deps, patang.id);
    const stats = await db.select().from(listingStats).where(inArray(listingStats.listingId, ids));
    expect(stats.length).toBeGreaterThan(5);
    const mean = stats.reduce((t, s) => t + s.ratingSum, 0) / stats.reduce((t, s) => t + s.reviewCount, 0);
    for (const s of stats) expect(s.adjusted).toBeCloseTo(adjustedScore(s.weightedSum, s.weightTotal, mean), 2);
  });
});

describe('sitemaps', () => {
  it('list products in numbered files, with no page that asks search engines to stay away', async () => {
    const index = await html('/sitemap.xml');
    expect(index).toContain('/sitemaps/products-1.xml');
    expect(index).not.toContain('/sitemaps/products-2.xml');
    await html('/sitemaps/products-2.xml', 404);
    await html('/sitemaps/products-0.xml', 404);
    await html('/sitemaps/products.xml', 404);
    const urls = [...(await html('/sitemaps/products-1.xml')).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(ORIGIN, ''));
    expect(urls).toContain('/products/extra-01/alternatives');
    expect(urls.some((u) => u.includes('extra-00'))).toBe(false);
    for (const u of urls) expect(metaOf(await html(u)).robots, u).toBe('index, follow');
  });
});
