/** The reviews widget (S07): public data any website may read, and the code a business copies. */
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { listingStats } from '../../src/modules/discovery/tables';
import { Browser, makeEnv, ORIGIN, type TestEnv } from '../helpers';

let env: TestEnv;
let owner: Browser;
beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
});
afterAll(() => env.close());

type Data = { product: string; url: string; overall: { average: number | null; count: number }; filter: string | null; reviews: Record<string, unknown>[] };
const data = async (path: string) => {
  const res = await new Browser(env).get(path);
  expect(res.status, path).toBe(200);
  return { res, body: (await res.json()) as Data };
};

describe('the widget data', () => {
  it('has the newest reviews and the overall rating from every review, the same as the product page', async () => {
    const { res, body } = await data('/widget/patang-crm.json');
    const [s] = await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.id));
    expect(body.product).toBe('Patang CRM');
    expect(body.url).toBe(`${ORIGIN}/products/patang-crm/reviews`);
    expect(body.overall).toEqual({ average: Math.round((s!.ratingSum / s!.reviewCount) * 10) / 10, count: s!.reviewCount });
    expect(body.filter).toBeNull();
    expect(body.reviews.length).toBe(6);
    const r = body.reviews[0]!;
    expect(Object.keys(r).sort()).toEqual(['date', 'label', 'name', 'rating', 'source', 'text', 'title', 'url']);
    expect(r.url).toMatch(new RegExp(`^${ORIGIN}/products/patang-crm/reviews#r-[0-9a-z]+$`));
    expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(JSON.stringify(body)).not.toMatch(/@|verified/i);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('says when it filters, and keeps the overall rating from all reviews', async () => {
    const all = (await data('/widget/patang-crm.json')).body;
    const { body } = await data('/widget/patang-crm.json?min=4');
    expect(body.filter).toBe('Showing 4–5 star reviews');
    expect(body.overall).toEqual(all.overall);
    expect(body.reviews.every((r) => (r.rating as number) >= 4)).toBe(true);
    expect((await data('/widget/patang-crm.json?min=1')).body.filter).toBeNull();
  });

  it('answers 404 for a product that isn’t listed', async () => {
    expect((await new Browser(env).get('/widget/nothing.json')).status).toBe(404);
    const id = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'neev-crm')))[0]!.id;
    await env.deps.db.update(listings).set({ state: 'suspended' }).where(eq(listings.id, id));
    expect((await new Browser(env).get('/widget/neev-crm.json')).status).toBe(404);
    await env.deps.db.update(listings).set({ state: 'claimed' }).where(eq(listings.id, id));
  });

  it('lets another website ask first, for reading only', async () => {
    const ask = (h: Record<string, string> = {}) =>
      env.app.request(`${ORIGIN}/widget/patang-crm.json`, { method: 'OPTIONS', headers: { origin: 'https://shop.example', 'access-control-request-method': 'GET', ...h } });
    const res = await ask();
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-methods')).toBe('GET');
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
    expect(res.headers.get('access-control-allow-private-network')).toBeNull();
    expect((await ask({ 'access-control-request-private-network': 'true' })).headers.get('access-control-allow-private-network')).toBe('true');
  });

  it('has a script that sends no cookies and writes every word as text', () => {
    const js = readFileSync('public/widget/v1.js', 'utf8');
    expect(js).toContain("credentials: 'omit'");
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  });
});

describe('the business page', () => {
  it('builds the code from the layout and stars picked, for its own listings only', async () => {
    const page = await (await owner.get('/business/listings/patang-crm/widget?layout=carousel&min=4')).text();
    expect(page).toContain('Show your reviews on your website');
    expect(page).toContain('&lt;div data-naiview-product=&quot;patang-crm&quot; data-layout=&quot;carousel&quot; data-min=&quot;4&quot;&gt;&lt;/div&gt;');
    expect(page).toContain(`&lt;script async src=&quot;${ORIGIN}/widget/v1.js&quot;&gt;&lt;/script&gt;`);
    expect(page).toContain('<script async="" src="/widget/v1.js">');
    const odd = await (await owner.get('/business/listings/patang-crm/widget?layout="><x&min=9')).text();
    expect(odd).toContain('data-layout=&quot;grid&quot; data-min=&quot;0&quot;');
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain('href="/business/listings/patang-crm/widget"');
    expect((await owner.get('/business/listings/neev-crm/widget')).status).toBe(404);
  });
});
