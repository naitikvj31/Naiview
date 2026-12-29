/** Claiming (section 7), object-level access (section 77) and website links (screen C01). */
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { outboundLinks } from '../../src/modules/commerce/tables';
import { reviews, vendorReplies, vendorReplyVersions } from '../../src/modules/reviews/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let owner: Browser;
beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
});
afterAll(() => env.close());

const listing = async (slug: string) => (await env.deps.db.select().from(listings).where(eq(listings.slug, slug)))[0]!;

describe('claiming a listing', () => {
  it('refuses a personal email', async () => {
    const b = new Browser(env);
    await b.signIn('someone@gmail.com', 'business');
    const res = await b.get('/business/claim/taara-crm');
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Use your work email');
    expect((await b.post('/business/claim/taara-crm', {})).headers.get('location')).toBe('/business/claim/taara-crm');
    expect((await listing('taara-crm')).state).toBe('unclaimed');
  });

  it('refuses an email at a lookalike domain', async () => {
    const b = new Browser(env);
    await b.signIn('ravi@taaracrm-example.com', 'business');
    expect((await b.get('/business/claim/taara-crm')).status).toBe(403);
  });

  it('lets staff with an email at the listing’s domain claim it, and records it in the audit log', async () => {
    const b = new Browser(env);
    await b.signIn('neha@taaracrm.example', 'business');
    const res = await b.post('/business/claim/taara-crm', {});
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/business/listings/taara-crm');
    expect((await listing('taara-crm')).state).toBe('claimed');
    expect((await b.get('/business/listings/taara-crm')).status).toBe(200);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('turns a second colleague’s claim into a request the owner approves', async () => {
    const b = new Browser(env);
    await b.signIn('amit@taaracrm.example', 'business');
    const res = await b.post('/business/claim/taara-crm', {});
    expect(res.headers.get('location')).toBe('/business');
    const l = await listing('taara-crm');
    const members = await env.deps.db.select().from(vendorMembers).where(eq(vendorMembers.vendorId, l.vendorId!));
    expect(members.map((m) => m.status).sort()).toEqual(['active', 'requested']);
    expect((await b.get('/business/listings/taara-crm')).status).toBe(404);
  });
});

describe('another company’s pages', () => {
  it('answer 404, never 403, so nobody learns what exists', async () => {
    expect((await owner.get('/business/listings/meghdoot-crm')).status).toBe(404);
    expect((await owner.get('/business/listings/meghdoot-crm/links')).status).toBe(404);
    expect((await owner.post('/business/listings/meghdoot-crm/links', { url: 'https://meghdoot.example/', purpose: 'pricing', country: 'ALL' })).status).toBe(404);
    expect((await owner.post('/business/listings/meghdoot-crm/links/lnk_MEGHD1/stop', {})).status).toBe(404);
    const meghdoot = (await env.deps.db.select().from(outboundLinks).where(eq(outboundLinks.id, 'lnk_MEGHD1')))[0]!;
    expect(meghdoot.status).toBe('paused');
  });
  it('require signing in', async () => {
    const res = await new Browser(env).get('/business/listings/patang-crm');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/signin\?as=business/);
  });
});

describe('website links', () => {
  const add = (form: Record<string, string>) => owner.post('/business/listings/patang-crm/links', { purpose: 'free_trial', country: 'ALL', campaign: '', ...form });

  it('shows the owner their links and visit counts', async () => {
    const res = await owner.get('/business/listings/patang-crm/links');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('https://patangcrm.example/');
    expect(body).toContain('Visits (30 days)');
    // Each Stop button says which link it stops.
    expect(body).toContain('aria-label="Stop the Visit website link"');
    expect(body).toContain('aria-label="Stop the Pricing link"');
  });

  it('refuses links that break a rule, saying which rule', async () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ url: 'http://patangcrm.example/trial' }, /https:\/\//],
      [{ url: 'https://saralsales.example/' }, /hasn’t proved saralsales\.example/],
      [{ url: 'https://patangcrm.example/?utm_source=google' }, /utm_/],
      [{ url: 'https://tinyurl.com/abc' }, /Short links/],
      [{ url: 'https://patangcrm.example/', purpose: 'visit_website' }, /already have a Visit website link/],
      [{ url: 'https://patangcrm.example/', campaign: 'X' }, /2 to 40 lowercase/],
    ];
    for (const [form, msg] of cases) {
      const res = await add(form);
      expect(res.status, JSON.stringify(form)).toBe(422);
      expect(await res.text(), JSON.stringify(form)).toMatch(msg);
    }
  });

  it('adds a valid link that works on /go/ straight away, and can stop it', async () => {
    const res = await add({ url: 'https://app.patangcrm.example/signup', campaign: 'winter-trial' });
    expect(res.status).toBe(303);
    expect(await (await owner.get(res.headers.get('location')!)).text()).toContain('Link added');
    const row = (await env.deps.db.select().from(outboundLinks).where(eq(outboundLinks.url, 'https://app.patangcrm.example/signup')))[0]!;
    const go = await new Browser(env).get(`/go/${row.id}`);
    expect(new URL(go.headers.get('location')!).searchParams.get('utm_campaign')).toBe('winter-trial');
    const stop = await owner.post(`/business/listings/patang-crm/links/${row.id}/stop`, {});
    expect(stop.status).toBe(303);
    expect((await new Browser(env).get(`/go/${row.id}`)).status).toBe(410);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});

describe('replies to reviews (section 11, screen S09)', () => {
  const latestReview = async (slug: string) => {
    const l = await listing(slug);
    return (await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, l.id), eq(reviews.status, 'published'))).orderBy(desc(reviews.publishedAt)).limit(1))[0]!;
  };
  const replyUrl = (slug: string, publicId: string) => `/business/listings/${slug}/reviews/${publicId}/reply`;

  it('lists reviews that need a reply', async () => {
    const res = await owner.get('/business/listings/patang-crm/reviews');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Needs reply (14)');
    expect(body).toMatch(/aria-label="Post reply to [^"]+">Post reply</);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('refuses a reply that breaks the rules, and keeps what was typed', async () => {
    const r = await latestReview('patang-crm');
    const res = await owner.post(replyUrl('patang-crm', r.publicId), { reply: 'Please call 98765 43210 so we can help you today.', show: 'needs' });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('Remove phone numbers');
    expect(body).toContain('Please call 98765 43210');
    expect(await env.deps.db.select().from(vendorReplies)).toHaveLength(0);
  });

  it('posts a reply that buyers see, then keeps every version when it is edited', async () => {
    const r = await latestReview('patang-crm');
    const res = await owner.post(replyUrl('patang-crm', r.publicId), { reply: 'Thank you for the review. The report builder ships in January. — Riya, Patang Labs', show: 'needs' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/business/listings/patang-crm/reviews?show=needs&done=posted');
    const page = await (await owner.get('/products/patang-crm/reviews')).text();
    expect(page).toContain('Reply from Patang Labs');
    expect(page).toContain('The report builder ships in January.');
    expect(await (await owner.get('/business/listings/patang-crm/reviews')).text()).toContain('Needs reply (13)');

    const edited = await owner.post(replyUrl('patang-crm', r.publicId), { reply: 'Thank you for the review. The report builder ships on 15 January. — Riya, Patang Labs', show: 'all' });
    expect(edited.headers.get('location')).toContain('done=edited');
    const [reply] = await env.deps.db.select().from(vendorReplies).where(eq(vendorReplies.reviewId, r.id));
    expect(reply!.body).toContain('15 January');
    expect(reply!.editedAt).not.toBeNull();
    expect(await env.deps.db.select().from(vendorReplyVersions).where(eq(vendorReplyVersions.replyId, reply!.id))).toHaveLength(2);
    expect(await (await owner.get('/products/patang-crm/reviews')).text()).toContain('Edited');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('shows the reply rate on a claimed listing’s page, counting only reviews since the claim', async () => {
    // Patang CRM was claimed 200 days ago and its reviews since then have no quick replies.
    expect(await (await owner.get('/products/patang-crm/reviews')).text()).toMatch(/Replies to reviews.*?0% within 2 days<span class="kv-note">Last 12 months/s);
    // Taara CRM was claimed today: no review came in after the claim, so there is no rate to show yet.
    expect((await listing('taara-crm')).state).toBe('claimed');
    expect(await (await owner.get('/products/taara-crm/reviews')).text()).not.toContain('Replies to reviews');
    // Never claimed: no rate.
    expect(await (await owner.get('/products/saral-sales/reviews')).text()).not.toContain('Replies to reviews');
  });

  it('sends the form’s own address back to the inbox when it is opened directly', async () => {
    const r = await latestReview('patang-crm');
    const res = await owner.get(replyUrl('patang-crm', r.publicId));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/business/listings/patang-crm/reviews?show=all#r-${r.publicId}`);
    expect((await owner.get('/business/listings/patang-crm/reviews/NOT-AN-ID/reply')).status).toBe(404);
  });

  it('keeps other companies out: their listing and their reviews answer 404', async () => {
    const other = new Browser(env);
    await other.signIn('arvind@meghdoot.example', 'business');
    const r = await latestReview('patang-crm');
    expect((await other.get('/business/listings/patang-crm/reviews')).status).toBe(404);
    expect((await other.post(replyUrl('patang-crm', r.publicId), { reply: 'This is a reply from a different company entirely.' })).status).toBe(404);
    // Their own listing, with another listing's review: still 404, and nothing is written.
    expect((await other.post(replyUrl('meghdoot-crm', r.publicId), { reply: 'This is a reply from a different company entirely.' })).status).toBe(404);
    const buyer = new Browser(env);
    await buyer.signIn('kavya@vidyacoaching.example', 'member');
    expect((await buyer.get('/business/listings/patang-crm/reviews')).status).toBe(404);
    expect(await env.deps.db.select().from(vendorReplies)).toHaveLength(1);
  });
});
