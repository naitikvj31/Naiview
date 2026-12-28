/** Needs and promises: buyers match on what reviewers say works, and businesses promise only what reviewers can check. */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings, needs } from '../../src/modules/catalog/tables';
import { refreshListingStats } from '../../src/modules/discovery';
import { listingStats } from '../../src/modules/discovery/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

let env: TestEnv;
let b: Browser;
let owner: Browser;
beforeAll(async () => {
  env = await makeEnv();
  b = new Browser(env);
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
});
afterAll(() => env.close());

const html = async (path: string, status = 200, who = b) => {
  const res = await who.get(path);
  expect(res.status, path).toBe(status);
  return res.text();
};
const productsOn = (body: string) => [...body.matchAll(/name="p" value="([^"]+)"/g)].map((m) => m[1]!);
const listing = async (slug: string) => (await env.deps.db.select().from(listings).where(eq(listings.slug, slug)))[0]!;
const needId = async (slug: string) => (await env.deps.db.select().from(needs).where(eq(needs.slug, slug)))[0]!.id;
const answers = async (product: string, need: string) => (await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, (await listing(product)).id)))[0]!.needs[await needId(need)];

describe('picking needs on a category page', () => {
  it('ranks by the answers, shows the no answers too, and stays out of search', async () => {
    const page = await html('/categories/crm?need=tally');
    expect(page).toContain('Best for teams that use Tally');
    const shown = productsOn(page);
    const shares = await Promise.all(shown.map(async (p) => (await answers(p, 'tally'))!));
    expect(shown.length).toBeGreaterThan(3);
    expect(shares.every((a) => a.total >= 3)).toBe(true);
    expect(shares[0]!.yes / shares[0]!.total).toBeGreaterThan(shares.at(-1)!.yes / shares.at(-1)!.total);
    expect(shares.some((a) => a.yes < a.total)).toBe(true);
    const meta = metaOf(page);
    expect(meta.robots).toBe('noindex, follow');
    expect(meta.canonical).toBe(`${ORIGIN}/categories/crm`);
  });

  it('matches several needs at once, up to 4, and ignores needs it does not know', async () => {
    expect(await html('/categories/crm?need=tally&need=gst-quotes')).toContain('Best for both needs');
    const all = (await env.deps.db.select().from(needs)).filter((n) => ['tally', 'gst-quotes', 'hindi', 'field-team', 'quick-start', 'whatsapp-follow-ups'].includes(n.slug));
    expect(all).toHaveLength(6);
    expect(await html(`/categories/crm?${all.map((n) => `need=${n.slug}`).join('&')}`)).toContain('Best for all 4 needs');
    const odd = await html(`/categories/crm?need=${encodeURIComponent('"><script>alert(1)</script>')}&need=gst-returns`);
    expect(odd).not.toContain('<script>alert(1)');
    expect(productsOn(odd)).toEqual(productsOn(await html('/categories/crm')));
  });

  it('works together with the filters', async () => {
    const page = await html('/categories/crm?need=tally&min=4&free=1');
    const [free, rated] = [await html('/categories/crm?free=1'), await html('/categories/crm?min=4')];
    for (const p of productsOn(page)) expect(productsOn(free).includes(p) && productsOn(rated).includes(p), p).toBe(true);
  });
});

describe('the page for one need', () => {
  it('answers the question first, is indexed, and matches its own numbers', async () => {
    const page = await html('/categories/crm/best-for/whatsapp-follow-ups');
    const meta = metaOf(page);
    expect(meta.robots).toBe('index, follow');
    expect(meta.canonical).toBe(`${ORIGIN}/categories/crm/best-for/whatsapp-follow-ups`);
    expect(meta.title!.length).toBeLessThanOrEqual(60);
    const list = meta.ld.find((x) => x['@type'] === 'ItemList') as { itemListElement: { name: string }[] };
    expect(list.itemListElement[0]!.name).toBe('Patang CRM');
    const a = (await answers('patang-crm', 'whatsapp-follow-ups'))!;
    expect(meta.description).toContain(`works for ${a.yes} of ${a.total} Patang CRM reviewers`);
    expect(page).toContain('Promise kept');
    // The winner leads to its reviews, and every row has its own way there.
    expect(page).toMatch(/href="\/products\/patang-crm\/reviews"[^>]*>\s*See Patang CRM/);
    expect(page).toMatch(/id="all">\s*All \d+, in order/);
    expect(page.match(/aria-label="Read reviews of /g)!.length).toBe(list.itemListElement.length);
    // No stars markup: the numbers here are answers, not a rating.
    expect(JSON.stringify(meta.ld)).not.toContain('aggregateRating');
  });

  it('waits with noindex, and out of the sitemap and llms.txt, until 4 products can be ranked', async () => {
    const path = '/categories/hr-payroll/best-for/pf-esi';
    const slug = path.split('/').pop()!;
    const known = (await env.deps.db.select().from(needs).where(eq(needs.slug, slug))).length === 1;
    expect(known).toBe(true);
    expect(metaOf(await html(path)).robots).toBe('noindex, follow');
    const [map, llms] = [await html('/sitemaps/best-for.xml'), await html('/llms.txt')];
    for (const text of [map, llms]) {
      expect(text).toContain(`${ORIGIN}/categories/crm/best-for/tally`);
      expect(text).not.toContain(path);
    }
    for (const [, loc] of map.matchAll(/<loc>([^<]+)<\/loc>/g)) expect(metaOf(await html(loc!.replace(ORIGIN, ''))).robots, loc).toBe('index, follow');
  });

  it('answers 404 for a need of another category or one that does not exist', async () => {
    await html('/categories/crm/best-for/gst-returns', 404);
    await html('/categories/crm/best-for/nothing', 404);
    await html('/categories/nothing/best-for/tally', 404);
  });
});

describe('needs elsewhere', () => {
  it('show on the product, compare and search pages', async () => {
    const a = (await answers('patang-crm', 'tally'))!;
    const product = await html('/products/patang-crm/reviews');
    expect(product).toContain('Does it do the job?');
    expect(product).toContain(`Works for <strong>${a.yes}</strong> of ${a.total}`);
    // The closest alternative's answers sit next to them, the better share in bold.
    const next = product.slice(product.indexOf('Next to '));
    expect(next).toMatch(/^Next to [^<]+<\/h2>/);
    expect(next).toContain('<th scope="row">');
    expect(next).toMatch(/<strong>\d+ of \d+<\/strong>/);
    expect(next).toContain('href="/compare/');
    expect(await html('/compare/patang-crm-vs-saral-sales')).toContain('Does it do the job?');
    expect(await html('/search?q=whatsapp')).toContain('/categories/crm/best-for/whatsapp-follow-ups');
    expect(await html('/search?q=%25')).not.toContain('/best-for/');
  });
});

describe('answers in a review', () => {
  const valid = {
    relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
    rating: '4', part_ease_of_use: '4', part_support: '5', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
    title: 'Good pipeline view for a small team',
    likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
    dislikes: 'Reports need the higher plan and exports lose some formatting.',
    problem: '', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
  };

  it('are optional, keep only this category’s needs, and count once the review is live', async () => {
    const before = (await answers('taara-crm', 'tally'))!;
    const w = new Browser(env);
    await w.signIn('meera@kirantraders.example');
    const t = /name="t" value="([^"]+)"/.exec(await html('/products/taara-crm/write', 200, w))![1]!;
    env.clock.advance(6 * 60_000);
    const sent = await w.post('/products/taara-crm/write', { ...valid, t, need_tally: 'yes', need_hindi: 'na', 'need_gst-quotes': 'maybe', 'need_gst-returns': 'yes' });
    expect(sent.status).toBe(303);
    const row = (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, sent.headers.get('location')!.split('/').pop()!)))[0]!;
    expect(row.needAnswers).toEqual({ [await needId('tally')]: true });

    await refreshListingStats(env.deps, row.listingId);
    expect(await answers('taara-crm', 'tally')).toEqual(before);
    await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.clock.now }).where(eq(reviews.id, row.id));
    await refreshListingStats(env.deps, row.listingId);
    expect(await answers('taara-crm', 'tally')).toEqual({ yes: before.yes + 1, total: before.total + 1 });
    await env.deps.db.update(reviews).set({ status: 'removed' }).where(eq(reviews.id, row.id));
    await refreshListingStats(env.deps, row.listingId);
    expect(await answers('taara-crm', 'tally')).toEqual(before);
  });

  it('keep what was tapped when the form comes back with a problem', async () => {
    const w = new Browser(env);
    await w.signIn('farhan@kirantraders.example');
    const t = /name="t" value="([^"]+)"/.exec(await html('/products/taara-crm/write', 200, w))![1]!;
    const res = await w.post('/products/taara-crm/write', { ...valid, t, title: '', need_tally: 'no' });
    expect(res.status).toBe(422);
    const back = await res.text();
    expect(/<input[^>]*name="need_tally"[^>]*value="no"[^>]*>|<input[^>]*value="no"[^>]*name="need_tally"[^>]*>/.exec(back)![0]).toContain('checked');
  });
});

describe('promises', () => {
  const path = '/business/listings/patang-crm/promises';
  const promises = async (slug = 'patang-crm') => (await listing(slug)).promises;

  it('can be withdrawn and made again, and the audit log says who did it', async () => {
    const id = await needId('quick-start');
    expect((await owner.post(path, { need: 'quick-start', action: 'withdraw' })).headers.get('location')).toBe(`${path}?done=withdrawn`);
    expect(await promises()).not.toContain(id);
    const stays = await html('/products/patang-crm/reviews');
    expect(stays).toContain('Running within a day');
    expect((await owner.post(path, { need: 'quick-start', action: 'make' })).headers.get('location')).toBe(`${path}?done=made`);
    expect(await promises()).toContain(id);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
    const log = await env.deps.db.execute(sql`select action from platform.audit_log where action like 'promise.%'`);
    expect(JSON.stringify(log)).toContain('promise.withdraw');
  });

  it('stop at 3, even with several clicks at once', async () => {
    expect((await owner.post(path, { need: 'tally', action: 'make' })).headers.get('location')).toBe(`${path}?done=full`);
    await owner.post(path, { need: 'quick-start', action: 'withdraw' });
    await Promise.all(['tally', 'hindi', 'gst-quotes', 'quick-start'].map((need) => owner.post(path, { need, action: 'make' })));
    expect(await promises()).toHaveLength(3);
    await expect(env.deps.db.update(listings).set({ promises: sql`array_fill(${await needId('tally')}::uuid, array[4])` }).where(eq(listings.slug, 'patang-crm'))).rejects.toThrow();
  });

  it('belong to the business: others get 404, visitors sign in, and another site’s form is refused', async () => {
    const before = await promises('meghdoot-crm');
    await html('/business/listings/meghdoot-crm/promises', 404, owner);
    expect((await owner.post('/business/listings/meghdoot-crm/promises', { need: 'tally', action: 'make' })).status).toBe(404);
    expect(await promises('meghdoot-crm')).toEqual(before);
    expect((await new Browser(env).get(path)).headers.get('location')).toMatch(/^\/signin\?as=business/);
    const mine = await promises();
    expect((await owner.post(path, { need: 'hindi', action: 'withdraw' }, { csrf: 'wrong' })).status).toBe(403);
    expect((await owner.post(path, { need: 'hindi', action: 'withdraw' }, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect(await promises()).toEqual(mine);
  });

  it('refuse a need of another category and an action that does not exist', async () => {
    expect((await owner.post(path, { need: 'gst-returns', action: 'make' })).status).toBe(404);
    expect((await owner.post(path, { need: 'tally', action: 'delete' })).status).toBe(404);
  });
});

describe('the badge', () => {
  it('shows the tick only while the promise is made and kept', async () => {
    const kept = (await answers('patang-crm', 'whatsapp-follow-ups'))!;
    const badge = await html('/badge/patang-crm/whatsapp-follow-ups.svg');
    expect(badge).toContain('Promise kept');
    expect(badge).toContain(`${kept.yes} of ${kept.total} reviewers`);
    // Partly kept, never promised, and not a need: a plain link to the reviews, without a claim.
    for (const url of ['/badge/meghdoot-crm/whatsapp-follow-ups.svg', '/badge/taara-crm/hindi.svg', '/badge/patang-crm/nothing.svg']) {
      const plain = await html(url);
      expect(plain, url).toContain('<svg');
      expect(plain, url).not.toContain('Promise kept');
    }
    await html('/badge/nothing/tally.svg', 404);
  });

  it('may load on any website, sets no cookie, runs no script and escapes the name', async () => {
    const id = (await listing('neev-crm')).id;
    await env.deps.db.update(listings).set({ name: '<script>x</script>&"' }).where(eq(listings.id, id));
    const res = await owner.get('/badge/neev-crm/tally.svg');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(res.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    const body = await res.text();
    expect(body).not.toContain('<script');
    expect(body).toContain('&lt;script&gt;');
    await env.deps.db.update(listings).set({ name: 'Neev CRM' }).where(eq(listings.id, id));
  });
});

describe('the rating badge (S07)', () => {
  const statsOf = async (slug: string) => (await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, (await listing(slug)).id)))[0]!;

  it('shows the average and count from all live reviews, the same as the product page', async () => {
    const s = await statsOf('patang-crm');
    expect(s.reviewCount).toBeGreaterThanOrEqual(3);
    const avg = (Math.round((s.ratingSum / s.reviewCount) * 10) / 10).toFixed(1);
    const badge = await html('/badge/patang-crm.svg');
    expect(badge).toContain(`<title>Patang CRM on NaiView: ${avg} out of 5 · ${s.reviewCount} reviews</title>`);
    expect(await html('/products/patang-crm/reviews')).toContain(`has ${avg} out of 5 from ${s.reviewCount} reviews`);
  });

  it('shows only the count before the third review, and nothing for a product that isn’t listed', async () => {
    const id = (await listing('taara-crm')).id;
    const before = await statsOf('taara-crm');
    await env.deps.db.update(listingStats).set({ reviewCount: 2, ratingSum: 10 }).where(eq(listingStats.listingId, id));
    const few = await html('/badge/taara-crm.svg');
    expect(few).toContain('Read 2 reviews on NaiView');
    expect(few).not.toContain('out of 5');
    await env.deps.db.update(listingStats).set({ reviewCount: before.reviewCount, ratingSum: before.ratingSum }).where(eq(listingStats.listingId, id));
    await html('/badge/nothing.svg', 404);
    await html('/badge/Patang-CRM.svg', 404);
  });

  it('may load on any website, is cached at the edge with the listing, and sets no cookie', async () => {
    const res = await owner.get('/badge/patang-crm.svg');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(res.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('gives the business its code, and only for its own listings', async () => {
    const page = await html('/business/listings/patang-crm/badge', 200, owner);
    expect(page).toContain('Show your rating on your website');
    expect(page).toContain(`&lt;a href=&quot;${ORIGIN}/products/patang-crm/reviews&quot; rel=&quot;nofollow&quot;&gt;&lt;img src=&quot;${ORIGIN}/badge/patang-crm.svg&quot;`);
    expect(await html('/business/listings/patang-crm/badges', 200, owner)).toContain('href="/business/listings/patang-crm/badge"');
    await html('/business/listings/neev-crm/badge', 404, owner);
    expect((await b.get('/business/listings/patang-crm/badge')).status).toBe(303);
  });
});
