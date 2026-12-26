/** The SEO console (G05): counts that match the sitemaps, issues worked out from the index rules, and who may read it. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listingBySlug } from '../../src/modules/catalog';
import { slugHistory } from '../../src/modules/catalog/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let admin: Browser;

beforeAll(async () => {
  env = await makeEnv();
  admin = await deskBrowser(env, 'arjun', 'Arjun Rao', 'admin');
});
afterAll(() => env.close());

const listedOn = (html: string, type: string) => Number(new RegExp(`<td class="strong">${type}</td>.*?<td class="num">([\\d,]+)</td>`, 's').exec(html)![1]!.replace(/,/g, ''));

describe('the SEO console', () => {
  it('is for admins and trust leads, under Growth', async () => {
    const res = await admin.get('/seo');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<h1 class="h1">SEO console</h1>');
    expect(html).toContain('href="/seo"');
    const lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
    expect((await lead.get('/seo')).status).toBe(200);
    for (const [user, role] of [['meera', 'moderator'], ['sana', 'support']] as const) {
      const b = await deskBrowser(env, user, user, role);
      expect((await b.get('/seo')).status, role).toBe(403);
    }
  });

  it('counts product pages exactly as the sitemap lists them', async () => {
    const html = await (await admin.get('/seo')).text();
    const xml = await (await new Browser(env).get('/sitemaps/products-1.xml')).text();
    expect(listedOn(html, 'Product reviews')).toBe([...xml.matchAll(/\/reviews<\/loc>/g)].length);
    expect(listedOn(html, 'Alternatives')).toBe([...xml.matchAll(/\/alternatives<\/loc>/g)].length);
    expect(listedOn(html, 'Pricing')).toBe([...xml.matchAll(/\/pricing<\/loc>/g)].length);
    const compare = await (await new Browser(env).get('/sitemaps/compare.xml')).text();
    expect(listedOn(html, 'Compare two')).toBe([...compare.matchAll(/<loc>/g)].length);
  });

  it('names what keeps pages out, with a fix and an owner', async () => {
    const html = await (await admin.get('/seo')).text();
    expect(html).toContain('<strong>Fix:</strong>');
    expect(html).toContain('Clicks, positions and tracked searches');
    expect(html).toContain('Google Search Console, which isn’t connected yet');
    expect(html).toContain('Blocks /go/, /search, /account, /api/, /r/');
  });

  it('lists moved product addresses as 301s', async () => {
    const l = (await listingBySlug(env.deps.db, 'patang-crm'))!;
    await env.deps.db.insert(slugHistory).values({ oldSlug: 'patang-old', listingId: l.id, changedAt: env.clock.now });
    const html = await (await admin.get('/seo')).text();
    expect(html).toContain('<code>/products/patang-old</code>');
    expect(html).toContain('<code>/products/patang-crm</code>');
  });
});
