/** A business's own team, whatever email they use, can't review its products, vote on their reviews or report them as a buyer. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { riskScores } from '../../src/modules/trust/tables';
import { listings } from '../../src/modules/catalog/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let reviewId: string;

beforeAll(async () => {
  env = await makeEnv();
  const [l] = await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, 'patang-crm'));
  const [r] = await env.deps.db.select({ publicId: reviews.publicId }).from(reviews).where(and(eq(reviews.listingId, l!.id), eq(reviews.status, 'published'))).limit(1);
  reviewId = r!.publicId;
});
afterAll(() => env.close());

const vendorOf = async (slug: string) => (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, slug)))[0]!.v!;

/** Signs in with a personal address and puts that account on a business's team. */
async function teamMember(email: string, slug: string, status: 'active' | 'requested' = 'active') {
  const b = new Browser(env);
  await b.signIn(email, 'member', 'Riya Kapoor');
  const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email)));
  await env.deps.db.insert(vendorMembers).values({ vendorId: await vendorOf(slug), userId: u!.id, role: 'editor', status });
  return { b, userId: u!.id };
}

const VALID = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '2', part_ease_of_use: '2', part_support: '2', part_value: '2', part_features: '2', part_setup: 'na', recommend: '3',
  title: 'Slow to set up and hard to report on',
  likes: 'The pipeline board is clear and the mobile app works on poor connections during field visits.',
  dislikes: 'Reports need the higher plan, exports lose formatting and support replies take two days.',
  problem: 'We tried to track enquiries from phone calls, but half of them never got an owner.',
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};

describe('a business’s own team', () => {
  it('can’t review its product, even from a personal address', async () => {
    const { b } = await teamMember('riya.home@gmail.com', 'patang-crm');
    const page = await b.get('/products/patang-crm/write');
    expect(page.status).toBe(403);
    expect(await page.text()).toContain('You’re on Patang Labs’s team on NaiView.');
    const sent = await b.post('/products/patang-crm/write', { ...VALID, t: 'x' });
    expect(sent.headers.get('location')).toBe('/products/patang-crm/write');
    // Other products are fine.
    expect((await b.get('/products/saral-books/write')).status).toBe(200);
  });

  it('can’t vote on its reviews or report them as a buyer', async () => {
    const { b } = await teamMember('dev.patang@gmail.com', 'patang-crm');
    const vote = await b.get(`/reviews/${reviewId}/helpful`);
    expect(vote.status).toBe(403);
    expect(await vote.text()).toContain('Votes from Patang Labs don’t count.');
    expect((await b.post(`/reviews/${reviewId}/helpful`, { vote: 'yes' })).status).toBe(403);
    const report = await b.get(`/reviews/${reviewId}/report`);
    expect(report.status).toBe(403);
    expect(await report.text()).toContain('You’re on Patang Labs’s team on NaiView.');
  });

  it('counts someone asking to join, and lets go of someone who left', async () => {
    const { b, userId } = await teamMember('asked.to.join@gmail.com', 'patang-crm', 'requested');
    expect((await b.get('/products/patang-crm/write')).status).toBe(403);
    await env.deps.db.update(vendorMembers).set({ status: 'removed' }).where(eq(vendorMembers.userId, userId));
    expect((await b.get('/products/patang-crm/write')).status).toBe(200);
  });
});

describe('a rival business’s team', () => {
  it('may review, but a low rating goes to a person', async () => {
    const { b } = await teamMember('arvind.home@gmail.com', 'meghdoot-crm');
    env.clock.advance(5 * 60_000);
    const page = await (await b.get('/products/patang-crm/write')).text();
    const t = /name="t" value="([^"]+)"/.exec(page)![1]!;
    env.clock.advance(6 * 60_000);
    const res = await b.post('/products/patang-crm/write', { ...VALID, t });
    expect(res.headers.get('location')).toMatch(/^\/reviews\/sent\/[0-9a-z]{8}$/);
    const publicId = res.headers.get('location')!.split('/').pop()!;
    const [row] = await env.deps.db.select({ id: reviews.id, status: reviews.status }).from(reviews).where(eq(reviews.publicId, publicId));
    expect(row!.status).toBe('in_review');
    const [score] = await env.deps.db.select({ codes: riskScores.reasonCodes }).from(riskScores).where(eq(riskScores.reviewId, row!.id));
    expect(score!.codes.map((x) => x.code)).toContain('R346_RIVAL_TEAM_MEMBER');
  });
});
