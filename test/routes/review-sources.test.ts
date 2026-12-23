/** Review sources (Z07): the desk sees the split and the watch list; only a trust lead corrects a source, with a reason. */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { listingStats } from '../../src/modules/discovery/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const REASON = 'The reviewer showed the invite email the business sent them.';

let env: TestEnv;
let lead: Browser;
let admin: Browser;
let mod: Browser;
beforeAll(async () => {
  env = await makeEnv();
  [lead, admin, mod] = [
    await deskBrowser(env, 'tanvi', 'Tanvi Kulkarni', 'trust_lead'),
    await deskBrowser(env, 'dev', 'Dev Menon', 'admin'),
    await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator'),
  ];
});
afterAll(() => env.close());

const listingOf = async (slug: string) => (await env.deps.db.select().from(listings).where(eq(listings.slug, slug)))[0]!;
const liveOf = (listingId: string) =>
  env.deps.db.select({ id: reviews.id, publicId: reviews.publicId, source: reviews.source }).from(reviews).where(and(eq(reviews.listingId, listingId), eq(reviews.status, 'published')));
const page = async (b: Browser) => (await b.get('/review-sources')).text();

describe('review sources', () => {
  it('shows trust leads and admins the split; moderators can’t open it', async () => {
    const html = await page(lead);
    expect(html).toContain('<h1 class="h1">Review sources</h1>');
    expect(html).toContain('href="/review-sources"');
    expect(html).toContain('By category, last 90 days');
    expect(html).toContain('How we label every review');
    expect(html).toContain('Correct the source');
    const all = await env.deps.db.$count(reviews, eq(reviews.status, 'published'));
    const organic = await env.deps.db.$count(reviews, and(eq(reviews.status, 'published'), eq(reviews.source, 'organic')));
    expect(html).toContain(`${all === organic ? 100 : Math.round((organic / all) * 100)}%`);
    expect(html).toContain('Nothing on the watch list.');

    const adminHtml = await page(admin);
    expect(adminHtml).toContain('Only a Trust lead can correct a review’s source.');
    expect(adminHtml).not.toContain('Correct the source');
    expect((await admin.post('/review-sources/correct', { review: 'R-AB12CD34', to: 'invited', reason: REASON })).status).toBe(403);
    expect((await mod.get('/review-sources')).status).toBe(403);
  });

  it('lists a business over the incentive limit and one with no organic reviews lately', async () => {
    const recent = new Date(env.clock.now.getTime() - 10 * DAY);
    const over = await listingOf('patang-crm');
    const overIds = (await liveOf(over.id)).map((r) => r.id);
    expect(overIds.length).toBeGreaterThanOrEqual(3);
    await env.deps.db.update(reviews).set({ publishedAt: recent, source: 'organic' }).where(inArray(reviews.id, overIds));
    await env.deps.db.update(reviews).set({ source: 'incentivized' }).where(inArray(reviews.id, overIds.slice(0, Math.floor(overIds.length / 2) + 1)));

    // The busiest other listing: every review recent and invited.
    let quiet = over;
    let quietIds: string[] = [];
    for (const l of await env.deps.db.select().from(listings)) {
      const ids = l.id === over.id ? [] : (await liveOf(l.id)).map((r) => r.id);
      if (ids.length > quietIds.length) [quiet, quietIds] = [l, ids];
    }
    expect(quietIds.length).toBeGreaterThanOrEqual(5);
    await env.deps.db.update(reviews).set({ publishedAt: recent, source: 'invited' }).where(inArray(reviews.id, quietIds));

    const html = await page(lead);
    expect(html).toContain(`${over.name}: `);
    expect(html).toMatch(/\d+% incentivized in 90 days \(limit 50%\)/);
    expect(html).toContain('The business sees a warning in its insights.');
    expect(html).toContain(`href="/listings/${over.slug}"`);
    expect(html).toContain(`/products/${over.slug}/reviews?source=incentivized`);
    expect(html).toContain('1 business</span>');
    expect(html).toContain(`${quiet.name}: No organic reviews in 60 days`);
    expect(html).toContain('Not a rule break.');
    // Over the limit comes first.
    expect(html.indexOf(`${over.name}: `)).toBeLessThan(html.indexOf(`${quiet.name}: No organic`));
  });

  it('corrects a source with a reason, logs it, and refreshes the product’s numbers and pages', async () => {
    const l = await listingOf('patang-crm');
    const target = (await liveOf(l.id)).find((r) => r.source === 'organic')!;
    const ref = `R-${target.publicId.toUpperCase()}`;

    const bad = await lead.post('/review-sources/correct', { review: 'nope', to: 'incentivized', reason: 'short' });
    expect(bad.status).toBe(422);
    const badHtml = await bad.text();
    expect(badHtml).toContain('Enter the review ID, like R-AB12CD34.');
    expect(badHtml).toContain('Choose the right source.');
    expect(badHtml).toContain('Say why in at least 20 characters.');

    const missing = await lead.post('/review-sources/correct', { review: 'R-ZZZZZZZZ', to: 'invited', reason: REASON });
    expect(missing.status).toBe(422);
    expect(await missing.text()).toContain('No published review has that ID.');

    env.edge.purged.length = 0;
    const res = await lead.post('/review-sources/correct', { review: ref, to: 'invited', reason: REASON });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/review-sources?done=fixed#correct');
    expect((await env.deps.db.select({ source: reviews.source }).from(reviews).where(eq(reviews.id, target.id)))[0]!.source).toBe('invited');
    const [log] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'review.source_corrected'));
    expect(log).toMatchObject({ actorKind: 'staff', target: target.publicId, detail: { from: 'organic', to: 'invited', reason: REASON } });
    expect(env.edge.purged.some((tags) => tags.includes(`l-${l.id}`) && tags.includes('lists'))).toBe(true);
    const stats = (await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, l.id)))[0]!;
    const invited = await env.deps.db.$count(reviews, and(eq(reviews.listingId, l.id), eq(reviews.status, 'published'), eq(reviews.source, 'invited')));
    expect(stats.sources.invited?.count).toBe(invited);

    const html = await (await lead.get('/review-sources?done=fixed')).text();
    expect(html).toContain('Source corrected.');
    expect(html).toContain(`${ref}: Organic to Invited`);
    expect(html).toContain(REASON);
    expect(html).toContain('Tanvi Kulkarni, ');

    const again = await lead.post('/review-sources/correct', { review: target.publicId, to: 'invited', reason: REASON });
    expect(again.headers.get('location')).toBe('/review-sources?done=same#correct');
    expect(await env.deps.db.$count(auditLog, eq(auditLog.action, 'review.source_corrected'))).toBe(1);
  });
});
