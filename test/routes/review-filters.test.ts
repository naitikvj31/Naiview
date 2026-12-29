/** Review summary filters on a product page (K08): verified only and company size, with the counts the database holds. */
import { and, eq, gte, inArray, sum } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { listingStats } from '../../src/modules/discovery/tables';
import { pct, tally } from '../../src/modules/discovery/domain';
import { REVIEW_SIZES } from '../../src/modules/discovery/views';
import { PARTS, publishedFacts } from '../../src/modules/reviews';
import { reviews } from '../../src/modules/reviews/tables';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

let env: TestEnv;
let listingId: string;
const PATH = '/products/patang-crm/reviews';

beforeAll(async () => {
  env = await makeEnv();
  listingId = (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.id;
});
afterAll(() => env.close());

const live = (...more: ReturnType<typeof eq>[]) =>
  env.deps.db.$count(reviews, and(eq(reviews.listingId, listingId), eq(reviews.status, 'published'), ...more));
const heading = (html: string) => /id="reviews-h">\s*Reviews \(([\d,]+)(?:<!-- -->)?(?: of ([\d,]+))?\)/.exec(html)!;

describe('review filters', () => {
  it('works out parts, recommend and feature thumbs for the filtered reviews, from 5 answers like the page (section 52)', async () => {
    const t = tally((await publishedFacts(env.deps.db, listingId)).filter((f) => f.source === 'organic'));
    const html = await (await new Browser(env).get(`${PATH}?source=organic`)).text();
    expect(html).toContain('In these reviews: parts, recommend and features');
    let shown = 0;
    for (const [k, label] of PARTS) {
      const p = t.parts[k];
      if (p && p.count >= 5) {
        shown += 1;
        expect(html).toContain(`<dt>${label}</dt><dd>${(p.sum / p.count).toFixed(1)} from ${p.count}</dd>`);
      }
    }
    expect(shown).toBeGreaterThan(0);
    expect(html.match(/<dd>\d\.\d from \d+<\/dd>/g)?.length).toBe(shown);
    expect(html).toContain(`<dt>Would recommend (9 or 10)</dt><dd>${pct(t.promoters, t.reviewCount)}%</dd>`);
    // Too few: a line instead of numbers. The plain page has neither.
    const facts = await publishedFacts(env.deps.db, listingId);
    const star = [1, 2, 3, 4, 5].find((n) => [1, 2, 3, 4].includes(facts.filter((f) => f.rating === n).length))!;
    expect(await (await new Browser(env).get(`${PATH}?rating=${star}`)).text()).toContain('Too few answers in these reviews');
    const plain = await (await new Browser(env).get(PATH)).text();
    expect(plain).not.toContain('In these reviews');
    expect(plain).not.toContain('Too few answers in these reviews');
  });

  it('verified only shows reviews with checked proof, and says how many of all', async () => {
    const all = await live();
    const verified = await live(gte(reviews.verificationLevel, 2));
    expect(verified).toBeGreaterThan(0);
    expect(verified).toBeLessThan(all);
    const html = await (await new Browser(env).get(`${PATH}?verified=1`)).text();
    const h = heading(html);
    expect(Number(h[1])).toBe(verified);
    expect(Number(h[2])).toBe(all);
    expect(html).not.toContain('Email confirmed</span>');
    expect(html).not.toContain('>Not verified<');
  });

  it('company size keeps only reviewers who gave a size in that range', async () => {
    for (const [key, , bands] of REVIEW_SIZES) {
      const n = await live(inArray(reviews.companySizeBand, [...bands]));
      const html = await (await new Browser(env).get(`${PATH}?size=${key}`)).text();
      expect(Number(heading(html)[1]), key).toBe(n);
    }
  });

  it('filters combine, stay on every page link, and are never indexed', async () => {
    const b = new Browser(env);
    const res = await b.get(`${PATH}?verified=1&size=small&sort=lowest`);
    expect(res.status).toBe(200);
    const html = await res.text();
    const m = metaOf(html);
    expect(m.robots).toBe('noindex, follow');
    expect(m.canonical).toBe(`${ORIGIN}${PATH}`);
    expect(html).toMatch(/<option value="1" selected[^>]*>With proof of use<\/option>/);
    expect(html).toMatch(/<option value="small" selected[^>]*>1–50 people<\/option>/);
    for (const href of html.match(/href="\/products\/patang-crm\/reviews\?[^"]*page=\d+[^"]*"/g) ?? []) {
      expect(href).toContain('verified=1');
      expect(href).toContain('size=small');
    }
  });

  it('ignores values it doesn’t know', async () => {
    const all = await live();
    const html = await (await new Browser(env).get(`${PATH}?verified=yes&size=huge`)).text();
    expect(Number(heading(html)[1])).toBe(all);
    expect(heading(html)[2]).toBeUndefined();
  });

  it('each star bar with reviews opens just those reviews; an empty one is not a link', async () => {
    const stats = (await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, listingId)))[0]!;
    const html = await (await new Browser(env).get(PATH)).text();
    for (const n of [1, 2, 3, 4, 5]) {
      const k = stats.starCounts[n - 1]!;
      const link = `href="${PATH}?rating=${n}#reviews"`;
      if (k) {
        expect(html, `${n} stars`).toContain(link);
        const filtered = await (await new Browser(env).get(`${PATH}?rating=${n}`)).text();
        expect(Number(heading(filtered)[1])).toBe(k);
      } else expect(html, `${n} stars`).not.toContain(link);
    }
    expect(html).toContain('<span>1 star</span>');
    expect(html).toContain('<option value="1">1 star</option>');
    expect(html).not.toContain('1 stars');
  });

  it('with incentivized reviews, says the average without them', async () => {
    const stats = (await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, listingId)))[0]!;
    const inc = stats.sources.incentivized?.count ?? 0;
    expect(inc).toBeGreaterThan(0);
    const rest = ['organic', 'invited'].map((k) => stats.sources[k] ?? { sum: 0, count: 0 });
    const n = rest.reduce((a, x) => a + x.count, 0);
    const avg = rest.reduce((a, x) => a + x.sum, 0) / n;
    const html = await (await new Browser(env).get(PATH)).text();
    expect(html).toContain(`Without incentivized reviews: ${avg.toFixed(1)}★ from ${n} reviews.`);
  });

  it('without incentivized reviews, never mentions them: rewards from NaiView are the only way to get one', async () => {
    const all = await env.deps.db.select({ slug: listings.slug, stats: listingStats }).from(listingStats).innerJoin(listings, eq(listings.id, listingStats.listingId));
    const plain = all.find((x) => x.stats.reviewCount >= 3 && !(x.stats.sources.incentivized?.count ?? 0))!;
    expect(plain).toBeTruthy();
    const html = await (await new Browser(env).get(`/products/${plain.slug}/reviews`)).text();
    expect(html).not.toContain('Incentivized');
    expect(html).toContain('href="/trust/how-we-check#counting"');
    // A link to the filter still works, and shows what it picked.
    expect(await (await new Browser(env).get(`/products/${plain.slug}/reviews?source=incentivized`)).text()).toContain('value="incentivized" selected');
    const withThem = await (await new Browser(env).get(PATH)).text();
    expect(withThem).toContain('Incentivized: NaiView thanked them');
  });

  it('how we count is on the trust page the product page links to', async () => {
    const html = await (await new Browser(env).get('/trust/how-we-check')).text();
    expect(html).toContain('id="counting"');
    expect(html).toContain('the plain average of its published reviews');
    expect(html).toContain('answered 9 or 10 out of 10');
  });

  it('a filtered list gives its own average from 3 reviews, next to the average of all', async () => {
    const where = (...more: ReturnType<typeof eq>[]) => and(eq(reviews.listingId, listingId), eq(reviews.status, 'published'), ...more);
    const avgOf = async (...more: ReturnType<typeof eq>[]) => {
      const [r] = await env.deps.db.select({ s: sum(reviews.rating) }).from(reviews).where(where(...more));
      const n = await live(...more);
      return { n, avg: (Math.round((Number(r!.s) / n) * 10) / 10).toFixed(1) };
    };
    const all = await avgOf();
    const ver = await avgOf(gte(reviews.verificationLevel, 2));
    const html = await (await new Browser(env).get(`${PATH}?verified=1`)).text();
    expect(html).toContain(`These ${ver.n} reviews average ${ver.avg}★, against ${all.avg}★ for all ${all.n}.`);
    expect(await (await new Browser(env).get(PATH)).text()).not.toContain('reviews average');
    expect(await (await new Browser(env).get(`${PATH}?rating=5`)).text()).not.toContain('reviews average');
    for (const [key, , bands] of REVIEW_SIZES) {
      const n = await live(inArray(reviews.companySizeBand, [...bands]));
      const page = await (await new Browser(env).get(`${PATH}?size=${key}`)).text();
      if (n < 3) expect(page, key).not.toContain('reviews average');
      else expect(page, key).toContain(`These ${n} reviews average`);
    }
  });
});
