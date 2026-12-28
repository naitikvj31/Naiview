/** The SEO console (G05): counts that match the sitemaps, issues worked out from the index rules, and who may read it. */
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listingBySlug } from '../../src/modules/catalog';
import { slugHistory } from '../../src/modules/catalog/tables';
import { checkRedirect, listRedirects, removable } from '../../src/modules/discovery/redirects';
import { redirects } from '../../src/modules/discovery/tables';
import { auditLog } from '../../src/platform/db/tables';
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
    expect(html).toContain('Blocks /go/, /search, /hi/search, /account, /api/, /r/');
    expect(html).toContain('the same pages in Hindi under /hi');
  });

  it('says so when Hindi is built but off', async () => {
    const { config } = env.deps;
    config.hindi = false;
    const html = await (await admin.get('/seo')).text();
    config.hindi = true;
    expect(html).toContain('Blocks /go/, /search, /account, /api/, /r/');
    expect(html).toContain('stay off until a person who reads Hindi has checked the words');
  });

  it('lists moved product addresses as 301s', async () => {
    const l = (await listingBySlug(env.deps.db, 'patang-crm'))!;
    await env.deps.db.insert(slugHistory).values({ oldSlug: 'patang-old', listingId: l.id, changedAt: env.clock.now });
    const html = await (await admin.get('/seo')).text();
    expect(html).toContain('<code>/products/patang-old</code>');
    expect(html).toContain('<code>/products/patang-crm</code>');
  });
});

describe('redirects added by hand', () => {
  const add = (b: Browser, from: string, to: string) => b.post('/seo/redirects', { from, to });
  const DAY = 86_400_000;

  it('sends a missing page to its new address for good, with the visitor’s query', async () => {
    const visitor = new Browser(env);
    expect((await visitor.get('/old-guide')).status).toBe(404);
    const res = await add(admin, '/old-guide/', '/categories/crm');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/seo?done=added#redirects');
    const moved = await visitor.get('/old-guide?utm_source=mail');
    expect(moved.status).toBe(301);
    expect(moved.headers.get('location')).toBe('/categories/crm?utm_source=mail');
    const html = await (await admin.get('/seo?done=added')).text();
    expect(html).toContain('<code>/old-guide</code>');
    expect(html).toContain('by Arjun Rao');
    expect(html).toContain('Redirect added.');
  });

  it('never hides a page that works', async () => {
    expect((await add(admin, '/status', '/categories/crm')).status).toBe(303);
    expect((await new Browser(env).get('/status')).status).toBe(200);
  });

  it('refuses other sites, loops, chains and repeats', async () => {
    for (const [from, to] of [
      ['/a-page', 'https://evil.example/x'],
      ['/a-page', '//evil.example'],
      ['/a-page', '/\\evil.example'],
      ['/a-page', 'javascript:alert(1)'],
      ['/', '/help'],
      ['/a-page?x=1', '/help'],
      ['/a-page', '/a-page'],
      ['/old-guide', '/pricing'],
      ['/a-page', '/old-guide'],
    ] as const) {
      const res = await add(admin, from, to);
      expect(res.status, `${from} to ${to}`).toBe(422);
    }
    // Dot segments can’t smuggle in an address that a browser reads as another site.
    expect(checkRedirect({ from: '/a-page', to: '/.//evil.example' }, 'http://localhost')).toEqual({ ok: true, value: { from: '/a-page', to: '/evil.example' } });
  });

  it('points older redirects straight at the newest address', async () => {
    await add(admin, '/first', '/second');
    const res = await add(admin, '/second', '/help');
    expect(res.headers.get('location')).toBe('/seo?done=moved#redirects');
    expect((await new Browser(env).get('/first')).headers.get('location')).toBe('/help');
  });

  it('can be removed the same day, then stays a year', async () => {
    const idOf = async (from: string) => (await listRedirects(env.deps.db)).find((r) => r.fromPath === from)!.id;
    await add(admin, '/typo', '/help');
    const typo = await idOf('/typo');
    expect((await admin.post(`/seo/redirects/${typo}/remove`, {})).headers.get('location')).toBe('/seo?done=removed#redirects');
    expect((await new Browser(env).get('/typo')).status).toBe(404);
    const [row] = (await listRedirects(env.deps.db)).filter((r) => r.fromPath === '/first');
    const at = row!.addedAt.getTime();
    expect([DAY - 1, DAY, 365 * DAY - 1, 365 * DAY].map((ms) => removable(row!, new Date(at + ms)))).toEqual([true, false, false, true]);
    await env.deps.db.update(redirects).set({ addedAt: new Date(at - 2 * DAY) }).where(eq(redirects.id, row!.id));
    expect((await admin.post(`/seo/redirects/${row!.id}/remove`, {})).headers.get('location')).toBe('/seo?done=kept#redirects');
    expect((await new Browser(env).get('/first')).status).toBe(301);
  });

  it('is only for admins and trust leads, and every change is in the audit log', async () => {
    const mod = await deskBrowser(env, 'kabir', 'Kabir', 'moderator');
    expect((await mod.post('/seo/redirects', { from: '/sneaky', to: '/help' })).status).toBe(403);
    expect((await new Browser(env).get('/sneaky')).status).toBe(404);
    const rows = await env.deps.db.select().from(auditLog).where(like(auditLog.action, 'seo.%'));
    expect(rows.filter((r) => r.action === 'seo.redirect_added').length).toBe(5);
    expect(rows.filter((r) => r.action === 'seo.redirect_removed').map((r) => r.target)).toEqual(['/typo']);
  });
});
