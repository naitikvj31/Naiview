/** Review insights (K10): who sees them, the under-5 rule on screen and in the CSV, the link funnel against K01, and the CSV link. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { reviewLinks, shareLinkReviews } from '../../src/modules/invites/tables';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const BASE = '/business/listings/patang-crm';
const PAGE = `${BASE}/insights`;
const DAY = 86_400_000;
let env: TestEnv;
let owner: Browser;
let listingId: string;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
  listingId = (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.id;
});
afterAll(() => env.close());

const html = async (path = PAGE) => (await owner.get(path)).text();
const csvHref = (page: string) => /href="([^"]*insights\.csv[^"]*)"/.exec(page)![1]!.replace(/&amp;/g, '&');

/** A copy of one of the listing's reviews, live from `daysAgo`, with its own author. */
async function addReview(o: { band: string; rating: number; daysAgo: number; status?: 'published' | 'in_review'; source?: string }) {
  const [base] = await env.deps.db.select().from(reviews).where(eq(reviews.listingId, listingId)).limit(1);
  const id = uuidv7();
  await env.deps.db.insert(reviews).values({
    ...base!,
    id,
    publicId: id.replace(/-/g, '').slice(-8),
    authorId: uuidv7(),
    status: o.status ?? 'published',
    rating: o.rating,
    source: o.source ?? base!.source,
    companySizeBand: o.band,
    publishedAt: o.status === 'in_review' ? null : new Date(env.clock.now.getTime() - o.daysAgo * DAY),
  });
  return id;
}

describe('who sees insights', () => {
  it('opens from the dashboard and the reviews page, for the team only', async () => {
    expect(await html(BASE)).toContain(`href="${PAGE}"`);
    expect(await html(`${BASE}/reviews`)).toContain(`href="${PAGE}"`);
    const res = await owner.get(PAGE);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const page = await res.text();
    expect(page).toContain('Review insights');
    expect(page).toContain('aria-current="page">30 days');
    expect(page).toContain('Does it do the job');

    const rival = new Browser(env);
    await rival.signIn('arvind@meghdoot.example', 'business');
    expect((await rival.get(PAGE)).status).toBe(404);
    expect((await rival.get(csvHref(page))).status).toBe(404);
    const out = await new Browser(env).get(PAGE);
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toMatch(/^\/signin\?as=business/);
  });

  it('answers 404 for a period it doesn’t know', async () => {
    expect((await owner.get(`${PAGE}?period=7d`)).status).toBe(404);
    expect(await html(`${PAGE}?period=12m`)).toContain('aria-current="page">12 months');
  });
});

describe('the under-5 rule', () => {
  const BAND = /More than 1,000 people<\/span><span class="small">([^<]*)</;
  const ROW = (csv: string) => csv.split('\r\n').find((l) => l.startsWith('Company size,"More than 1,000 people"'));

  it('hides a group under 5 reviews on screen and in the CSV, and shows it at 5', async () => {
    await env.deps.db.update(reviews).set({ companySizeBand: null }).where(eq(reviews.listingId, listingId));
    for (let i = 0; i < 4; i++) await addReview({ band: '1000_plus', rating: 2, daysAgo: 2 });
    // Not live yet: it never counts.
    await addReview({ band: '1000_plus', rating: 5, daysAgo: 1, status: 'in_review' });

    let page = await html();
    expect(BAND.exec(page)?.[1]).toBe('Hidden: fewer than 5 reviews');
    let csv = await (await owner.get(csvHref(page))).text();
    expect(ROW(csv)).toBe('Company size,"More than 1,000 people",Under 5,');

    await addReview({ band: '1000_plus', rating: 5, daysAgo: 1 });
    page = await html();
    expect(BAND.exec(page)?.[1]).toBe('2.6 average · 5 reviews');
    csv = await (await owner.get(csvHref(page))).text();
    expect(ROW(csv)).toBe('Company size,"More than 1,000 people",5,2.6');
  });

  it('keeps reviews from before the period out of it', async () => {
    await addReview({ band: '1_10', rating: 1, daysAgo: 45 });
    expect(await html()).not.toContain('1–10 people</span>');
    expect(await html(`${PAGE}?period=90d`)).toContain('1–10 people</span>');
  });
});

describe('the link funnel', () => {
  it('counts what Invite customers counts', async () => {
    for (const email of ['kabir@saralsales.example', 'meera@khatabook.example', 'dev@udaan.example']) {
      expect((await owner.post(`${BASE}/invites`, { first_name: 'Sam', email, days: '30', consent: 'yes' })).status).toBe(303);
    }
    const links = await env.deps.db.select().from(reviewLinks).where(and(eq(reviewLinks.listingId, listingId), eq(reviewLinks.test, false)));
    expect(links.length).toBe(3);
    const live = await addReview({ band: '11_50', rating: 4, daysAgo: 0 });
    const now = env.clock.now;
    await env.deps.db.update(reviewLinks).set({ openedAt: now }).where(eq(reviewLinks.id, links[0]!.id));
    await env.deps.db.update(reviewLinks).set({ openedAt: now, status: 'used', usedAt: now, usedReviewId: live }).where(eq(reviewLinks.id, links[1]!.id));

    const k01 = await html(`${BASE}/invites`);
    const tile = (label: string) => new RegExp(`${label}</span><span class="n">(\\d+)<`).exec(k01)?.[1];
    expect([tile('Invites sent'), tile('Opened'), tile('Reviews written')]).toEqual(['3', '2', '1']);

    const page = await html();
    const step = (label: string) => new RegExp(`<span>${label}</span>.*?<span class="small num">(\\d+) · (\\d+)%`).exec(page)?.slice(1);
    expect(step('Sent')).toEqual(['3', '100']);
    expect(step('Opened')).toEqual(['2', '67']);
    expect(step('Sent a review')).toEqual(['1', '33']);
    expect(step('Published')).toEqual(['1', '33']);
    expect(page).toContain('1 of 3 links');
    expect(page).toContain('Most people stop between Sent and Opened (3 → 2).');

    const csv = await (await owner.get(csvHref(page))).text();
    expect(csv).toContain('One-time links,Sent,3,\r\nOne-time links,Opened,2,\r\nOne-time links,Sent a review,1,\r\nOne-time links,Published,1,');
    expect(csv).not.toMatch(/@|\+91/);
  });
});

describe('review sources (S13)', () => {
  it('shows six months by source and how invited reviews were asked for', async () => {
    await env.deps.db.update(reviews).set({ source: 'organic' }).where(eq(reviews.listingId, listingId));
    const [link] = await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.listingId, listingId)).limit(1);
    const add = (n: number) => Promise.all(Array.from({ length: n }, () => addReview({ band: '11_50', rating: 5, daysAgo: 0, source: 'invited' })));
    const byEmail = await add(5);
    const byLink = await add(4);
    for (const id of byEmail) await env.deps.db.insert(reviewLinks).values({ ...link!, id: uuidv7(), codeHash: id, prevCodeHash: null, emailHash: null, status: 'used', usedAt: env.clock.now, usedReviewId: id });
    const viaShare = (reviewId: string) => env.deps.db.insert(shareLinkReviews).values({ reviewId, linkId: uuidv7(), at: env.clock.now });
    for (const id of byLink) await viaShare(id);

    // Four through links: showing five by email would give the four away.
    let page = await html();
    expect(page).toContain('New reviews by source');
    expect(page).toMatch(/Invited 9/);
    expect(page).not.toContain('How you invited them');

    await viaShare((await add(1))[0]!);
    page = await html();
    expect(page).toMatch(/Invited 10/);
    expect(page).toMatch(/Invite emails<\/span><span class="small">5 reviews · 5\.0 average/);
    expect(page).toMatch(/Review links and QR codes<\/span><span class="small">5 reviews/);
    const csv = await (await owner.get(csvHref(page))).text();
    expect(csv).toContain('Invited by,Review links and QR codes,5,5');
    expect(csv).toMatch(/Source in \d{4}-\d{2},Invited,10,/);
  });
});

describe('the CSV link', () => {
  it('works for 24 hours, for the person who opened the page', async () => {
    const href = csvHref(await html());
    const res = await owner.get(href);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="naiview-insights-patang-crm-30d.csv"');
    expect(res.headers.get('cache-control')).toBe('private, no-store');

    expect((await owner.get(href.replace('period=30d', 'period=90d'))).status).toBe(410);
    expect((await owner.get(href.replace(/sig=(\w)/, (_, c: string) => `sig=${c === '0' ? '1' : '0'}`))).status).toBe(410);

    // A teammate given the link opens their own instead.
    const teammate = new Browser(env);
    await teammate.signIn('kiran@patangcrm.example', 'business');
    const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'kiran@patangcrm.example')));
    const vendorId = (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.id, listingId)))[0]!.v!;
    await env.deps.db.insert(vendorMembers).values({ vendorId, userId: u!.id, role: 'analyst', status: 'active' });
    expect((await teammate.get(href)).status).toBe(410);
    const own = csvHref(await (await teammate.get(PAGE)).text());
    expect((await teammate.get(own)).status).toBe(200);

    env.clock.advance(24 * 3_600_000 + 1);
    try {
      const ended = await owner.get(href);
      expect(ended.status).toBe(410);
      expect(await ended.text()).toContain('This download link has ended');
    } finally {
      env.clock.advance(-(24 * 3_600_000 + 1));
    }
  });
});
