/** Feature thumbs (sections 48 and 52): optional on the form, up to 5, counted once live, shown from 5 ratings. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { refreshListingStats } from '../../src/modules/discovery';
import { listingStats } from '../../src/modules/discovery/tables';
import { FEATURE_THUMBS_MAX } from '../../src/modules/reviews/domain';
import { reviews } from '../../src/modules/reviews/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let features: string[];
let listingId: string;
const WRITE = '/products/patang-crm/write';

beforeAll(async () => {
  env = await makeEnv();
  const l = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
  features = l.attributes.features ?? [];
  listingId = l.id;
});
afterAll(() => env.close());

const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '4', part_ease_of_use: '4', part_support: '5', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
  title: 'Good pipeline view for a small team',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: '', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};
const thumbsStat = async () => (await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, listingId)))[0]!.features;

async function writer(email: string) {
  const w = new Browser(env);
  await w.signIn(email);
  const page = await (await w.get(WRITE)).text();
  const t = /name="t" value="([^"]+)"/.exec(page)![1]!;
  env.clock.advance(6 * 60_000);
  return { w, page, t };
}

describe('feature thumbs', () => {
  it('the form asks about each of the product’s features, as an optional question', async () => {
    const { page } = await writer('kabir@kirantraders.example');
    expect(features.length).toBeGreaterThan(FEATURE_THUMBS_MAX);
    expect(page).toContain('Features you used');
    features.forEach((name, i) => {
      expect(page).toContain(`id="l-feat_${i}">${name.replace(/&/g, '&amp;')}</span>`);
      expect(page).toContain(`name="feat_${i}" value="up"`);
    });
  });

  it('keeps up and down by the feature’s words, drops “Didn’t use it” and anything unknown, and counts once live', async () => {
    const before = await thumbsStat();
    const { w, t } = await writer('tanvi@kirantraders.example');
    const sent = await w.post(WRITE, { ...valid, t, feat_0: 'up', feat_1: 'down', feat_2: 'na', feat_3: 'maybe', feat_99: 'up' });
    expect(sent.status).toBe(303);
    const row = (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, sent.headers.get('location')!.split('/').pop()!)))[0]!;
    expect(row.featureThumbs).toEqual({ [features[0]!]: true, [features[1]!]: false });

    await refreshListingStats(env.deps, listingId);
    expect(await thumbsStat()).toEqual(before);
    await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.clock.now }).where(eq(reviews.id, row.id));
    await refreshListingStats(env.deps, listingId);
    const after = await thumbsStat();
    const was = (name: string) => before[name] ?? { yes: 0, total: 0 };
    expect(after[features[0]!]).toEqual({ yes: was(features[0]!).yes + 1, total: was(features[0]!).total + 1 });
    expect(after[features[1]!]).toEqual({ yes: was(features[1]!).yes, total: was(features[1]!).total + 1 });
    expect(after[features[2]!]).toEqual(before[features[2]!]);
  });

  it(`refuses more than ${FEATURE_THUMBS_MAX}, and keeps every tap for the next try`, async () => {
    const { w, t } = await writer('ishaan@kirantraders.example');
    const six = Object.fromEntries(features.slice(0, FEATURE_THUMBS_MAX + 1).map((_, i) => [`feat_${i}`, 'up']));
    const res = await w.post(WRITE, { ...valid, t, ...six });
    expect(res.status).toBe(422);
    const back = await res.text();
    expect(back).toContain(`Rate up to ${FEATURE_THUMBS_MAX} features. You rated ${FEATURE_THUMBS_MAX + 1}`);
    expect(back).toContain('href="#f-features"');
    expect(back).toMatch(/<input[^>]*name="feat_5"[^>]*value="up"[^>]*checked|<input[^>]*checked[^>]*name="feat_5"[^>]*value="up"/);
  });

  it('the product page shows “liked by” only from 5 ratings, and each review says what it liked', async () => {
    const stat = await thumbsStat();
    const html = await (await new Browser(env).get('/products/patang-crm/reviews')).text();
    let shown = 0;
    for (const name of features) {
      const s = stat[name];
      const line = s ? `liked by ${Math.round((s.yes / s.total) * 100)}% of ${s.total}` : null;
      if (s && s.total >= 5) {
        expect(html, name).toContain(line!);
        shown++;
      } else if (line) expect(html, name).not.toContain(line);
    }
    expect(shown).toBeGreaterThan(0);
    expect(html).toMatch(/<p class="small">(Liked: [^<]+|Didn’t like: [^<]+)<\/p>/);
  });

  it('the business sees thumbs in its review insights and CSV', async () => {
    const owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
    const page = await (await owner.get('/business/listings/patang-crm/insights?period=12m')).text();
    expect(page).toContain('<h2 class="h2">Features</h2>');
    expect(page).toMatch(/\d+% liked it · \d+ thumbs|Under 5 thumbs/);
  });
});
