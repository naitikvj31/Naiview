/** G08: the first time reviewers confirm a promise, the business's owners and admins hear once, with where to get the badge. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { needsOf } from '../../src/modules/catalog';
import { listings } from '../../src/modules/catalog/tables';
import { NEEDS, promiseState, statsFor } from '../../src/modules/discovery';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { answersToKeep } from '../../src/modules/promises/badges-page';
import { uuidv7 } from '../../src/platform/crypto';
import { emit } from '../../src/platform/store';
import { Browser, failFirst, makeEnv, type TestEnv } from '../helpers';

const OWNER = 'riya@patangcrm.example';
const ADMIN = 'asha@patangcrm.example';
const EDITOR = 'kunal@patangcrm.example';

let env: TestEnv;
let listing: typeof listings.$inferSelect;
let writers = 0;
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const g08 = () => env.mailer.sent.filter((m) => m.kind === 'G08');

/** `n` more live reviews that say the need works, then the event one of them going live sends. */
async function confirm(needId: string, n: number, deps = env.deps) {
  const [base] = await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing.id), eq(reviews.status, 'published'))).limit(1);
  let last = base!.id;
  for (let i = 0; i < n; i++) {
    // A real person each: one review per person per product, and the writer gets notes about it.
    const email = `writer${++writers}@chaiwala.example`;
    await new Browser(env).signIn(email, 'member', `Writer ${writers}`);
    last = uuidv7();
    await env.deps.db.insert(reviews).values({ ...base!, id: last, publicId: last.replace(/-/g, '').slice(-8), authorId: await idOf(email), needAnswers: { [needId]: true }, publishedAt: env.deps.now() });
  }
  await emit(env.deps.db, 'review.published', { reviewId: last, listingId: listing.id }, env.deps.now());
  await createEventBus().drainAll(deps);
}

beforeAll(async () => {
  env = await makeEnv();
  for (const [email, name] of [[OWNER, 'Riya Kapoor'], [ADMIN, 'Asha Menon'], [EDITOR, 'Kunal Shah']] as const) await new Browser(env).signIn(email, 'business', name);
  listing = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
  await env.deps.db.insert(vendorMembers).values([
    { vendorId: listing.vendorId!, userId: await idOf(ADMIN), role: 'admin', status: 'active' },
    { vendorId: listing.vendorId!, userId: await idOf(EDITOR), role: 'editor', status: 'active' },
  ]);
});
afterAll(() => env.close());

describe('a promise badge earned', () => {
  it('is emailed once, to the owners and admins, when reviewers first confirm it', async () => {
    const answers = (await statsFor(env.deps.db, [listing.id])).get(listing.id)?.needs ?? {};
    const need = (await needsOf(env.deps.db, listing.primaryCategoryId)).find((n) => promiseState(answers[n.id]) !== 'kept')!;
    // Only this promise, so the email is about it alone.
    await env.deps.db.update(listings).set({ promises: [need.id] }).where(eq(listings.id, listing.id));
    const { yes, total } = answers[need.id] ?? { yes: 0, total: 0 };
    let k = 0;
    while (total + k < NEEDS.promiseAnswers || (yes + k) / (total + k) < NEEDS.kept) k++;

    await confirm(need.id, k - 1);
    expect(g08()).toHaveLength(0);

    // One of the two fails at first: it is tried again, and the other isn't sent twice.
    await confirm(need.id, 1, failFirst(env.deps, 'G08'));
    expect(g08().map((m) => m.to).sort()).toEqual([ADMIN, OWNER]);
    const [mail] = g08();
    expect(mail!.subject).toBe(`Patang CRM earned a badge: Promise kept: ${need.name}`);
    expect(mail!.text).toContain(`${yes + k} of ${total + k} reviewers saying it works`);
    expect(mail!.text).toContain(`/business/listings/patang-crm/badges?show=promise-${need.slug}`);

    await confirm(need.id, 1);
    expect(g08()).toHaveLength(2);

    // The email's link opens with that badge picked, its code ready, and the promise under Earned.
    const owner = new Browser(env);
    await owner.signIn(OWNER, 'business');
    const html = await (await owner.get(`/business/listings/patang-crm/badges?show=promise-${need.slug}`)).text();
    expect(html).toContain('Earned (2)');
    expect(html).toContain(`<option value="promise-${need.slug}" selected=""`);
    expect(html).toContain(`<h3 class="h3">${need.name}</h3>`);
    expect(html).toContain(`/badge/patang-crm/${need.slug}.svg&quot;`);
    expect(html).toContain('Every promise you made is kept.');
  });

  it('says how far a promise is from its badge, in answers that agree', () => {
    expect(answersToKeep(undefined)).toBe(5);
    expect(answersToKeep({ yes: 4, total: 4 })).toBe(1);
    expect(answersToKeep({ yes: 7, total: 10 })).toBe(5);
    expect(answersToKeep({ yes: 8, total: 10 })).toBe(0);
  });

  it('keeps every badge on one page, for the business that owns the listing only', async () => {
    const owner = new Browser(env);
    await owner.signIn(OWNER, 'business');
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain('href="/business/listings/patang-crm/badges"');
    const html = await (await owner.get('/business/listings/patang-crm/badges?show=rating')).text();
    expect(html.match(/never be bought/g)).toHaveLength(1);
    expect(html).toContain('src="/badge/patang-crm.svg"');
    expect(html).toContain('Next awards');
    for (const detail of ['promises', 'awards', 'widget']) expect(html).toContain(`href="/business/listings/patang-crm/${detail}"`);
    for (const old of ['promises', 'awards', 'badge']) expect((await owner.get(`/business/listings/patang-crm/${old}`)).status, old).toBe(200);
    expect((await owner.get('/business/listings/saral-sales/badges')).status).toBe(404);
    expect((await new Browser(env).get('/business/listings/patang-crm/badges')).status).toBe(303);
  });
});
