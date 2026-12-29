/** Editing a published review (section 53, K09): the live version stays until an edit passes, and the three "done when" rules. */
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { eraseAuthor, reviewsExport } from '../../src/modules/reviews';
import { auditLog } from '../../src/platform/db/tables';
import { reviewEdits, reviewQueue, reviews, vendorReplies } from '../../src/modules/reviews/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { Browser, makeEnv, type TestEnv } from '../helpers';
import { deskBrowser } from '../desk';

const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '3', part_ease_of_use: '4', part_support: '3', part_value: '4', part_features: '4', part_setup: 'na', recommend: '6',
  title: 'Good pipeline view for a small team',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};
const NEW_LIKES = 'The pipeline board shows every deal and its next step, and since the last update the phone app works offline too.';

/** A member's live review of this product. Writing goes through the form; publishing is set here, as a moderator would. */
async function liveReview(env: TestEnv, email: string, slug: string): Promise<{ b: Browser; id: string }> {
  const b = new Browser(env);
  await b.signIn(email, 'member', 'Kiran Shah');
  const page = await (await b.get(`/products/${slug}/write`)).text();
  const t = /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
  env.clock.advance(6 * 60_000);
  const res = await b.post(`/products/${slug}/write`, { ...valid, t });
  const id = res.headers.get('location')!.split('/').pop()!;
  const [row] = await env.deps.db.select().from(reviews).where(eq(reviews.publicId, id));
  await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.deps.now() }).where(eq(reviews.id, row!.id));
  await env.deps.db.delete(reviewQueue).where(eq(reviewQueue.reviewId, row!.id));
  return { b, id };
}
const edit = (over: Record<string, string> = {}) => ({ rating: '4', likes: NEW_LIKES, dislikes: valid.dislikes, reason: 'changed', offered: '', ...over });
const rowOf = async (env: TestEnv, id: string) => (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, id)))[0]!;
const editsOf = async (env: TestEnv, id: string) => env.deps.db.select().from(reviewEdits).where(eq(reviewEdits.reviewId, (await rowOf(env, id)).id));

describe('at launch, a person checks every edit', () => {
  let env: TestEnv;
  let n = 0;
  // Desk sessions end after a quiet spell, and these tests move the clock on, so each one signs in afresh.
  const moderator = () => deskBrowser(env, `mod${++n}`, 'Meera Iyer', 'moderator');
  beforeAll(async () => {
    env = await makeEnv();
  });
  afterAll(() => env.close());

  it('opens only for the writer, with the live review, its versions and the rules', async () => {
    const { b, id } = await liveReview(env, 'edit.one@kirantraders.example', 'saral-sales');
    const res = await b.get(`/account/reviews/${id}/edit`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Edit your Saral Sales review');
    expect(html).toContain('Live now');
    expect(html).toContain('Version 1 · 3 stars');
    expect(html).toContain('Rules for edits');
    expect(html).toContain('Delete it any time from My reviews');
    expect(html).toContain('noindex');
    expect(html).toContain('data-show-if="f-reason=asked"');
    const other = new Browser(env);
    await other.signIn('someone.else@kirantraders.example');
    expect((await other.get(`/account/reviews/${id}/edit`)).status).toBe(404);
    expect((await new Browser(env).get(`/account/reviews/${id}/edit`)).status).toBe(303);
    expect(await (await b.get('/account/reviews')).text()).toContain(`href="/account/reviews/${id}/edit"`);
  });

  it('keeps the live version up while the edit waits, then the desk publishes it', async () => {
    const { b, id } = await liveReview(env, 'edit.two@kirantraders.example', 'meghdoot-crm');
    const res = await b.post(`/account/reviews/${id}/edit`, edit());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/account/reviews/${id}/edit?sent=in_review`);
    const page = await (await b.get(res.headers.get('location')!)).text();
    expect(page).toContain('Your edit is in');
    expect(page).toContain('Being checked');
    expect((await rowOf(env, id)).likesText).toBe(valid.likes);
    expect(await (await new Browser(env).get('/products/meghdoot-crm/reviews?sort=recent')).text()).not.toContain('works offline too');

    const mod = await moderator();
    expect((await mod.post(`/reviews/${id}/take`, {})).headers.get('location')).toBe(`/reviews/${id}`);
    const desk = await (await mod.get(`/reviews/${id}`)).text();
    expect(desk).toContain(`Edit to review R-${id.toUpperCase()}`);
    expect(desk).toContain('My experience changed');
    expect(desk).toContain('works offline too');
    // The review's own decision form can't touch an edit.
    expect((await mod.post(`/reviews/${id}/decide`, { action: 'reject', rejectReason: 'fake', intent: 'send' })).headers.get('location')).toContain('done=gone');
    expect((await rowOf(env, id)).status).toBe('published');
    expect((await mod.post(`/reviews/${id}/take`, {})).status).toBe(303);
    const done = await mod.post(`/reviews/${id}/edit-decide`, { action: 'publish' });
    expect(done.headers.get('location')).toBe(`/reviews?done=edit_live&r=${id}`);

    const live = await rowOf(env, id);
    expect(live).toMatchObject({ rating: 4, likesText: NEW_LIKES, status: 'published', editAskedBy: null });
    expect(live.editedAt).not.toBeNull();
    const product = await (await new Browser(env).get('/products/meghdoot-crm/reviews?sort=recent')).text();
    expect(product).toContain('works offline too');
    expect(product).toMatch(/· Edited \d{1,2} [A-Z][a-z]{2} 2026/);
    expect(env.mailer.lastTo('edit.two@kirantraders.example', 'C08')?.subject).toBe('Your edit to the Meghdoot CRM review is live');
    const versions = await (await b.get(`/account/reviews/${id}/edit`)).text();
    expect(versions).toContain('Version 2 · 4 stars');
    expect(versions).toContain('Earlier');
  });

  it('keeps the live version when the desk turns the edit down', async () => {
    const { b, id } = await liveReview(env, 'edit.three@kirantraders.example', 'taara-crm');
    await b.post(`/account/reviews/${id}/edit`, edit({ reason: 'mistake' }));
    const mod = await moderator();
    await mod.post(`/reviews/${id}/take`, {});
    expect((await mod.post(`/reviews/${id}/edit-decide`, { action: 'reject' })).headers.get('location')).toBe(`/reviews?done=edit_kept&r=${id}`);
    expect((await rowOf(env, id)).likesText).toBe(valid.likes);
    expect(await (await b.get(`/account/reviews/${id}/edit`)).text()).toContain('Not published');
    expect(env.mailer.lastTo('edit.three@kirantraders.example', 'C08')).toBeUndefined();
  });

  it('replaces an edit still being checked, and refuses a fourth in 30 days with the date editing opens again', async () => {
    const { b, id } = await liveReview(env, 'edit.four@kirantraders.example', 'chakra-crm');
    await b.post(`/account/reviews/${id}/edit`, edit({ rating: '4' }));
    env.clock.advance(61 * 60_000);
    await b.post(`/account/reviews/${id}/edit`, edit({ rating: '2' }));
    let rows = await editsOf(env, id);
    expect(rows.map((r) => r.status).toSorted()).toEqual(['in_review', 'replaced']);
    expect(await env.deps.db.select().from(reviewQueue).where(eq(reviewQueue.reviewId, rows[0]!.reviewId))).toHaveLength(1);
    await b.post(`/account/reviews/${id}/edit`, edit({ rating: '1' }));
    const fourth = await b.post(`/account/reviews/${id}/edit`, edit({ rating: '5' }));
    expect(fourth.status).toBe(422);
    const first = rows.find((r) => r.status === 'replaced')!.createdAt;
    const opens = new Date(first.getTime() + 30 * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
    expect(await fourth.text()).toContain(`You can edit it again from ${opens}`);
    rows = await editsOf(env, id);
    expect(rows).toHaveLength(3);
  });

  it('never publishes an edit the business offered something for', async () => {
    const { b, id } = await liveReview(env, 'edit.five@kirantraders.example', 'patang-crm');
    const res = await b.post(`/account/reviews/${id}/edit`, edit({ reason: 'asked', offered: 'yes' }));
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('We can’t publish this edit');
    expect(html).toContain('trust@naiview.com');
    expect(await editsOf(env, id)).toHaveLength(0);
    const review = await rowOf(env, id);
    expect(await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'review.edit_refused'), eq(auditLog.target, `review:${review.id}`)))).toHaveLength(1);
  });

  it('labels an edit the business asked for, once it is live', async () => {
    const { b, id } = await liveReview(env, 'edit.six@kirantraders.example', 'neev-crm');
    expect((await b.post(`/account/reviews/${id}/edit`, edit({ reason: 'asked', offered: '' }))).status).toBe(422);
    await b.post(`/account/reviews/${id}/edit`, edit({ reason: 'asked', offered: 'no' }));
    const mod = await moderator();
    await mod.post(`/reviews/${id}/take`, {});
    await mod.post(`/reviews/${id}/edit-decide`, { action: 'publish' });
    expect(await (await new Browser(env).get('/products/neev-crm/reviews?sort=recent')).text()).toContain('Updated after Neev Apps asked');
  });

  it('closes a waiting edit when a report takes the review down', async () => {
    const { b, id } = await liveReview(env, 'edit.seven@kirantraders.example', 'hisaab-pro');
    await b.post(`/account/reviews/${id}/edit`, edit());
    const reader = new Browser(env);
    await reader.signIn('reader.one@kirantraders.example');
    await reader.post(`/reviews/${id}/report`, { reason: 'fake', details: 'The same words appear in three other reviews of this product this week.' });
    const mod = await moderator();
    const res = await mod.post(`/reports/${id}/decide`, { intent: 'send', outcome: 'remove', removeReason: 'fake', note: 'The same words appear in other reviews of this product.' });
    expect(res.headers.get('location')).toBe(`/reports?done=remove&r=${id}`);
    expect((await editsOf(env, id)).map((e) => e.status)).toEqual(['rejected']);
    expect(await env.deps.db.select().from(reviewQueue).where(eq(reviewQueue.reviewId, (await rowOf(env, id)).id))).toHaveLength(0);
    expect((await b.get(`/account/reviews/${id}/edit`)).headers.get('location')).toBe(`/reviews/sent/${id}`);
  });

  it('keeps earlier versions in the download, and erases them with the account even when the review stays', async () => {
    // The Meghdoot CRM review, whose edit went live for "My experience changed".
    const [live] = await env.deps.db.select().from(reviews).where(and(eq(reviews.likesText, NEW_LIKES), isNull(reviews.editAskedBy)));
    const id = (await editsOf(env, live!.publicId))[0]!;
    const author = id.authorId;
    const out = await reviewsExport(env.deps.db, author);
    expect(out.find((r) => r.yourEdits.length)?.yourEdits[0]).toMatchObject({ why: 'Experience changed', outcome: 'Published', before: { stars: 3 }, after: { stars: 4 } });
    await env.deps.db.transaction((tx) => eraseAuthor(tx, author, true, env.deps.now()));
    expect(await env.deps.db.select().from(reviewEdits).where(eq(reviewEdits.authorId, author))).toHaveLength(0);
    expect((await env.deps.db.select().from(reviews).where(eq(reviews.authorId, author)))[0]?.status).toBe('published');
  });
});

describe('once checks run alone (steady stage)', () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await makeEnv({ TRUST_STAGE: 'steady' });
  });
  afterAll(() => env.close());

  it('publishes a plain edit at once', async () => {
    const { b, id } = await liveReview(env, 'steady.one@kirantraders.example', 'saral-sales');
    const res = await b.post(`/account/reviews/${id}/edit`, edit());
    expect(res.headers.get('location')).toBe(`/account/reviews/${id}/edit?sent=published`);
    expect((await rowOf(env, id)).likesText).toBe(NEW_LIKES);
    expect(await (await b.get(res.headers.get('location')!)).text()).toContain('Your edit is live');
  });

  it('sends stars raised within 30 days of a reply to a moderator', async () => {
    const { b, id } = await liveReview(env, 'steady.two@kirantraders.example', 'patang-crm');
    const review = await rowOf(env, id);
    const [listing] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
    const now = env.deps.now();
    await env.deps.db.insert(vendorReplies).values({
      id: uuidv7(now.getTime()), reviewId: review.id, listingId: listing!.id, vendorId: listing!.vendorId!, vendorName: 'Patang Labs', body: 'Thank you. We fixed the exports.', status: 'published', createdAt: now,
    });
    env.clock.advance(5 * 86_400_000);
    const res = await b.post(`/account/reviews/${id}/edit`, edit({ rating: '5', reason: 'fixed' }));
    expect(res.headers.get('location')).toBe(`/account/reviews/${id}/edit?sent=in_review`);
    expect((await editsOf(env, id))[0]?.personFirst).toBe('stars_after_reply');
    expect(await (await b.get(res.headers.get('location')!)).text()).toContain('a moderator checks this edit before it goes live');
    expect((await rowOf(env, id)).rating).toBe(3);
  });

  it('publishes lower stars at once too', async () => {
    const { b, id } = await liveReview(env, 'steady.three@kirantraders.example', 'meghdoot-crm');
    const res = await b.post(`/account/reviews/${id}/edit`, edit({ rating: '2', reason: 'changed' }));
    expect(res.headers.get('location')).toBe(`/account/reviews/${id}/edit?sent=published`);
    expect((await rowOf(env, id)).rating).toBe(2);
  });
});
