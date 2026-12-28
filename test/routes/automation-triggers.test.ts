/** What sets an automation off: decisions a business may hear about, awards on their day, kept promises and buyers' requests. Webhooks show what leaves. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { runAutomations } from '../../src/modules/automations';
import { setHook } from '../../src/modules/automations/connect';
import { createAutomation } from '../../src/modules/automations/service';
import { runs, type Trigger } from '../../src/modules/automations/tables';
import { needsOf } from '../../src/modules/catalog';
import { listings } from '../../src/modules/catalog/tables';
import { AWARD_KINDS, nextSeason } from '../../src/modules/discovery/awards-domain';
import { awardWins, listingStats } from '../../src/modules/discovery/tables';
import { users } from '../../src/modules/identity/tables';
import { reviewDecisions, reviewReports, reviews } from '../../src/modules/reviews/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { emit } from '../../src/platform/store';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const [K1, K2] = AWARD_KINDS as [(typeof AWARD_KINDS)[0], (typeof AWARD_KINDS)[0]];
let env: TestEnv;
let listing: typeof listings.$inferSelect;
let ownerId: string;
let review: typeof reviews.$inferSelect;

const tell = async (topic: string, payload: Record<string, unknown>) => {
  await emit(env.deps.db, topic, payload, env.clock.now);
  await createEventBus().drainAll(env.deps);
  await runAutomations(env.deps);
};
const events = () => env.hooks.sent.map((x) => JSON.parse(x.body) as { type: string; data: Record<string, Record<string, unknown>> });

beforeAll(async () => {
  env = await makeEnv();
  await new Browser(env).signIn('riya@patangcrm.example', 'business');
  ownerId = (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'riya@patangcrm.example'))))[0]!.id;
  listing = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
  review = (await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing.id), eq(reviews.status, 'published'))).limit(1))[0]!;
  const by = { listing, userId: ownerId };
  expect((await setHook(env.deps, by, 'https://hooks.patangcrm.example/')).ok).toBe(true);
  for (const trigger of ['decided', 'earned', 'request'] as Trigger[]) {
    expect((await createAutomation(env.deps, by, 'Asia/Kolkata', trigger, { trigger, setting: {}, checks: {}, waitHours: 0, actions: [{ kind: 'webhook' }] })).kind).toBe('saved');
  }
});
beforeEach(() => void (env.hooks.sent.length = 0));
afterAll(() => env.close());

describe('decisions', () => {
  const decision = async (appealId: string | null) => {
    const id = uuidv7();
    await env.deps.db.insert(reviewDecisions).values({ id, publicId: id.slice(-8), reviewId: review.id, appealId, action: 'publish', decidedBy: ownerId, decidedAt: env.clock.now });
    return id;
  };

  it('says nothing about a report the business didn’t send', async () => {
    await tell('report.decided', { reviewId: review.id, outcome: 'keep', reportIds: [uuidv7()], business: false });
    expect(events()).toEqual([]);
  });

  it('says nothing about an appeal that wasn’t against the business’s own request', async () => {
    await tell('review.decided', { decisionId: await decision(uuidv7()) });
    await tell('review.decided', { decisionId: await decision(null) });
    expect(events()).toEqual([]);
  });

  it('tells once how a removal request ended, then how the appeal after it did', async () => {
    const reportId = uuidv7();
    await env.deps.db.insert(reviewReports).values({ id: reportId, reviewId: review.id, listingId: listing.id, reporterId: ownerId, reporterKind: 'vendor', reason: 'fake', details: 'x', priority: 'standard', status: 'upheld', dueAt: env.clock.now, createdAt: env.clock.now, decidedAt: env.clock.now });
    const payload = { reviewId: review.id, outcome: 'remove', reportIds: [reportId], business: true };
    await tell('report.decided', payload);
    await tell('report.decided', payload);
    expect(events().map((e) => e.data.decision)).toEqual([{ about: 'removal_request', review_id: review.publicId, outcome: 'removed' }]);
    env.clock.advance(1000);
    await tell('review.decided', { decisionId: await decision(uuidv7()) });
    expect(events().at(-1)!.data.decision).toEqual({ about: 'appeal', review_id: review.publicId, outcome: 'put_back' });
  });
});

describe('awards and promises', () => {
  it('waits for the day an award is announced, and stays quiet if it’s taken back', async () => {
    const season = nextSeason(env.clock.now);
    const win = { seasonId: season.id, categoryId: listing.primaryCategoryId, listingId: listing.id, value: 4.6, count: 30, announceAt: season.announceAt, shownUntil: new Date(season.announceAt.getTime() + 365 * DAY) };
    await env.deps.db.insert(awardWins).values([{ ...win, code: 'NVTEST01', kind: K1 }, { ...win, code: 'NVTEST02', kind: K2 }]);
    await tell('awards.approved', { seasonId: season.id });
    expect(events()).toEqual([]);
    await env.deps.db.update(awardWins).set({ removedAt: env.clock.now }).where(eq(awardWins.code, 'NVTEST02'));
    env.clock.now = new Date(season.announceAt.getTime() + 60_000);
    await runAutomations(env.deps);
    expect(events().map((e) => e.type)).toEqual(['award.earned']);
    expect((await env.deps.db.select().from(runs).where(eq(runs.state, 'skipped'))).map((r) => r.note)).toEqual(['The award was taken back.']);
  });

  it('tells about a kept promise once, though the event comes once per person', async () => {
    const need = (await needsOf(env.deps.db, listing.primaryCategoryId))[0]!;
    await env.deps.db.update(listings).set({ promises: [need.id] }).where(eq(listings.id, listing.id));
    await env.deps.db.update(listingStats).set({ needs: { [need.id]: { yes: 40, total: 41 } } }).where(eq(listingStats.listingId, listing.id));
    for (const userId of [ownerId, uuidv7()]) await tell('promise.kept', { listingId: listing.id, needId: need.id, userId });
    expect(events().map((e) => e.data.promise)).toEqual([{ name: need.name, yes: 40, answers: 41 }]);
  });
});

describe('a buyer’s request', () => {
  it('says that one came and what for, never who', async () => {
    const b = new Browser(env);
    await b.signIn('kavya@buyers.example', 'member', 'Kavya Raman');
    await b.post('/products/patang-crm/demo', { kind: 'demo', company: 'Lotus Prints', phone: '+91 98200 12345', message: 'The shared inbox, for 6 people.', consent: 'yes' });
    await createEventBus().drainAll(env.deps);
    await runAutomations(env.deps);
    expect(events().map((e) => [e.type, e.data.request!.kind])).toEqual([['request.created', 'Product demo']]);
    expect(env.hooks.sent[0]!.body).not.toMatch(/kavya|lotus|98200|inbox/i);
  });
});
