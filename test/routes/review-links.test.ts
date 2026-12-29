/** Review links (section 37): making one, what a customer meets, the review it marks, bursts and the Trust desk. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { isOurCode } from '../../src/modules/invites/share-service';
import { SHARE, SHARE_MSG } from '../../src/modules/invites/domain';
import { shareLinkReviews, shareLinks } from '../../src/modules/invites/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { auditLog } from '../../src/platform/db/tables';
import { runHousekeeping } from '../../src/app';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, ORIGIN, type TestEnv } from '../helpers';

const LINKS = '/business/listings/patang-crm/review-links';
let env: TestEnv;
let owner: Browser;
let rival: Browser;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
  rival = new Browser(env);
  await rival.signIn('arvind@meghdoot.example', 'business');
});
afterAll(() => env.close());

const make = async (o: Partial<Record<'name' | 'kind' | 'days' | 'max', string>> = {}) => {
  const res = await owner.post(LINKS, { name: 'Shop counter QR', kind: 'qr', days: '90', max: '', ...o });
  expect(res.status, await res.clone().text().then((t) => /class="errsum".{0,300}/s.exec(t)?.[0] ?? '')).toBe(303);
  const id = /\/review-links\/([0-9a-f-]{36})\?made=1$/.exec(res.headers.get('location')!)![1]!;
  return (await env.deps.db.select().from(shareLinks).where(eq(shareLinks.id, id)))[0]!;
};

/** Sends the review form as a signed-in member, with the link id the Start button passed on. */
async function writeVia(b: Browser, id: string): Promise<string> {
  const form = await (await b.get(`/products/patang-crm/write?invite=${id}`)).text();
  const t = /name="t" value="([^"]+)"/.exec(form)![1]!;
  expect(form).toContain(`name="invite" value="${id}"`);
  env.clock.advance(6 * 60_000);
  const sent = await b.post('/products/patang-crm/write', {
    relationship: 'use_now', role: 'manager', frequency: 'weekly', duration: '6_12m', companySize: '11_50', industry: 'retail',
    rating: '4', part_ease_of_use: '4', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
    title: 'Good for a small team',
    likes: 'The pipeline board is clear and the mobile app is quick enough on a weak network.',
    dislikes: 'Custom fields are limited and the import tool needs a clean file.',
    problem: 'Keeping track of who called whom. It does that well enough for our team.',
    proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send', t, invite: id,
  });
  expect(sent.status).toBe(303);
  return sent.headers.get('location')!.split('/').pop()!;
}

describe('making a link', () => {
  it('is on the dashboard and the invite page, for the team only', async () => {
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain(`href="${LINKS}"`);
    expect(await (await owner.get('/business/listings/patang-crm/invites')).text()).toContain(`href="${LINKS}"`);
    const res = await owner.get(LINKS);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('No review links yet.');
    expect((await rival.get(LINKS)).status).toBe(404);
    expect((await rival.get(`${LINKS}/new`)).status).toBe(404);
    expect((await rival.post(LINKS, { name: 'Sneaky', kind: 'open', days: '30', max: '' })).status).toBe(404);
  });

  it('checks the name, the days for each type and the limit', async () => {
    const res = await owner.post(LINKS, { name: 'QR', kind: 'event', days: '31', max: '0' });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Fix 3 things to create the link:');
    expect(html).toContain(SHARE_MSG.name.replace(/“|”/g, (q) => (q === '“' ? '&#8220;' : '&#8221;')).slice(0, 20));
    expect(html).toContain('Event links work for 30 days at most. Enter 1 to 30.');
    expect(html).toContain(SHARE_MSG.max.slice(0, 30));
    expect((await owner.post(LINKS, { name: 'Expo stall', kind: 'event', days: '30', max: '' })).status).toBe(303);
    expect((await owner.post(LINKS, { name: 'Odd type', kind: 'billboard', days: '30', max: '' })).status).toBe(422);
  });

  it('makes a signed code, a QR code and a link page', async () => {
    const link = await make({ max: '1,000' });
    expect(link.code).toMatch(/^PTN-[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(link.maxReviews).toBe(1000);
    expect(await isOurCode(env.deps, link.code)).toBe(true);
    expect(await isOurCode(env.deps, `${link.code.slice(0, 11)}${link.code.endsWith('0') ? '1' : '0'}`)).toBe(false);
    const page = await (await owner.get(`${LINKS}/${link.id}?made=1`)).text();
    expect(page).toContain('Link ready');
    expect(page).toContain(`value="${ORIGIN}/r/${link.code}"`);
    expect(page).toContain('<svg');
    const qr = await owner.get(`${LINKS}/${link.id}/qr.svg`);
    expect(qr.headers.get('content-type')).toContain('image/svg+xml');
    expect(qr.headers.get('content-disposition')).toContain(`naiview-review-link-${link.code}.svg`);
    expect((await rival.get(`/business/listings/patang-crm/review-links/${link.id}`)).status).toBe(404);
    const logged = await env.deps.db.select().from(auditLog).where(eq(auditLog.target, `share-link:${link.id}`));
    expect(logged.map((a) => a.action)).toEqual(['invites.link_created']);
  });
});

describe('opening a link', () => {
  it('shows the product and counts the open, never who opened it', async () => {
    const link = await make({ name: 'Invoice footer', kind: 'open' });
    const res = await new Browser(env).get(`/r/${link.code.toLowerCase()}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Patang CRM');
    expect(html).toContain('Start my review');
    expect(html).toContain('Invited by the business');
    // The same rating as the product page, so a customer knows they have the right product.
    const product = await (await new Browser(env).get('/products/patang-crm/reviews')).text();
    const line = /<strong>\d\.\d<\/strong><span class="muted">\(\d+ reviews\)<\/span>/.exec(html)![0];
    expect(product).toContain(line);
    expect(html).not.toContain('Invoice footer');
    const list = await (await owner.get(LINKS)).text();
    expect(list).toMatch(/Invoice footer<\/a><\/td><td>Open link<\/td><td class="num">1<\/td>/);
  });

  it('turns wrong codes away without looking them up', async () => {
    const link = await make({ name: 'Wrong code check', kind: 'open' });
    const bad = `${link.code.slice(0, 4)}${link.code.slice(4, 8) === 'AAAA' ? 'BBBB' : 'AAAA'}${link.code.slice(8)}`;
    const res = await new Browser(env).get(`/r/${bad}`);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('We can’t find this link');
  });

  it('starts the review as the person who opened it, and marks it invited', async () => {
    const link = await make({ name: 'Counter at the expo', kind: 'event', days: '7', max: '1' });
    const anon = await new Browser(env).post(`/r/${link.code}/start`, {});
    expect(anon.headers.get('location')).toBe(`/products/patang-crm/write?invite=${link.id}`);
    const sneha = new Browser(env);
    await sneha.signIn('sneha@kirantraders.example');
    expect(await (await sneha.get(`/r/${link.code}`)).text()).toContain('Start my review');
    const start = await sneha.post(`/r/${link.code}/start`, {});
    expect(start.headers.get('location')).toBe(`/products/patang-crm/write?invite=${link.id}`);
    const publicId = await writeVia(sneha, link.id);
    const [review] = await env.deps.db.select().from(reviews).where(eq(reviews.publicId, publicId));
    expect(review!.source).toBe('invited');
    expect((await env.deps.db.select().from(shareLinkReviews).where(eq(shareLinkReviews.linkId, link.id))).length).toBe(1);
    // The business sees the count go up when the review is live, and never the rating before.
    let page = await (await owner.get(`${LINKS}/${link.id}`)).text();
    expect(page).not.toContain('4 stars');
    await env.deps.db.update(reviews).set({ status: 'published' }).where(eq(reviews.id, review!.id));
    page = await (await owner.get(LINKS)).text();
    expect(page).toMatch(/Counter at the expo<\/a><\/td><td>Event link<\/td><td class="num">\d+<\/td><td class="num">2<\/td><td class="num">1<\/td>/);
    // One review was its limit: the next person meets a full link.
    const full = await new Browser(env).get(`/r/${link.code}`);
    expect(await full.text()).toContain('This link is full');
  });

  it('tells the business’s own team it would be a conflict of interest', async () => {
    const link = await make({ name: 'Team check', kind: 'open' });
    const res = await owner.get(`/r/${link.code}`);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('You can’t review this product');
    expect((await owner.post(`/r/${link.code}/start`, {})).status).toBe(403);
  });

  it('shows a paused or ended link as such, with the product page', async () => {
    const link = await make({ name: 'Pause and end', kind: 'open' });
    expect((await owner.post(`${LINKS}/${link.id}/pause`, {})).headers.get('location')).toBe(`${LINKS}/${link.id}?done=paused`);
    expect(await (await new Browser(env).get(`/r/${link.code}`)).text()).toContain('This link is paused for a check');
    expect((await owner.post(`${LINKS}/${link.id}/resume`, {})).headers.get('location')).toBe(`${LINKS}/${link.id}?done=resumed`);
    expect(await (await new Browser(env).get(`/r/${link.code}`)).text()).toContain('Start my review');
    expect((await owner.post(`${LINKS}/${link.id}/end`, {})).headers.get('location')).toBe(`${LINKS}/${link.id}?done=ended`);
    const ended = await new Browser(env).get(`/r/${link.code}`);
    expect(ended.status).toBe(410);
    expect(await ended.text()).toContain('This link has ended');
    expect((await owner.post(`${LINKS}/${link.id}/resume`, {})).headers.get('location')).toBe(`${LINKS}/${link.id}?done=same`);
    expect((await rival.post(`${LINKS}/${link.id}/end`, {})).status).toBe(404);
  });
});

describe('bursts', () => {
  it('slows one busy network, pauses the link on a burst, and the desk and the business both hear', async () => {
    const link = await make({ name: 'WhatsApp status share', kind: 'open' });
    const crowd = new Browser(env);
    const codes: number[] = [];
    for (let i = 0; i < SHARE.burst + 1; i++) codes.push((await crowd.get(`/r/${link.code}`)).status);
    expect(codes.slice(0, SHARE.opensPerMinute).every((s) => s === 200)).toBe(true);
    expect(codes[SHARE.opensPerMinute]).toBe(429);
    expect(codes.at(-1)).toBe(200);
    const [row] = await env.deps.db.select().from(shareLinks).where(eq(shareLinks.id, link.id));
    expect(row!.status).toBe('paused');
    expect(row!.pausedBy).toBe('burst');
    // Someone on another network now meets the pause too.
    expect(await (await new Browser(env).get(`/r/${link.code}`)).text()).toContain('This link is paused for a check');
    // G22 tells the owners, once, with the way back to the link. Opens are GETs, so the cron sends it.
    await createEventBus().drainAll(env.deps);
    const told = env.mailer.sent.filter((m) => m.kind === 'G22');
    expect(told.map((m) => m.to)).toEqual(['riya@patangcrm.example']);
    expect(told[0]!.subject).toBe('Your review link “WhatsApp status share” is paused');
    expect(told[0]!.text).toContain(`was opened ${SHARE.burst + 1} times in 10 minutes from one network`);
    expect(told[0]!.text).toContain(`http://localhost${LINKS}/${link.id}`);

    const list = await (await owner.get(LINKS)).text();
    expect(list).toContain('“WhatsApp status share” paused at');
    expect(list).toContain(`${SHARE.burst + 1} opens came from one network in 10 minutes.`);
    expect(list).toContain('Paused automatically');

    const mod = await deskBrowser(env, 'kavya', 'Kavya Nair', 'moderator');
    const desk = await (await mod.get('/review-links')).text();
    expect(desk).toContain('“WhatsApp status share” · Open link');
    expect(desk).toContain('Patang CRM by Patang Labs');
    expect(desk).toMatch(/Review link bursts<\/span>\s*<span[^>]*>1</);

    expect((await owner.post(`${LINKS}/${link.id}/keep`, { back: 'list' })).headers.get('location')).toBe(`${LINKS}?done=kept`);
    expect(await (await owner.get(LINKS)).text()).not.toContain('“WhatsApp status share” paused at');
    expect((await owner.post(`${LINKS}/${link.id}/resume`, { back: 'list' })).headers.get('location')).toBe(`${LINKS}?done=resumed`);
    // Resuming doesn't clear the desk: someone there still reads what came in.
    expect(await (await mod.get('/review-links')).text()).toContain('Resumed by the business');
    expect((await mod.post(`/review-links/${link.id}/checked`, {})).headers.get('location')).toBe('/review-links?done=checked');
    expect((await mod.post(`/review-links/${link.id}/checked`, {})).headers.get('location')).toBe('/review-links?done=gone');
    expect(await (await mod.get('/review-links')).text()).toContain('No bursts to check.');
    const actions = (await env.deps.db.select().from(auditLog).where(eq(auditLog.target, `share-link:${link.id}`))).map((a) => a.action);
    expect(actions).toEqual(['invites.link_created', 'invites.link_burst', 'invites.link_kept_paused', 'invites.link_resumed', 'invites.burst_checked']);
  });
});

describe('housekeeping', () => {
  it('ends links past their last day', async () => {
    const link = await make({ name: 'Short one', kind: 'open', days: '1' });
    env.clock.advance(2 * 86_400_000);
    const done = await runHousekeeping(env.deps);
    expect(done.reviewLinksEnded).toBeGreaterThanOrEqual(1);
    expect((await env.deps.db.select().from(shareLinks).where(eq(shareLinks.id, link.id)))[0]!.status).toBe('ended');
  });
});
