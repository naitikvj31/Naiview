/** Review summary filters on a product page (K08): verified only and company size, with the counts the database holds. */
import { and, eq, gte, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { REVIEW_SIZES } from '../../src/modules/discovery/views';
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
});
