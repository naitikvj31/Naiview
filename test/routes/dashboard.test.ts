/** Business dashboard (S03): numbers from live reviews, counted visits and requests; health; and what needs the team. */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { clicks, leads } from '../../src/modules/commerce/tables';
import { reviews, vendorReplies } from '../../src/modules/reviews/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const PAGE = '/business/listings/patang-crm';
const DAY = 86_400_000;
let env: TestEnv;
let owner: Browser;
let listing: typeof listings.$inferSelect;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
  listing = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
});
afterAll(() => env.close());

const html = async () => (await owner.get(PAGE)).text();
const tile = (page: string, label: string) => new RegExp(`${label}</span><span class="n">([^<]+)</span><span class="l">([^<]*)<`).exec(page)?.slice(1);
const live = async () => env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing.id), eq(reviews.status, 'published')));

async function addReview(daysAgo: number, rating = 5) {
  const [base] = await live();
  const id = uuidv7();
  await env.deps.db.insert(reviews).values({ ...base!, id, publicId: id.replace(/-/g, '').slice(-8), authorId: uuidv7(), rating, verificationLevel: 1, publishedAt: new Date(env.clock.now.getTime() - daysAgo * DAY) });
  return id;
}

describe('the business dashboard', () => {
  it('shows rating, new reviews and the health parts from live reviews', async () => {
    const rows = await live();
    const page = await html();
    const avg = (rows.reduce((t, r) => t + r.rating, 0) / rows.length).toFixed(1);
    expect(tile(page, 'Rating')).toEqual([avg, `${rows.length} live reviews`]);
    const recent = rows.filter((r) => r.publishedAt!.getTime() >= env.clock.now.getTime() - 30 * DAY).length;
    expect(tile(page, 'New reviews, 30 days')?.[0]).toBe(String(recent));
    expect(page).toContain('Reputation health');
    for (const part of ['Rating quality', 'Recent reviews', 'Reply speed', 'Proof of use', 'Profile complete']) expect(page).toContain(part);
    expect(page).toContain('It never changes your rating, your rank or your place on a Trust Map.');
    const proof = Math.round((rows.filter((r) => r.verificationLevel >= 2).length / rows.length) * 100);
    expect(page).toMatch(new RegExp(`Proof of use</span><span class="strong">${proof} of 100<`));
    expect(page).toContain('Reviews published per week');
    expect(page).toContain('Show as a table');
  });

  it('counts a new review in this week and in the last 30 days', async () => {
    const before = Number(tile(await html(), 'New reviews, 30 days')![0]);
    const weekCell = (page: string) => Number(/<tr><td>[^<]+<\/td><td class="num">(\d+)<\/td><\/tr><\/tbody>/.exec(page)![1]);
    const lastWeek = weekCell(await html());
    await addReview(2);
    const page = await html();
    expect(Number(tile(page, 'New reviews, 30 days')![0])).toBe(before + 1);
    expect(weekCell(page)).toBe(lastWeek + 1);
  });

  it('shows counted visits and requests, with the 30 days before', async () => {
    const at = (days: number) => new Date(env.clock.now.getTime() - days * DAY);
    const click = (days: number, counted = true) => ({ id: uuidv7(), linkId: 'lnk_PATNG1', listingId: listing.id, fromPage: 'listing', counted, notCountedReason: counted ? null : 'bot', tracked: true, deviceClass: 'desktop', createdAt: at(days) });
    await env.deps.db.insert(clicks).values([click(1), click(3), click(5), click(4, false), click(40), click(70)]);
    await env.deps.db.insert(leads).values({ id: uuidv7(), publicId: 'DASHLEAD1', listingId: listing.id, vendorId: listing.vendorId!, kind: 'demo', detailsEnc: null, status: 'new', createdAt: at(2), updatedAt: at(2) });
    const page = await html();
    expect(tile(page, 'Website visits, 30 days')).toEqual(['3', 'Up from 1']);
    expect(tile(page, 'Buyer requests, 30 days')).toEqual(['1', '1 still new']);
    expect(page).toContain('1 buyer request is still new');
    expect(page).toContain(`href="${PAGE}/leads"`);
  });

  it('lists reviews waiting for a reply until they have one', async () => {
    await addReview(1);
    expect(await html()).toMatch(/\d+ reviews? (is|are) waiting for a reply/);
    const waiting = await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing.id), eq(reviews.status, 'published')));
    for (const r of waiting) {
      const [has] = await env.deps.db.select().from(vendorReplies).where(eq(vendorReplies.reviewId, r.id));
      if (!has) await env.deps.db.insert(vendorReplies).values({ id: uuidv7(), reviewId: r.id, listingId: listing.id, vendorId: listing.vendorId!, vendorName: 'Patang Labs', body: 'Thanks for writing this.', status: 'published', createdAt: env.clock.now });
    }
    expect(await html()).not.toContain('waiting for a reply');
  });

  it('offers listing fixes only to people who may edit it', async () => {
    await env.deps.db.update(listings).set({ attributes: {} }).where(eq(listings.id, listing.id));
    expect(await html()).toMatch(/Your profile is \d+% complete\. Add /);
    const owners = and(eq(vendorMembers.vendorId, listing.vendorId!), eq(vendorMembers.role, 'owner'));
    const ids = (await env.deps.db.select({ id: vendorMembers.userId }).from(vendorMembers).where(owners)).map((m) => m.id);
    await env.deps.db.update(vendorMembers).set({ role: 'analyst' }).where(owners);
    const page = await html();
    expect(page).toContain('Reputation health');
    expect(page).not.toContain('Your profile is');
    await env.deps.db.update(vendorMembers).set({ role: 'owner' }).where(and(eq(vendorMembers.vendorId, listing.vendorId!), inArray(vendorMembers.userId, ids)));
  });

  it('is the team’s only: another company gets 404', async () => {
    const rival = new Browser(env);
    await rival.signIn('arvind@meghdoot.example', 'business');
    expect((await rival.get(PAGE)).status).toBe(404);
  });
});
