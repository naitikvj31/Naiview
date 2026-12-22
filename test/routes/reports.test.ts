/** Reports on published reviews (section 49 K04, section 26): who may report, what is kept, and that filing a report never hides a review by itself. */
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { reviewReports, reviews } from '../../src/modules/reviews/tables';
import { outbox } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let buyer: Browser;
beforeAll(async () => {
  env = await makeEnv();
  buyer = new Browser(env);
  await buyer.signIn('kavya@vidyacoaching.example');
});
afterAll(() => env.close());

const liveReviews = async (slug: string) => {
  const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, slug));
  return env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, l!.id), eq(reviews.status, 'published'))).orderBy(desc(reviews.publishedAt));
};
const userId = async (email: string) => {
  const hash = await env.deps.keys.hash('email', email);
  return (await env.deps.db.select().from(users).where(eq(users.emailHash, hash)))[0]!.id;
};
const reportsOn = (reviewId: string) => env.deps.db.select().from(reviewReports).where(eq(reviewReports.reviewId, reviewId));
const good = 'The writer says they used it for two years, but the product launched six months ago.';

describe('a buyer reports a review', () => {
  it('asks people to sign in first', async () => {
    const [r] = await liveReviews('saral-sales');
    const res = await new Browser(env).get(`/reviews/${r!.publicId}/report`);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/signin/);
  });

  it('shows the form, and keeps what was typed when something is missing', async () => {
    const [r] = await liveReviews('saral-sales');
    const page = await buyer.get(`/reviews/${r!.publicId}/report`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Report this review');
    expect(html).toContain('It looks fake, or the writer never used this product');
    expect(html).not.toContain('The writer asked for money'); // business-only reason
    expect(html).toContain('noindex, nofollow');

    const bad = await buyer.post(`/reviews/${r!.publicId}/report`, { reason: 'extortion', details: 'Too short.' });
    expect(bad.status).toBe(422);
    const body = await bad.text();
    expect(body).toContain('Choose what is wrong with this review.');
    expect(body).toContain('at least 20 characters');
    expect(body).toContain('Too short.');
    expect(await reportsOn(r!.id)).toHaveLength(0);
  });

  it('files one report per person, leaves the review live and tells the Trust desk', async () => {
    const [r] = await liveReviews('saral-sales');
    const res = await buyer.post(`/reviews/${r!.publicId}/report`, { reason: 'fake', details: good });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/reviews/${r!.publicId}/report?sent=1`);
    expect(await (await buyer.get(res.headers.get('location')!)).text()).toContain('Report sent');

    const [report] = await reportsOn(r!.id);
    expect(report).toMatchObject({ reason: 'fake', reporterKind: 'member', priority: 'standard', status: 'open', details: good });
    expect(report!.dueAt.getTime()).toBeGreaterThan(env.clock.now.getTime() + 5 * 86_400_000 - 1);
    // Still live, still on the product page.
    expect((await env.deps.db.select().from(reviews).where(eq(reviews.id, r!.id)))[0]!.status).toBe('published');
    expect(await (await buyer.get('/products/saral-sales/reviews')).text()).toContain(`id="r-${r!.publicId}"`);
    expect((await env.deps.db.select().from(outbox).where(eq(outbox.topic, 'review.reported'))).length).toBeGreaterThan(0);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();

    // Again: no second report.
    const again = await buyer.post(`/reviews/${r!.publicId}/report`, { reason: 'abuse', details: good });
    expect(again.headers.get('location')).toBe(`/reviews/${r!.publicId}/report`);
    expect(await (await buyer.get(`/reviews/${r!.publicId}/report`)).text()).toContain('You already reported this review');
    expect(await reportsOn(r!.id)).toHaveLength(1);
  });

  it('puts personal details on the 24-hour track', async () => {
    const [, r] = await liveReviews('saral-sales');
    await buyer.post(`/reviews/${r!.publicId}/report`, { reason: 'personal_data', details: 'It names our accountant and gives her mobile number in full.' });
    const [report] = await reportsOn(r!.id);
    expect(report!.priority).toBe('urgent');
    expect(report!.dueAt.getTime() - report!.createdAt.getTime()).toBe(24 * 3_600_000);
  });

  it('does not let the writer report their own review', async () => {
    const [, , r] = await liveReviews('saral-sales');
    await env.deps.db.update(reviews).set({ authorId: await userId('kavya@vidyacoaching.example') }).where(eq(reviews.id, r!.id));
    const res = await buyer.get(`/reviews/${r!.publicId}/report`);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('This is your review');
    expect((await buyer.post(`/reviews/${r!.publicId}/report`, { reason: 'fake', details: good })).status).toBe(403);
    expect(await reportsOn(r!.id)).toHaveLength(0);
  });

  it('sends the business to its own account instead', async () => {
    const staff = new Browser(env);
    await staff.signIn('kiran@saralsales.example');
    const [, , , r] = await liveReviews('saral-sales');
    const res = await staff.get(`/reviews/${r!.publicId}/report`);
    expect(res.status).toBe(403);
    const html = await res.text();
    expect(html).toContain('Report it from your business account');
    expect(html).toContain('/business/claim/saral-sales'); // not claimed yet
    expect((await staff.post(`/reviews/${r!.publicId}/report`, { reason: 'fake', details: good })).status).toBe(403);
  });

  it('answers 404 for a review that is not live or does not exist', async () => {
    const [r] = await liveReviews('neev-crm');
    await env.deps.db.update(reviews).set({ status: 'removed' }).where(eq(reviews.id, r!.id));
    expect((await buyer.get(`/reviews/${r!.publicId}/report`)).status).toBe(404);
    expect((await buyer.post(`/reviews/${r!.publicId}/report`, { reason: 'fake', details: good })).status).toBe(404);
    expect((await buyer.get('/reviews/zzzzzzzz/report')).status).toBe(404);
    expect((await buyer.get('/reviews/NOT-AN-ID/report')).status).toBe(404);
  });

  it('keeps a review hidden for checking off public pages, and out of new reports', async () => {
    const [, , , , , , r] = await liveReviews('saral-sales');
    await env.deps.db.update(reviews).set({ status: 'flagged' }).where(eq(reviews.id, r!.id));
    expect(await (await buyer.get('/products/saral-sales/reviews')).text()).not.toContain(`id="r-${r!.publicId}"`);
    expect((await buyer.get(`/reviews/${r!.publicId}/report`)).status).toBe(404);
    await env.deps.db.update(reviews).set({ status: 'published' }).where(eq(reviews.id, r!.id));
  });

  it('refuses a report without the form token', async () => {
    const [, , , , r] = await liveReviews('saral-sales');
    expect((await buyer.post(`/reviews/${r!.publicId}/report`, { reason: 'fake', details: good }, { csrf: null })).status).toBe(403);
    expect(await reportsOn(r!.id)).toHaveLength(0);
  });

  it('allows 10 reports a day per person', async () => {
    const b = new Browser(env);
    await b.signIn('mohan@ganitbooks-user.example');
    const list = await liveReviews('patang-crm');
    for (const r of list.slice(0, 10)) expect((await b.post(`/reviews/${r.publicId}/report`, { reason: 'other', details: good })).status).toBe(303);
    expect((await b.post(`/reviews/${list[10]!.publicId}/report`, { reason: 'other', details: good })).status).toBe(429);
  });
});

describe('the business reports a review of its own listing', () => {
  let owner: Browser;
  beforeAll(async () => {
    owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
  });

  it('uses the business reasons and keeps the review live', async () => {
    const [r] = await liveReviews('patang-crm');
    const url = `/business/listings/patang-crm/reviews/${r!.publicId}/report`;
    const page = await (await owner.get(url)).text();
    expect(page).toContain('Report a review to the Trust desk');
    expect(page).toContain('The writer asked for money or favours to change it');
    expect(page).not.toContain('It looks fake, or the writer never used this product'); // member-only reason

    expect((await owner.post(url, { reason: 'fake', details: good })).status).toBe(422);
    const res = await owner.post(url, { reason: 'extortion', details: 'The writer emailed us asking for a free year in return for a better rating.' });
    expect(res.headers.get('location')).toBe(`${url}?sent=1`);
    const mine = (await reportsOn(r!.id)).find((x) => x.reporterKind === 'vendor');
    expect(mine).toMatchObject({ reason: 'extortion', priority: 'urgent', status: 'open' });
    expect((await env.deps.db.select().from(reviews).where(eq(reviews.id, r!.id)))[0]!.status).toBe('published');
    // The inbox links each review to this form.
    expect(await (await owner.get('/business/listings/patang-crm/reviews?show=all')).text()).toContain(`${url}"`);
  });

  it('keeps other companies out', async () => {
    const other = new Browser(env);
    await other.signIn('arvind@meghdoot.example', 'business');
    const [r] = await liveReviews('patang-crm');
    expect((await other.get(`/business/listings/patang-crm/reviews/${r!.publicId}/report`)).status).toBe(404);
    // Their own listing in the address, another listing's review: still 404.
    expect((await other.post(`/business/listings/meghdoot-crm/reviews/${r!.publicId}/report`, { reason: 'not_customer', details: good })).status).toBe(404);
    const arvind = await userId('arvind@meghdoot.example');
    expect((await reportsOn(r!.id)).filter((x) => x.reporterId === arvind)).toHaveLength(0);
  });
});
