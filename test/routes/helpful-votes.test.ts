/**
 * Helpful votes (section 49, boards 34 and 35): one per person per review, changed or taken back; never by the writer
 * or the business; votes in a cluster from one network, one device or the business's team network don't count.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { votesExport } from '../../src/modules/reviews';
import { helpfulVotes, reviews } from '../../src/modules/reviews/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
let env: TestEnv;
let people = 0;

beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const form = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  part_ease_of_use: '4', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na',
  likes: 'The pipeline board shows every deal and its next step. Our team updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send', rating: '4', recommend: '8',
};

/** A new person writes a review of this product, and it is published. Returns the writer and the review's ids. */
async function published(slug: string) {
  const writer = new Browser(env);
  await writer.signIn(`writer${++people}@writers${people}.example`);
  const page = await (await writer.get(`/products/${slug}/write`)).text();
  const t = /name="t" value="([^"]+)"/.exec(page)![1]!;
  env.clock.advance(6 * 60_000);
  const res = await writer.post(`/products/${slug}/write`, { ...form, t, title: `Notes from a daily user ${people}` });
  expect(res.status).toBe(303);
  const publicId = res.headers.get('location')!.split('/').at(-1)!;
  const [row] = await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.clock.now }).where(eq(reviews.publicId, publicId)).returning();
  return { writer, publicId, id: row!.id };
}

async function voter(headers: Record<string, string> = {}) {
  const b = new Browser(env, headers);
  await b.signIn(`voter${++people}@voters${people}.example`);
  return b;
}

const counts = async (id: string) => {
  const [r] = await env.deps.db.select({ yes: reviews.helpfulCount, no: reviews.notHelpfulCount }).from(reviews).where(eq(reviews.id, id));
  return r!;
};
const vote = (b: Browser, publicId: string, v: string) => b.post(`/reviews/${publicId}/helpful`, { vote: v });

describe('voting', () => {
  it('asks a signed-out person to sign in first', async () => {
    const { publicId } = await published('neev-crm');
    const res = await new Browser(env).get(`/reviews/${publicId}/helpful`);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/signin/);
  });

  it('saves one vote per person, which they can change or take back', async () => {
    const { publicId, id } = await published('neev-crm');
    const b = await voter();
    const first = await b.get(`/reviews/${publicId}/helpful`);
    expect(first.status).toBe(200);
    const page = await first.text();
    expect(page).toContain('Was this review helpful?');
    expect(page).toContain('noindex');
    expect(page).not.toContain('Take my vote back');

    const yes = await vote(b, publicId, 'yes');
    expect(yes.status).toBe(303);
    expect(yes.headers.get('location')).toBe(`/reviews/${publicId}/helpful?saved=yes`);
    expect(await counts(id)).toEqual({ yes: 1, no: 0 });
    const after = await (await b.get(`/reviews/${publicId}/helpful?saved=yes`)).text();
    expect(after).toContain('Saved: you found it helpful.');
    expect(after).toMatch(/value="yes" class="vote-btn vote-yes" aria-pressed="true"/);
    expect(after).toContain('data-yes="1"');
    expect(after).toContain('Take my vote back');

    await vote(b, publicId, 'yes');
    expect(await counts(id)).toEqual({ yes: 1, no: 0 });
    await vote(b, publicId, 'no');
    expect(await counts(id)).toEqual({ yes: 0, no: 1 });
    await vote(b, publicId, 'none');
    expect(await counts(id)).toEqual({ yes: 0, no: 0 });
    expect(await env.deps.db.select().from(helpfulVotes).where(eq(helpfulVotes.reviewId, id))).toEqual([]);
  });

  it('shows the counts on the product page, as links to the vote page', async () => {
    const { publicId } = await published('meghdoot-crm');
    for (const v of ['yes', 'yes', 'no']) await vote(await voter(), publicId, v);
    const html = await (await new Browser(env).get('/products/meghdoot-crm/reviews?sort=recent')).text();
    const card = html.slice(html.indexOf(`id="r-${publicId}"`));
    expect(card).toMatch(/href="\/reviews\/[^"]+\/helpful" rel="nofollow" data-vote="yes">[\s\S]*?<span>Yes \(<span data-count="true">2<\/span>\)<\/span>/);
    expect(card).toContain('No (<span data-count="true">1</span>)');
  });

  it('refuses the writer and the business, and saves nothing', async () => {
    const { writer, publicId, id } = await published('patang-crm');
    const own = await writer.get(`/reviews/${publicId}/helpful`);
    expect(own.status).toBe(403);
    expect(await own.text()).toContain('You can’t vote on your own review.');
    expect((await vote(writer, publicId, 'yes')).status).toBe(403);

    const business = new Browser(env);
    await business.signIn(`meera${++people}@patangcrm.example`);
    const theirs = await business.get(`/reviews/${publicId}/helpful`);
    expect(theirs.status).toBe(403);
    expect(await theirs.text()).toMatch(/id="vote-why">\s*Votes from Patang Labs don’t count/);
    expect((await vote(business, publicId, 'yes')).status).toBe(403);
    expect(await counts(id)).toEqual({ yes: 0, no: 0 });
  });

  it('needs the form’s token', async () => {
    const { publicId, id } = await published('neev-crm');
    const b = await voter();
    expect((await b.post(`/reviews/${publicId}/helpful`, { vote: 'yes' }, { csrf: 'x'.repeat(43) })).status).toBe(403);
    expect(await counts(id)).toEqual({ yes: 0, no: 0 });
  });

  it('allows 60 votes an hour', async () => {
    const { publicId } = await published('taara-crm');
    const b = await voter();
    for (let i = 0; i < 60; i++) expect((await vote(b, publicId, i % 2 ? 'yes' : 'no')).status).toBe(303);
    expect((await vote(b, publicId, 'yes')).status).toBe(429);
  });
});

describe('votes that don’t count', () => {
  it('counts 3 votes on a review from one network in a day, not the fourth', async () => {
    const { publicId, id } = await published('chakra-crm');
    for (let i = 1; i <= 4; i++) await vote(await voter({ 'cf-connecting-ip': `203.0.115.${i}` }), publicId, 'yes');
    expect(await counts(id)).toEqual({ yes: 3, no: 0 });
    await vote(await voter({ 'cf-connecting-ip': '192.0.2.50' }), publicId, 'yes');
    expect(await counts(id)).toEqual({ yes: 4, no: 0 });
    // The fourth is kept, so its writer still sees their own vote.
    const rows = await env.deps.db.select().from(helpfulVotes).where(eq(helpfulVotes.reviewId, id));
    expect(rows.filter((r) => !r.counted)).toHaveLength(1);
  });

  it('counts one vote per device', async () => {
    const { publicId, id } = await published('chakra-crm');
    const a = await voter();
    await a.get(`/products/chakra-crm/write`);
    await vote(a, publicId, 'yes');
    const b = await voter();
    b.cookies.set('nv_did', a.cookies.get('nv_did')!);
    await vote(b, publicId, 'yes');
    expect(await counts(id)).toEqual({ yes: 1, no: 0 });
  });

  it('doesn’t count votes from the business team’s network', async () => {
    const { publicId, id } = await published('patang-crm');
    const owner = new Browser(env, { 'cf-connecting-ip': '198.51.101.20' });
    await owner.signIn('riya@patangcrm.example', 'business');
    expect((await owner.get('/business')).status).toBe(200);
    await vote(await voter({ 'cf-connecting-ip': '198.51.101.21' }), publicId, 'yes');
    expect(await counts(id)).toEqual({ yes: 0, no: 0 });
  });
});

describe('privacy', () => {
  it('puts a person’s votes in their data copy, without whether each counted', async () => {
    const { publicId } = await published('taara-crm');
    const b = await voter();
    await vote(b, publicId, 'no');
    const me = (await env.deps.db.select({ v: helpfulVotes.voterId }).from(helpfulVotes).innerJoin(reviews, eq(reviews.id, helpfulVotes.reviewId)).where(eq(reviews.publicId, publicId)))[0]!.v;
    const rows = await votesExport(env.deps.db, me);
    expect(rows).toEqual([{ review: publicId, product: 'Taara CRM', helpful: 'No', voted: env.clock.now.toISOString(), changed: null }]);
    expect(JSON.stringify(rows)).not.toMatch(/counted|network|device/i);
  });

  it('forgets a vote’s network and device 30 days after it last changed', async () => {
    const { publicId, id } = await published('neev-crm');
    const b = await voter();
    await vote(b, publicId, 'yes');
    env.clock.advance(31 * DAY);
    expect((await runHousekeeping(env.deps)).voteSignals).toBeGreaterThanOrEqual(1);
    const [row] = await env.deps.db.select().from(helpfulVotes).where(eq(helpfulVotes.reviewId, id));
    expect(row).toMatchObject({ helpful: true, counted: true, networkHash: null, deviceHash: null });
  });

  it('shows a business only the counts on its own review list', async () => {
    const { publicId } = await published('patang-crm');
    await vote(await voter(), publicId, 'yes');
    const owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
    const [l] = await env.deps.db.select({ slug: listings.slug }).from(listings).where(and(eq(listings.slug, 'patang-crm')));
    const html = await (await owner.get(`/business/listings/${l!.slug}/reviews`)).text();
    const card = html.slice(html.indexOf(`id="r-${publicId}"`));
    expect(card).toContain('1 person found it helpful');
    expect(card.slice(0, card.indexOf('</article>'))).not.toContain('data-vote');
  });
});
