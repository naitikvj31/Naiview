/** Deleting your own review (K05): confirm, then it goes with everything about it, and the audit log keeps that it did. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reviewQueue, reviews } from '../../src/modules/reviews/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '2', part_ease_of_use: '3', part_support: '2', part_value: '2', part_features: '3', part_setup: 'na', recommend: '3',
  title: 'Slow support for a small team like ours',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'Support took four days to answer a billing question and the export loses formatting every time.',
  problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};

let env: TestEnv;
let writer: Browser;
let id = '';

const rowOf = async (publicId: string) => (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, publicId)))[0];

beforeAll(async () => {
  env = await makeEnv();
  writer = new Browser(env);
  await writer.signIn('tara@lotusretail.example', 'member', 'Tara Bose');
  const page = await (await writer.get('/products/saral-sales/write')).text();
  const t = /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
  env.clock.advance(6 * 60_000);
  const res = await writer.post('/products/saral-sales/write', { ...valid, t });
  id = res.headers.get('location')!.split('/').pop()!;
  const row = (await rowOf(id))!;
  await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.deps.now() }).where(eq(reviews.id, row.id));
  await env.deps.db.delete(reviewQueue).where(eq(reviewQueue.reviewId, row.id));
});
afterAll(() => env.close());

describe('deleting your own review', () => {
  it('is offered on My reviews and asks to confirm, only to the writer', async () => {
    const mine = await (await writer.get('/account/reviews')).text();
    expect(mine).toContain(`href="/account/reviews/${id}/delete"`);
    expect(mine).toContain('aria-label="Delete your Saral Sales review"');
    const page = await (await writer.get(`/account/reviews/${id}/delete`)).text();
    expect(page).toContain('Delete your Saral Sales review?');
    expect(page).toContain('It leaves the product page within 15 minutes and the rating updates.');
    const unticked = await writer.post(`/account/reviews/${id}/delete`, {});
    expect(unticked.status).toBe(422);
    expect(await unticked.text()).toContain('Tick the box to confirm, then press Delete review.');
    const other = new Browser(env);
    await other.signIn('dev@lotusretail.example', 'member', 'Dev Rao');
    expect((await other.get(`/account/reviews/${id}/delete`)).status).toBe(404);
    expect((await other.post(`/account/reviews/${id}/delete`, { confirm: 'yes' })).status).toBe(404);
    expect(await rowOf(id)).toBeDefined();
  });

  it('takes it off the product page, keeps a record without its words, and lets them write again', async () => {
    expect(await (await new Browser(env).get('/products/saral-sales/reviews?sort=recent')).text()).toContain(valid.title);
    const res = await writer.post(`/account/reviews/${id}/delete`, { confirm: 'yes' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/account/reviews');
    expect(await (await writer.get('/account/reviews')).text()).toContain('Review deleted. The product page and its rating update within 15 minutes.');
    expect(await rowOf(id)).toBeUndefined();
    expect(await (await new Browser(env).get('/products/saral-sales/reviews?sort=recent')).text()).not.toContain(valid.title);
    const [log] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'review.deleted_by_writer'));
    expect(log!.detail).toMatchObject({ status: 'published', rating: 2 });
    expect(JSON.stringify(log)).not.toContain(valid.title);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
    // C09, so a review deleted from a stolen session doesn't go unnoticed.
    const mail = env.mailer.lastTo('tara@lotusretail.example', 'C09')!;
    expect(mail.subject).toBe('You withdrew your review of Saral Sales');
    expect(mail.text).toContain(`R-${id.toUpperCase()}`);
    expect(mail.text).toContain('Secure your account');
    expect(mail.text).not.toContain(valid.title);
    expect((await writer.get(`/account/reviews/${id}/delete`)).status).toBe(404);
    expect((await writer.get('/products/saral-sales/write')).status).toBe(200);
  });

  it('isn’t offered for a review we took down, which keeps its public note', async () => {
    const page = await (await writer.get('/products/saral-sales/write')).text();
    const t = /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
    env.clock.advance(6 * 60_000);
    const again = (await writer.post('/products/saral-sales/write', { ...valid, t })).headers.get('location')!.split('/').pop()!;
    await env.deps.db.update(reviews).set({ status: 'removed' }).where(and(eq(reviews.publicId, again)));
    expect(await (await writer.get('/account/reviews')).text()).not.toContain(`/account/reviews/${again}/delete`);
    expect((await writer.get(`/account/reviews/${again}/delete`)).status).toBe(404);
  });
});
