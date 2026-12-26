/** Legal requests (Y07): logged with a deadline, decided by the rules, and a second person approves any removal. */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { notifications, users } from '../../src/modules/identity/tables';
import { sweepSafety } from '../../src/modules/safety';
import { legalRequests } from '../../src/modules/safety/tables';
import { reviewAppeals, reviewDecisions, reviews } from '../../src/modules/reviews/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const WRITER = 'legal-writer@example.com';
const NOTE = 'Interim order from the High Court, checked with the registry by phone.';
const COURT = { kind: 'court', from: 'Delhi High Court, CS(OS) 812/2026', about: '2 reviews of a caterer', ask: 'Take down for now (interim order)', received: '', reviews: '' };

let env: TestEnv;
let vikram: Browser;
let ana: Browser;
let mod: Browser;
let writer: Browser;
let ids: string[] = [];

const refOf = (id: string) => `R-${id.toUpperCase()}`;
const statusOf = async (id: string) => (await env.deps.db.select({ s: reviews.status, note: reviews.publicNote }).from(reviews).where(eq(reviews.publicId, id)))[0]!;
async function log(b: Browser, over: Partial<typeof COURT>): Promise<number> {
  const res = await b.post('/legal-requests/new', { ...COURT, ...over });
  expect(res.status, await res.clone().text()).toBe(303);
  return Number(/\/legal-requests\/(\d+)\?done=logged$/.exec(res.headers.get('location')!)![1]);
}
const decide = (b: Browser, n: number, form: Record<string, string>) => b.post(`/legal-requests/${n}/decide`, { source: 'yes', number: 'yes', tell: 'yes', note: NOTE, ...form });
const done = (res: Response) => new URL(res.headers.get('location')!, 'http://x').searchParams.get('done');

beforeAll(async () => {
  env = await makeEnv();
  vikram = await deskBrowser(env, 'vikram', 'Vikram Rao', 'trust_lead');
  ana = await deskBrowser(env, 'ana', 'Ana Roy', 'admin');
  mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
  writer = new Browser(env);
  await writer.signIn(WRITER, 'member', 'Kavya Menon');
  const [me] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', WRITER)));
  // One review per person per listing, so each comes from a different listing.
  const all = await env.deps.db.select({ id: reviews.id, publicId: reviews.publicId, listingId: reviews.listingId }).from(reviews).where(eq(reviews.status, 'published')).limit(80);
  const live = all.filter((r, i) => all.findIndex((x) => x.listingId === r.listingId) === i).slice(0, 4);
  ids = live.map((r) => r.publicId);
  await env.deps.db.update(reviews).set({ authorId: me!.id }).where(inArray(reviews.id, live.slice(0, 3).map((r) => r.id)));
});
afterAll(() => env.close());

describe('legal requests', () => {
  it('is for trust leads and admins', async () => {
    expect((await mod.get('/legal-requests')).status).toBe(403);
    const list = await (await vikram.get('/legal-requests')).text();
    expect(list).toContain('No open requests.');
    expect(list).toContain('href="/legal-requests"');
    expect(list).toContain('Transparency report, Q4 2026');
  });

  it('logs a request with its deadline, and only real review numbers', async () => {
    const bad = await vikram.post('/legal-requests/new', { ...COURT, kind: 'rumour', reviews: 'R-ZZZZZZZZ' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Choose what kind of request it is.');
    const unknown = await vikram.post('/legal-requests/new', { ...COURT, reviews: 'R-ZZZZZZZZ' });
    expect(unknown.status).toBe(422);
    expect(await unknown.text()).toContain('No review has the number R-ZZZZZZZZ.');

    const n = await log(vikram, { reviews: `${refOf(ids[0]!)}, https://naiview.com/products/x/reviews#r-${ids[0]}` });
    const html = await (await vikram.get(`/legal-requests/${n}?done=logged`)).text();
    expect(html).toContain(`LR-00${n}: Court order`);
    expect(html).toContain('36 h left');
    expect(html).toContain(`${refOf(ids[0]!)} · Live`);
    const [row] = await env.deps.db.select().from(legalRequests).where(eq(legalRequests.number, n));
    expect(row!.reviewIds).toEqual([ids[0]]);
    expect(row!.dueAt.getTime() - row!.receivedAt.getTime()).toBe(36 * 3_600_000);
  });

  it('keeps the rules, then waits for a second person before anything comes down', async () => {
    const n = await log(vikram, { reviews: refOf(ids[0]!) });
    const keep = await decide(vikram, n, { decision: 'keep' });
    expect(keep.status).toBe(422);
    expect(await keep.text()).toContain('A court order or government notice must be followed, or challenged by our lawyers.');
    const unchecked = await decide(vikram, n, { decision: 'remove', source: '', number: '' });
    const errs = await unchecked.text();
    expect(errs).toContain('Confirm where the request came from.');
    expect(errs).toContain('Check the order or notice number with the court or department before acting.');

    expect(done(await decide(vikram, n, { decision: 'remove' }))).toBe('waiting');
    const waiting = await (await vikram.get(`/legal-requests/${n}`)).text();
    expect(waiting).toContain('You decided this, so someone else on the legal desk approves it.');
    expect(waiting).not.toContain('Approve: remove everywhere');
    expect(done(await vikram.post(`/legal-requests/${n}/approve`, {}))).toBe('same');
    expect((await statusOf(ids[0]!)).s).toBe('published');

    expect(await (await ana.get(`/legal-requests/${n}`)).text()).toContain('Approving takes down 1 review now');
    expect(done(await ana.post(`/legal-requests/${n}/approve`, {}))).toBe('removed');
    const gone = await statusOf(ids[0]!);
    expect(gone.s).toBe('removed');
    expect(gone.note).toBe('A review was removed here on 21 Dec 2026 because of a court or government order.');
    const answered = await (await ana.get(`/legal-requests/${n}`)).text();
    expect(answered).toContain('Approved by');
    expect(answered).toContain('Ana Roy');
    // Approving twice changes nothing.
    expect(done(await ana.post(`/legal-requests/${n}/approve`, {}))).toBe('gone');
  });

  it('tells the writer how to contest it, and moderators can’t put it back', async () => {
    const mail = env.mailer.lastTo(WRITER, 'C19');
    expect(mail?.subject).toMatch(/We’ve removed your review of /);
    expect(mail!.text).toContain('a court or government order told us to take it down.');
    expect(mail!.text).toContain('Grievance Officer');
    expect(mail!.text).not.toContain('appeal once');
    const [d] = await env.deps.db.select().from(reviewDecisions).where(eq(reviewDecisions.reason, 'legal_order'));
    expect(d).toMatchObject({ action: 'remove' });
    const mine = await (await writer.get('/account/reviews')).text();
    expect(mine).not.toContain(`/appeals/new?d=D-${d!.publicId.toUpperCase()}`);
    const ref = `D-${d!.publicId.toUpperCase()}`;
    const form = await writer.get(`/appeals/new?d=${ref}`);
    expect(form.status).toBe(303);
    expect(form.headers.get('location')).toMatch(/^\/reviews\/sent\//);
    await writer.post(`/appeals/new?d=${ref}`, { body: 'The order is wrong, my review is true and I have the invoice.' });
    expect(await env.deps.db.select().from(reviewAppeals)).toHaveLength(0);
    expect((await statusOf(ids[0]!)).s).toBe('removed');
    const notes = await env.deps.db.select().from(notifications).where(eq(notifications.key, `decision:${d!.id}`));
    expect(notes[0]?.text).toMatch(/because of a court or government order/);
  });

  it('doesn’t tell the writer when the order says so, and records why', async () => {
    const before = env.mailer.sent.filter((m) => m.to === WRITER && m.kind === 'C19').length;
    const n = await log(ana, { kind: 'privacy', from: 'A person named in a review', about: '1 review naming a shop worker', ask: 'Remove her full name', reviews: refOf(ids[1]!) });
    const short = await decide(ana, n, { decision: 'remove', tell: '', gag: 'secret' });
    expect(await short.text()).toContain('Write at least 10 characters.');
    expect(done(await decide(ana, n, { decision: 'remove', tell: '', gag: 'The respondent shall not be informed of this order.' }))).toBe('waiting');
    expect(done(await vikram.post(`/legal-requests/${n}/approve`, {}))).toBe('removed');
    expect((await statusOf(ids[1]!)).s).toBe('removed');
    expect(env.mailer.sent.filter((m) => m.to === WRITER && m.kind === 'C19')).toHaveLength(before);
    expect(await (await ana.get(`/legal-requests/${n}`)).text()).toContain('Not told. The order says: “The respondent shall not be informed of this order.”');
  });

  it('hides a government notice from visitors in India only', async () => {
    const n = await log(vikram, { kind: 'gov', from: 'Notice under section 69A, IT Act', about: '1 review of a loan app', ask: 'Block in India', reviews: refOf(ids[2]!) });
    expect(await (await decide(vikram, n, { decision: 'remove' })).text()).toContain('Choose “Hide in India only”.');
    expect(done(await decide(vikram, n, { decision: 'hide_in' }))).toBe('waiting');
    expect(await (await ana.get(`/legal-requests/${n}`)).text()).toContain('Approving hides 1 review from visitors in India now.');
    expect(done(await ana.post(`/legal-requests/${n}/approve`, {}))).toBe('hidden');
    const [r] = await env.deps.db.select({ id: reviews.id, s: reviews.status, w: reviews.withheldIn, slug: listings.slug }).from(reviews).innerJoin(listings, eq(listings.id, reviews.listingId)).where(eq(reviews.publicId, ids[2]!));
    expect(r).toMatchObject({ s: 'published', w: 'IN' });

    const reader = new Browser(env);
    const india = await reader.get(`/products/${r!.slug}/reviews`, { 'x-test-country': 'IN' });
    const here = await india.text();
    expect(here).not.toContain(`id="r-${ids[2]}"`);
    expect(here).toContain('A review is hidden in your country');
    // The page now differs by country, so no shared copy may be kept.
    expect(india.headers.get('cloudflare-cdn-cache-control')).toBeNull();
    expect(india.headers.get('cache-control')).toBe('private, no-store');
    const abroad = await (await reader.get(`/products/${r!.slug}/reviews`, { 'x-test-country': 'US' })).text();
    expect(abroad).toContain(`id="r-${ids[2]}"`);
    expect(abroad).toContain('Hidden in India by a government order');
    expect(abroad).not.toContain('A review is hidden in your country');
    // The widget shows the newest few, so this one is made the newest.
    await env.deps.db.update(reviews).set({ publishedAt: env.deps.now() }).where(eq(reviews.id, r!.id));
    const widget = await reader.get(`/widget/${r!.slug}.json`, { 'x-test-country': 'IN' });
    expect(widget.headers.get('cache-control')).toBe('private, max-age=300');
    expect(JSON.stringify(await widget.json())).not.toContain(`#r-${ids[2]}`);
    expect(JSON.stringify(await (await reader.get(`/widget/${r!.slug}.json`, { 'x-test-country': 'US' })).json())).toContain(`#r-${ids[2]}`);
    // Another product's page is still shared.
    const [other] = await env.deps.db.select({ slug: listings.slug }).from(reviews).innerJoin(listings, eq(listings.id, reviews.listingId)).where(eq(reviews.publicId, ids[3]!));
    expect((await reader.get(`/products/${other!.slug}/reviews`, { 'x-test-country': 'IN' })).headers.get('cloudflare-cdn-cache-control')).toContain('public');

    const mail = env.mailer.lastTo(WRITER, 'L01');
    expect(mail?.subject).toMatch(/^Your review of .+ is hidden in India by a legal order$/);
    expect(mail!.text).toContain('we received an order from Notice under section 69A, IT Act');
    expect(mail!.text).toContain('People elsewhere still see it.');
    expect(mail!.text).toContain('Grievance Officer');
    expect(mail!.text).not.toContain('appeal once');
    const notes = await env.deps.db.select().from(notifications).where(eq(notifications.key, `withheld:${r!.id}:IN`));
    expect(notes[0]?.text).toMatch(/review is hidden in India because of a government order\.$/);
    expect(await (await writer.get('/account/reviews')).text()).toContain('Hidden in India by a government order');
    expect(await (await writer.get(`/reviews/sent/${ids[2]}`)).text()).toContain('A government order told us to hide it from visitors in India.');
    expect(await (await ana.get(`/legal-requests/${n}`)).text()).toContain('<dt>Reviews hidden in India</dt><dd>1</dd>');
  });

  it('lifts the hide when the order ends, once, with a second person', async () => {
    const [x] = await env.deps.db.select({ n: legalRequests.number }).from(legalRequests).where(eq(legalRequests.decision, 'hide_in'));
    const n = x!.n;
    expect(await (await vikram.get(`/legal-requests/${n}`)).text()).toContain('Ask to lift the hide');
    const bad = await vikram.post(`/legal-requests/${n}/lift`, { lift_note: 'short' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Confirm through the official channel that the order ended or was withdrawn.');
    expect((await mod.post(`/legal-requests/${n}/lift`, { lift_source: 'yes', lift_note: NOTE })).status).toBe(403);
    expect(done(await vikram.post(`/legal-requests/${n}/lift`, { lift_source: 'yes', lift_note: 'The ministry withdrew the notice by letter, checked by phone.' }))).toBe('lift-asked');
    expect(done(await vikram.post(`/legal-requests/${n}/lift/approve`, {}))).toBe('same');
    expect(await (await env.deps.db.select({ w: reviews.withheldIn }).from(reviews).where(eq(reviews.publicId, ids[2]!)))[0]!.w).toBe('IN');
    // Sent back, the hide stays and the ask can be made again.
    expect(done(await ana.post(`/legal-requests/${n}/lift/send-back`, {}))).toBe('lift-dropped');
    expect(done(await vikram.post(`/legal-requests/${n}/lift`, { lift_source: 'yes', lift_note: 'The ministry withdrew the notice by letter, checked by phone.' }))).toBe('lift-asked');
    expect(await (await ana.get(`/legal-requests/${n}`)).text()).toContain('Approving shows the reviews it hid to visitors in India again.');
    expect(done(await ana.post(`/legal-requests/${n}/lift/approve`, {}))).toBe('lifted');
    expect(done(await ana.post(`/legal-requests/${n}/lift/approve`, {}))).toBe('gone');
    const [r] = await env.deps.db.select({ id: reviews.id, w: reviews.withheldIn, slug: listings.slug }).from(reviews).innerJoin(listings, eq(listings.id, reviews.listingId)).where(eq(reviews.publicId, ids[2]!));
    expect(r!.w).toBeNull();
    expect(await (await new Browser(env).get(`/products/${r!.slug}/reviews`, { 'x-test-country': 'IN' })).text()).toContain(`id="r-${ids[2]}"`);
    const page = await (await ana.get(`/legal-requests/${n}`)).text();
    expect(page).toContain('Hide lifted');
    expect(page).toContain('<dt>Reviews shown in India again</dt><dd>1</dd>');
    expect(page).not.toContain('Ask to lift the hide');
    const notes = await env.deps.db.select().from(notifications).where(eq(notifications.key, `released:${r!.id}:IN`));
    expect(notes[0]?.text).toMatch(/review shows in India again: the order to hide it ended\.$/);
    const trail = await env.deps.db.select({ a: auditLog.action }).from(auditLog).where(eq(auditLog.target, `review:${r!.id}`));
    expect(trail.map((t) => t.a)).toContain('review.released_by_order');
  });

  it('sends a decision back, and answers a business claim at once', async () => {
    const p = await log(vikram, { kind: 'police', from: 'Cyber police, notice under BNSS section 94', about: 'Who wrote 1 review', ask: 'Name, email and sign-in IPs' });
    expect(await (await decide(vikram, p, { decision: 'hide_in' })).text()).toContain('A police request asks for data, not removal.');
    expect(done(await decide(vikram, p, { decision: 'share' }))).toBe('waiting');
    expect(done(await ana.post(`/legal-requests/${p}/send-back`, {}))).toBe('sent-back');
    expect((await env.deps.db.select().from(legalRequests).where(eq(legalRequests.number, p)))[0]).toMatchObject({ status: 'open', decision: null, decidedBy: null });

    const b = await log(ana, { kind: 'business', from: 'The owner of a trading shop', about: '1 review of their shop', ask: 'Remove as defamatory', reviews: refOf(ids[3]!) });
    expect(await (await decide(ana, b, { decision: 'remove', number: '' })).text()).toContain('Without a court order we don’t remove a review');
    expect(await (await decide(ana, b, { decision: 'share', number: '' })).text()).toContain('Data goes only to police or a court');
    expect(done(await decide(ana, b, { decision: 'keep', number: '' }))).toBe('answered');
    expect((await statusOf(ids[3]!)).s).toBe('published');
  });

  it('counts every request for the transparency report, and keeps the audit chain', async () => {
    const list = await (await vikram.get('/legal-requests')).text();
    expect(list).toContain('<dt>Requests</dt><dd>6</dd>');
    expect(list).toContain('<dt>Reviews removed</dt><dd>2</dd>');
    expect(list).toContain('<dt>Reviews hidden in India</dt><dd>1</dd>');
    expect(list).toContain('<dt>Answered: Remove everywhere</dt><dd>2</dd>');
    const actions = (await env.deps.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    for (const a of ['legal.logged', 'legal.decided', 'legal.approved', 'legal.sent_back', 'review.removed_by_order', 'review.withheld_by_order']) expect(actions).toContain(a);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('deletes answered requests after 3 years, never open ones', async () => {
    env.clock.advance(3 * 365 * DAY + DAY);
    const swept = await sweepSafety(env.deps);
    expect(swept.legalRequests).toBe(4);
    const left = await env.deps.db.select({ s: legalRequests.status }).from(legalRequests).where(and(eq(legalRequests.status, 'open')));
    expect(left.length).toBe(2);
  });
});

describe('telling the Grievance Officer', () => {
  it('emails the trust leads about a court order or government notice, except whoever logged it, and not other kinds', async () => {
    // Earlier sessions have expired by now.
    const farah = await deskBrowser(env, 'farah', 'Farah Khan', 'trust_lead');
    const kabir = await deskBrowser(env, 'kabir', 'Kabir Das', 'admin');
    const k13 = (from: number) => env.mailer.sent.slice(from).filter((m) => m.kind === 'K13');
    let before = env.mailer.sent.length;
    const n = await log(kabir, { reviews: refOf(ids[3]!) });
    await createEventBus().drainAll(env.deps);
    expect(k13(before).map((m) => m.to).sort()).toEqual(['farah@naiview.com', 'vikram@naiview.com']);
    const [mail] = k13(before);
    expect(mail!.subject).toMatch(/^Legal order received: act by /);
    expect(mail!.text).toContain(COURT.from);
    expect(mail!.text).toContain(`/legal-requests/${n}`);

    before = env.mailer.sent.length;
    await log(farah, { kind: 'gov', reviews: refOf(ids[3]!) });
    await createEventBus().drainAll(env.deps);
    expect(k13(before).map((m) => m.to)).toEqual(['vikram@naiview.com']);

    before = env.mailer.sent.length;
    await log(kabir, { kind: 'business', reviews: refOf(ids[3]!) });
    await createEventBus().drainAll(env.deps);
    expect(k13(before)).toHaveLength(0);
  });
});
