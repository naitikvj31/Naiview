/** What Cloudflare may keep a copy of. A copy is served to everyone, so it must never hold one person's page. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, DESK, makeEnv, ORIGIN, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const mayBeKept = (res: Response) => /\bpublic\b/.test(res.headers.get('cache-control') ?? '');

/** Every address in the sitemaps, and every other page a visitor can open without signing in. */
async function publicPaths(b: Browser): Promise<string[]> {
  const locs = async (path: string) => [...(await (await b.get(path)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(ORIGIN, ''));
  const files = await locs('/sitemap.xml');
  const listed = (await Promise.all(files.map(locs))).flat();
  return [...new Set(['/sitemap.xml', ...files, ...listed, '/compare', '/compare?category=crm', '/categories/crm?sort=rating', '/search?q=crm', '/search', '/privacy/choices', '/write-a-review', '/signin', '/business/claim', '/robots.txt', '/llms.txt', '/go/lnk_SARAL1', '/account', '/business', '/no-such-page', '/categories/crm?need=tally', '/categories/crm?need=tally&need=hindi&min=4', '/badge/patang-crm/whatsapp-follow-ups.svg', '/badge/patang-crm/tally.svg', '/badge/patang-crm.svg'])];
}

describe('pages Cloudflare may keep', () => {
  it('are the same for a signed-in member with every cookie set, and set no cookie themselves', async () => {
    const visitor = new Browser(env);
    const member = new Browser(env);
    await member.signIn('edge.cache@shop.example', 'member', 'Edge Person');
    member.cookies.set('nv_notrack', '1');
    let kept = 0;
    for (const path of await publicPaths(visitor)) {
      const [anon, own] = [await visitor.get(path), await member.get(path)];
      expect(mayBeKept(own), path).toBe(mayBeKept(anon));
      if (!mayBeKept(anon)) continue;
      kept += 1;
      expect(anon.status, path).toBe(200);
      expect(own.headers.get('set-cookie'), path).toBeNull();
      expect(await own.text(), path).toBe(await anon.text());
      // Tagged, so a review coming down can clear every copy that showed it.
      expect(anon.headers.get('cache-tag'), path).toMatch(/^site(,[a-z0-9-]+)*$/);
    }
    expect(kept).toBeGreaterThan(40);
  });

  it('tags a product page with its listing and category, and lists with one shared tag', async () => {
    const b = new Browser(env);
    const tags = async (path: string) => ((await b.get(path)).headers.get('cache-tag') ?? '').split(',');
    const product = await tags('/products/patang-crm/reviews');
    expect(product.filter((t) => t.startsWith('l-'))).toHaveLength(1);
    expect(product.filter((t) => t.startsWith('c-'))).toHaveLength(1);
    expect(await tags('/')).toContain('lists');
    expect(await tags('/categories/crm')).toEqual(expect.arrayContaining(['site', product.find((t) => t.startsWith('c-'))!]));
  });

  it('do not change with headers a visitor can make up', async () => {
    const plain = await (await new Browser(env).get('/products/patang-crm/reviews')).text();
    const odd = new Browser(env, { 'x-forwarded-host': 'evil.example', 'x-original-url': '/account', forwarded: 'host=evil.example', 'accept-language': 'xx' });
    expect(await (await odd.get('/products/patang-crm/reviews')).text()).toBe(plain);
  });

  it('never include the staff desk, or answers to a form', async () => {
    const desk = new Browser(env, {}, DESK);
    for (const path of ['/', '/signin', '/robots.txt', '/categories', '/reviews', '/products/patang-crm/reviews']) expect(mayBeKept(await desk.get(path)), path).toBe(false);
    expect(mayBeKept(await new Browser(env).post('/signin', { email: 'edge.cache@shop.example' }))).toBe(false);
  });
});

describe('wrangler.jsonc', () => {
  it('caches the public site only, never the entry that also serves the desk', () => {
    const text = readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$|(?<=[,{}\]]) \/\/ .*$/gm, '');
    const cfg = JSON.parse(text) as { exports: Record<string, { cache: { enabled: boolean } }> };
    expect(cfg.exports).toEqual({ default: { type: 'worker', cache: { enabled: false } }, PublicSite: { type: 'worker', cache: { enabled: true } } });
  });
});
