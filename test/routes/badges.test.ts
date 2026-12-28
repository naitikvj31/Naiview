/**
 * Reviewer badges and the reviewer home (section 49; R01, B07, C22): earned by rule when reviews go live, get proof or
 * get helpful votes; taken away when a review is removed or, on the monthly check, when a rule stops holding.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { users } from '../../src/modules/identity/tables';
import { badgesExport, eraseAuthor } from '../../src/modules/reviews';
import { reviewerBadges, reviews } from '../../src/modules/reviews/tables';
import { emit } from '../../src/platform/store';
import { Browser, failFirst, makeEnv, type TestEnv } from '../helpers';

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

const deliver = (deps = env.deps) => createEventBus().drainAll(deps);

async function member(name: string) {
  const b = new Browser(env);
  const email = `badge${++people}@badges${people}.example`;
  await b.signIn(email, 'member', name);
  const [u] = await env.deps.db.select().from(users).where(eq(users.displayName, name));
  return { b, email, id: u!.id };
}

/** Writes a review and publishes it the way the desk does: the review goes live and the event follows. */
async function published(b: Browser, slug: string, title: string) {
  // Writers have a daily limit on new reviews.
  env.clock.advance(DAY);
  const page = await (await b.get(`/products/${slug}/write`)).text();
  const t = /name="t" value="([^"]+)"/.exec(page)![1]!;
  env.clock.advance(6 * 60_000);
  const res = await b.post(`/products/${slug}/write`, { ...form, t, title });
  expect(res.status).toBe(303);
  const publicId = res.headers.get('location')!.split('/').at(-1)!;
  const [row] = await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.clock.now }).where(eq(reviews.publicId, publicId)).returning();
  await emit(env.deps.db, 'review.published', { reviewId: row!.id, listingId: row!.listingId }, env.clock.now);
  await deliver();
  return row!;
}

const badgesOf = async (id: string) =>
  (await env.deps.db.select({ badge: reviewerBadges.badge, level: reviewerBadges.level }).from(reviewerBadges).where(eq(reviewerBadges.userId, id))).sort((a, b) => a.badge.localeCompare(b.badge));

/** A moderator's change to one review, and its event. */
async function changed(reviewId: string, set: Partial<typeof reviews.$inferInsert>) {
  const [row] = await env.deps.db.update(reviews).set(set).where(eq(reviews.id, reviewId)).returning();
  await emit(env.deps.db, 'review.status_changed', { reviewId, listingId: row!.listingId }, env.clock.now);
  await deliver();
}

describe('reviewer badges', () => {
  let asha: Awaited<ReturnType<typeof member>>;
  const ids: string[] = [];

  beforeAll(async () => {
    asha = await member('Asha Menon');
  });

  it('shows the reviewer home with no badges before a review is live', async () => {
    const page = await (await asha.b.get('/account/reviews')).text();
    expect(page).toContain('Hi Asha');
    expect(page).toContain('Reviews live');
    expect(page).toContain('Helpful votes');
    expect(page).toContain('Next: First review');
    expect(page).toContain('0 of 1 done');
    expect(page).toContain('Turn on your profile');
    expect(page).toContain('href="/trust/reviewer-badges"');
    expect(await badgesOf(asha.id)).toEqual([]);
  });

  it('gives First review when the first review goes live, and emails C22 once', async () => {
    ids.push((await published(asha.b, 'patang-crm', 'Every enquiry has an owner')).id);
    expect(await badgesOf(asha.id)).toEqual([{ badge: 'first_review', level: 1 }]);
    const mail = env.mailer.lastTo(asha.email, 'C22');
    expect(mail?.subject).toBe('You earned the First review badge');
    expect(mail?.text).toContain('Hi Asha, your first review is live');
    expect(mail?.text).toContain('/account/reviews#badges');
    expect(mail?.text).not.toMatch(/verified/i);
    const before = env.mailer.sent.filter((m) => m.kind === 'C22').length;
    await emit(env.deps.db, 'review.published', { reviewId: ids[0], listingId: 'x' }, env.clock.now);
    await deliver();
    expect(env.mailer.sent.filter((m) => m.kind === 'C22').length).toBe(before);
    const page = await (await asha.b.get('/account/reviews')).text();
    expect(page).toMatch(/First review<\/h3>\s*<span class="chip chip-ok">[\s\S]*?Earned/);
    expect(page).toContain('Next: Trusted reviewer');
  });

  it('gives Trusted reviewer, level 2, at 3 live reviews with proof of use', async () => {
    ids.push((await published(asha.b, 'saral-sales', 'Follow-ups that happen')).id);
    ids.push((await published(asha.b, 'meghdoot-crm', 'Field visits on the map')).id);
    for (const id of ids.slice(0, 2)) await changed(id, { verificationLevel: 3, proofMethod: 'invoice' });
    expect((await badgesOf(asha.id)).map((b) => b.badge)).toEqual(['first_review']);
    await changed(ids[2]!, { verificationLevel: 3, proofMethod: 'invoice' });
    expect(await badgesOf(asha.id)).toEqual([{ badge: 'first_review', level: 1 }, { badge: 'trusted', level: 2 }]);
    expect(env.mailer.lastTo(asha.email, 'C22')?.subject).toBe('You earned the Trusted reviewer, level 2 badge');
    const page = await (await asha.b.get('/account/reviews')).text();
    expect(page).toContain('Next: Trusted reviewer, level 3');
    expect(page).toContain('3 of 10 done');
  });

  it('gives Category expert for 5 proof reviews in one category that buyers find more helpful than most', async () => {
    ids.push((await published(asha.b, 'taara-crm', 'Leads from property sites')).id);
    ids.push((await published(asha.b, 'chakra-crm', 'Dealers order from the app')).id);
    // Sample reviews have 0 to 19 helpful votes; 15 each is above the category's typical review, and 75 in all is short of 100.
    for (const id of ids) await env.deps.db.update(reviews).set({ helpfulCount: 15, verificationLevel: 3, proofMethod: 'invoice' }).where(eq(reviews.id, id));
    await changed(ids[4]!, { proofMethod: 'invoice' });
    expect((await badgesOf(asha.id)).map((b) => b.badge)).toEqual(['category_expert', 'first_review', 'trusted']);
    expect(env.mailer.lastTo(asha.email, 'C22')?.subject).toBe('You earned the Category expert: CRM software badge');
    expect(env.mailer.lastTo(asha.email, 'C22')?.text).toContain('5 of your live reviews in CRM software have proof of use');
  });

  it('gives Helpful voice when a real vote takes them to 100 helpful votes', async () => {
    const fan = await member('Ravi Kumar');
    const [r] = await env.deps.db.update(reviews).set({ helpfulCount: 39 }).where(eq(reviews.id, ids[0]!)).returning({ publicId: reviews.publicId });
    expect((await env.deps.db.select({ h: reviews.helpfulCount }).from(reviews).where(eq(reviews.authorId, asha.id))).reduce((n, x) => n + x.h, 0)).toBe(99);
    expect((await badgesOf(asha.id)).map((b) => b.badge)).not.toContain('helpful_voice');
    const res = await fan.b.post(`/reviews/${r!.publicId}/helpful`, { vote: 'yes' });
    expect(res.status).toBe(303);
    await deliver();
    expect((await badgesOf(asha.id)).map((b) => b.badge)).toContain('helpful_voice');
    expect(env.mailer.lastTo(asha.email, 'C22')?.subject).toBe('You earned the Helpful voice badge');
    const page = await (await asha.b.get('/account/reviews')).text();
    expect(page).toContain('1 in the last 30 days');
    expect(page).toContain('Next: Trusted reviewer, level 3');
  });

  it('shows earned badges on the public profile once it is on', async () => {
    expect((await asha.b.post('/account/profile', { on: 'yes' })).status).toBe(303);
    const [u] = await env.deps.db.select({ h: users.profileHandle }).from(users).where(eq(users.id, asha.id));
    const profile = await (await new Browser(env).get(`/reviewers/${u!.h}`)).text();
    for (const name of ['First review', 'Trusted reviewer, level 2', 'Category expert: CRM software', 'Helpful voice']) expect(profile).toContain(name);
    expect(profile).toContain('never from payment');
    const home = await (await asha.b.get('/account/reviews')).text();
    expect(home).toContain(`href="/reviewers/${u!.h}"`);
  });

  it('takes away at once what a removed review ends', async () => {
    await changed(ids[1]!, { status: 'removed' });
    // Trusted needs none removed; Category expert loses its fifth proof review; Helpful voice loses that review's votes.
    expect((await badgesOf(asha.id)).map((b) => b.badge)).toEqual(['first_review']);
    const page = await (await asha.b.get('/account/reviews')).text();
    expect(page).toContain('Not while one of your reviews is removed.');
  });

  it('checks badges again every month and takes away what no longer holds', async () => {
    await env.deps.db.update(reviews).set({ helpfulCount: 30 }).where(eq(reviews.authorId, asha.id));
    await emit(env.deps.db, 'review.voted', { reviewId: ids[0] }, env.clock.now);
    await deliver();
    expect((await badgesOf(asha.id)).map((b) => b.badge)).toContain('helpful_voice');
    // Votes taken back don't end a badge on the spot: the monthly check does.
    await env.deps.db.update(reviews).set({ helpfulCount: 1 }).where(eq(reviews.authorId, asha.id));
    await emit(env.deps.db, 'review.voted', { reviewId: ids[0] }, env.clock.now);
    await deliver();
    expect((await badgesOf(asha.id)).map((b) => b.badge)).toContain('helpful_voice');
    env.clock.advance(31 * DAY);
    expect((await runHousekeeping(env.deps)).badgesEnded).toBeGreaterThanOrEqual(1);
    expect((await badgesOf(asha.id)).map((b) => b.badge)).toEqual(['first_review']);
    expect((await runHousekeeping(env.deps)).badgesEnded).toBe(0);
  });

  it('puts badges in the data download and erases them with the account', async () => {
    expect(await badgesExport(env.deps.db, asha.id)).toEqual([{ badge: 'First review', earned: expect.any(String) }]);
    await env.deps.db.transaction((tx) => eraseAuthor(tx, asha.id, true, env.clock.now));
    expect(await badgesOf(asha.id)).toEqual([]);
  });
});

it('sends C22 again when the first try fails', async () => {
  const ravi = await member('Ravi Kumar');
  await env.deps.db.insert(reviewerBadges).values({ userId: ravi.id, badge: 'trusted', scope: '', level: 2, earnedAt: env.clock.now, checkedAt: env.clock.now });
  await emit(env.deps.db, 'badge.earned', { userId: ravi.id, badge: 'trusted', scope: '', level: 2 }, env.clock.now);
  // A lower level, passed before its email went, has nothing to say any more.
  await emit(env.deps.db, 'badge.earned', { userId: ravi.id, badge: 'trusted', scope: '', level: 1 }, env.clock.now);
  await deliver(failFirst(env.deps, 'C22'));
  await deliver();
  expect(env.mailer.sent.filter((m) => m.to === ravi.email && m.kind === 'C22')).toHaveLength(1);
});

describe('the badge rules page', () => {
  it('lists every badge and its rule, and is in the sitemap', async () => {
    const res = await new Browser(env).get('/trust/reviewer-badges');
    expect(res.status).toBe(200);
    const page = await res.text();
    for (const name of ['First review', 'Trusted reviewer', 'Category expert', 'Helpful voice']) expect(page).toContain(name);
    expect(page).toContain('nobody can buy one');
    expect(page).toContain('index, follow');
    expect(await (await new Browser(env).get('/sitemaps/core.xml')).text()).toContain('/trust/reviewer-badges');
  });
});
