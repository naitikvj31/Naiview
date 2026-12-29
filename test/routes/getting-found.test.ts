/** Getting found (sections 83 and 87): a business sees which NaiView pages show its product and which search engines may list, by the sitemap's own rules. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

const DAY = 86_400_000;
let env: TestEnv;
let riya: Browser;
let neev: Browser;
beforeAll(async () => {
  env = await makeEnv();
  riya = new Browser(env);
  await riya.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  neev = new Browser(env);
  await neev.signIn('farida@neevcrm.example', 'business', 'Farida Khan');
  expect((await neev.post('/business/claim/neev-crm', {})).headers.get('location')).toBe('/business/listings/neev-crm');
});
afterAll(() => env.close());

const page = (slug: string) => `/business/listings/${slug}/getting-found`;
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(/&amp;/g, '&').slice(ORIGIN.length));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function sitemap(): Promise<Set<string>> {
  const b = new Browser(env);
  const files = locs(await (await b.get('/sitemap.xml')).text());
  return new Set((await Promise.all(files.map(async (f) => locs(await (await b.get(f)).text())))).flat());
}

/** The page's table: each row's address, whether it is open, and what it still needs. */
async function rows(b: Browser, slug: string) {
  const html = await (await b.get(page(slug))).text();
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(html)?.[1] ?? '';
  return [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => {
    const cells = [...m[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]!);
    return { path: /href="([^"]+)"/.exec(cells[0]!)?.[1] ?? null, open: cells[1]!.includes('chip-ok'), needs: cells[2]!.replace(/<[^>]+>/g, '').trim() };
  });
}

/** Both ways: an open row is in a sitemap and a closed one isn't, and every sitemap address of the product is an open row. */
async function agree(b: Browser, slug: string) {
  const [listed, shown] = await Promise.all([sitemap(), rows(b, slug)]);
  expect(shown.length).toBeGreaterThan(3);
  for (const r of shown.filter((r) => r.path)) expect(listed.has(r.path!), `${r.path} open: ${r.open}`).toBe(r.open);
  const own = [...listed].filter((u) => (u.startsWith(`/products/${slug}/`) && !u.includes('/questions')) || (u.startsWith('/compare/') && u.split(/-vs-|\//).includes(slug)));
  expect(own.length).toBeGreaterThan(0);
  for (const u of own) expect(shown.find((r) => r.path === u)?.open, u).toBe(true);
  return shown;
}

describe('Getting found', () => {
  it('is for the business’s own team only, and never stored', async () => {
    const res = await riya.get(page('patang-crm'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect((await neev.get(page('patang-crm'))).status).toBe(404);
    expect((await new Browser(env).get(page('patang-crm'))).status).toBe(303);
  });

  it('shows the reviews page’s title and description exactly as the page has them', async () => {
    const meta = metaOf(await (await new Browser(env).get('/products/patang-crm/reviews')).text());
    const html = await (await riya.get(page('patang-crm'))).text();
    expect(html).toContain(esc(meta.title!));
    expect(html).toContain(esc(meta.description!));
    expect(html).not.toMatch(/google|position|clicks/i);
  });

  it('agrees with the sitemap for a product with many reviews and one with few', async () => {
    const many = await agree(riya, 'patang-crm');
    expect(many.find((r) => r.path === '/products/patang-crm/reviews')).toMatchObject({ open: true, needs: 'Nothing' });
    const few = await agree(neev, 'neev-crm');
    expect(few.find((r) => r.path === '/products/neev-crm/reviews')).toMatchObject({ open: false, needs: '1 more review' });
    expect(few.find((r) => r.path === null)).toMatchObject({ open: false, needs: '3 more reviews' });
    expect(await (await neev.get(page('neev-crm'))).text()).toContain('Ask customers for reviews');
  });

  it('changes with the sitemap when prices get old', async () => {
    const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
    expect(l!.pricing?.plans.length).toBeGreaterThan(0);
    const old = new Date(env.clock.now.getTime() - 120 * DAY);
    await env.deps.db.update(listings).set({ pricing: { ...l!.pricing!, checkedAt: old.toISOString() } }).where(eq(listings.id, l!.id));
    const shown = await agree(riya, 'patang-crm');
    expect(shown.find((r) => r.path === '/products/patang-crm/pricing')).toMatchObject({ open: false });
    expect(shown.find((r) => r.path === '/products/patang-crm/pricing')!.needs).toContain('Prices saved again.');
    await env.deps.db.update(listings).set({ pricing: l!.pricing }).where(eq(listings.id, l!.id));
  });

  it('lists the details still empty, for someone who can fill them in', async () => {
    await env.deps.db.update(listings).set({ tagline: '' }).where(eq(listings.slug, 'neev-crm'));
    const html = await (await neev.get(page('neev-crm'))).text();
    expect(html).toContain('A one-line description');
    expect(html).toContain('href="/business/listings/neev-crm/details"');
  });
});
