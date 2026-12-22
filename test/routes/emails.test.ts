/** The emails real actions send (blueprint section 91): who gets which one, once, and the one-click stop link. */
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, ORIGIN, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const kinds = (to: string) => env.mailer.sent.filter((m) => m.to === to).map((m) => m.kind);
const userByEmail = async (email: string) => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!;
const latestReview = async (slug: string) => {
  const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, slug));
  return (await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, l!.id), eq(reviews.status, 'published'))).orderBy(desc(reviews.publishedAt)))[0]!;
};

describe('sign-in and welcome', () => {
  it('sends the designed sign-in code from account@, with HTML and a plain-text twin', async () => {
    const b = new Browser(env);
    await b.get('/signin');
    await b.post('/signin', { email: 'meera@kirantraders.example', as: 'member' });
    const m = env.mailer.lastTo('meera@kirantraders.example')!;
    expect(m.kind).toBe('A01');
    expect(m.from).toBe('NaiView <account@naiview.com>');
    const code = /\b(\d{6})\b/.exec(m.text)![1]!;
    expect(m.subject).toBe(`${code} is your NaiView code`);
    expect(m.html).toContain(`>${code}</td>`);
    expect(m.unsubscribeUrl).toBeUndefined();
  });

  it('sends a business sign-in the work-email code (F01)', async () => {
    const b = new Browser(env);
    await b.get('/signin?as=business');
    await b.post('/signin', { email: 'dev@kirantraders.example', as: 'business' });
    expect(env.mailer.lastTo('dev@kirantraders.example')!.kind).toBe('F01');
  });

  it('welcomes a new member once, after the profile is finished, and never again', async () => {
    const email = 'new.member@kirantraders.example';
    const b = new Browser(env);
    await b.signIn(email, 'member', 'Asha Verma');
    expect(kinds(email)).toEqual(['A01', 'B01']);
    expect(env.mailer.lastTo(email, 'B01')!.subject).toBe('Welcome to NaiView, Asha');
    await new Browser(env).signIn(email);
    expect(kinds(email)).toEqual(['A01', 'B01', 'A01', 'A02']);
  });
});

describe('new-browser sign-in (A02) and securing the account (A03)', () => {
  const email = 'new.device@kirantraders.example';
  const securePath = () => new URL(/https?:\/\/\S*\/account\/secure\/[^\s)>\]]+/.exec(env.mailer.lastTo(email, 'A02')!.text)![0]).pathname;

  it('stays quiet on the sign-in that makes the account, and on a browser it knows', async () => {
    const home = new Browser(env);
    await home.signIn(email, 'member', 'Kabir Mehta');
    await home.signIn(email);
    expect(kinds(email)).toEqual(['A01', 'B01', 'A01']);
    expect(home.cookies.get('nv_known')).toMatch(/^[0-9a-f]{12}$/);
  });

  it('warns about a browser it hasn’t seen, with the device, the country and a link to secure the account', async () => {
    const other = new Browser(env, { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36', 'x-test-country': 'IN' });
    await other.signIn(email);
    const m = env.mailer.lastTo(email, 'A02')!;
    expect(m.subject).toBe('New sign-in to your NaiView account');
    expect(m.from).toBe('NaiView <account@naiview.com>');
    expect(m.text).toContain('Chrome on Windows');
    expect(m.text).toContain('India');
    expect(m.text).toContain(`${ORIGIN}/account/this-was-me`);
    expect(securePath()).toMatch(/^\/account\/secure\/[0-9a-f-]{36}\.\d{13}\.[0-9a-f]{32}$/);
    await other.signIn(email);
    expect(kinds(email).filter((k) => k === 'A02')).toHaveLength(1);
  });

  it('asks before signing out, then signs out every device and sends A03', async () => {
    const a = new Browser(env);
    await a.signIn(email);
    const b = new Browser(env);
    await b.signIn(email);
    const stranger = new Browser(env);
    const ask = await stranger.get(securePath());
    expect(ask.status).toBe(200);
    const html = await ask.text();
    expect(html).toContain('Sign out every device?');
    expect(html).toContain('noindex');
    expect((await a.get('/account')).status).toBe(200);

    const done = await stranger.post(securePath(), {});
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('Every device is signed out');
    expect((await a.get('/account')).status).toBe(303);
    expect((await b.get('/account')).status).toBe(303);
    const m = env.mailer.lastTo(email, 'A03')!;
    expect(m.subject).toBe('We signed you out of NaiView everywhere');
    expect(m.text).toMatch(/We signed out every device that was signed in, [1-9]\d* in all\./);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('refuses a changed, cross-site or week-old link', async () => {
    const path = securePath();
    const b = new Browser(env);
    expect((await b.get(path.replace(/.$/, (c) => (c === '0' ? '1' : '0')))).status).toBe(404);
    expect((await b.post(path, {}, { csrf: null })).status).toBe(403);
    env.clock.advance(8 * 86_400_000);
    expect((await b.get(path)).status).toBe(404);
    env.clock.advance(-8 * 86_400_000);
  });

  it('thanks the person who says it was them', async () => {
    const res = await new Browser(env).get('/account/this-was-me');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Thanks for checking');
  });
});

describe('sign out everywhere else (A20)', () => {
  it('ends every other session, keeps this one, and emails the person', async () => {
    const email = 'two.devices@kirantraders.example';
    const phone = new Browser(env, { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605.1.15' });
    await phone.signIn(email, 'member', 'Dev Shah');
    const laptop = new Browser(env, { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36' });
    await laptop.signIn(email);
    expect(await (await laptop.get('/account')).text()).toContain('Sign out everywhere else');

    const res = await laptop.post('/account/sessions/end-others', {});
    expect(res.headers.get('location')).toBe('/account');
    expect((await laptop.get('/account')).status).toBe(200);
    expect((await phone.get('/account')).status).toBe(303);
    const m = env.mailer.lastTo(email, 'A20')!;
    expect(m.text).toContain('We ended 1 other sign-in. You’re still signed in on Chrome on Windows.');
    expect(await (await laptop.get('/account')).text()).not.toContain('Sign out everywhere else');
  });
});

describe('claiming a page (F02)', () => {
  it('tells the new owner, and nobody else', async () => {
    const owner = new Browser(env);
    await owner.signIn('neha@taaracrm.example', 'business', 'Neha Rao');
    await owner.post('/business/claim/taara-crm', {});
    const m = env.mailer.lastTo('neha@taaracrm.example', 'F02')!;
    expect(m.subject).toBe('You manage Taara CRM on NaiView now');
    expect(m.text).toContain(`${ORIGIN}/business/listings/taara-crm`);

    const colleague = new Browser(env);
    await colleague.signIn('amit@taaracrm.example', 'business');
    await colleague.post('/business/claim/taara-crm', {});
    expect(kinds('amit@taaracrm.example')).not.toContain('F02');
  });
});

describe('reports (D01)', () => {
  it('confirms a report with its reference and decision date', async () => {
    const email = 'kavya@vidyacoaching.example';
    const buyer = new Browser(env);
    await buyer.signIn(email);
    const r = await latestReview('saral-sales');
    await buyer.post(`/reviews/${r.publicId}/report`, { reason: 'fake', details: 'The writer says they used it for two years, but it launched six months ago.' });
    const m = env.mailer.lastTo(email, 'D01')!;
    expect(m.from).toBe('NaiView Trust team <trust@naiview.com>');
    expect(m.subject).toMatch(/^We got your report T-[0-9A-F]{6}$/);
    expect(m.text).toContain('Reason: It looks fake, or the writer never used this product');
    expect(m.text).toMatch(/Decision by: \d{1,2} [A-Z][a-z]{2} 2026/);
  });
});

describe('a business replies (C12) and the one-click stop link', () => {
  let authorEmail = '';
  let stop = '';

  it('emails the reviewer the reply, with a per-person stop link', async () => {
    const owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
    const r = await latestReview('patang-crm');
    const author = (await env.deps.db.select().from(users).where(eq(users.id, r.authorId)))[0]!;
    authorEmail = await env.deps.keys.decrypt(author.emailEnc);

    await owner.post(`/business/listings/patang-crm/reviews/${r.publicId}/reply`, { reply: 'Thank you for the review. The report builder ships in January. — Riya, Patang Labs', show: 'all' });
    const m = env.mailer.lastTo(authorEmail, 'C12')!;
    expect(m.subject).toBe('Patang Labs replied to your review');
    expect(m.text).toContain('The report builder ships in January.');
    expect(m.unsubscribeUrl).toMatch(new RegExp(`^${ORIGIN}/emails/stop/[0-9a-f-]{36}\\.replies\\.[0-9a-f]{32}$`));
    expect(m.html).toContain(m.unsubscribeUrl!);
    stop = new URL(m.unsubscribeUrl!).pathname;
  });

  it('only asks when the link is opened, so link scanners change nothing', async () => {
    const page = await new Browser(env).get(stop);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Stop reply emails?');
    expect((await userByEmail(authorEmail)).replyEmails).toBe(true);
  });

  it('stops reply emails on the button, or a mail provider’s one-click POST, without signing in', async () => {
    // A one-click POST comes from the mail provider: no session, no Origin, no CSRF cookie.
    const res = await env.app.request(`${ORIGIN}${stop}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('You won’t get these emails');
    expect((await userByEmail(authorEmail)).replyEmails).toBe(false);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('refuses a link whose signature is wrong, or made for someone else', async () => {
    const [, id, , sig] = /\/emails\/stop\/([0-9a-f-]{36})\.(replies)\.([0-9a-f]{32})$/.exec(stop)!;
    const forged = [`/emails/stop/${id}.replies.${'0'.repeat(32)}`, `/emails/stop/00000000-0000-7000-8000-000000000000.replies.${sig}`, `/emails/stop/${id}.news.${sig}`, '/emails/stop/nonsense'];
    for (const path of forged) {
      expect((await new Browser(env).get(path)).status).toBe(404);
      const res = await env.app.request(`${ORIGIN}${path}`, { method: 'POST' });
      expect(res.status).toBe(404);
    }
  });

  it('lets a signed-in person turn reply emails back on from their account', async () => {
    const b = new Browser(env);
    await b.signIn(authorEmail);
    expect(await (await b.get('/account')).text()).toContain('Email me when a business replies to my review');
    const res = await b.post('/account/emails', { replies: 'yes' });
    expect(res.headers.get('location')).toBe('/account#emails');
    expect((await userByEmail(authorEmail)).replyEmails).toBe(true);
    await b.post('/account/emails', {});
    expect((await userByEmail(authorEmail)).replyEmails).toBe(false);
  });

  it('sends no reply email to someone who turned them off', async () => {
    // A review with no reply yet, whose writer stops reply emails first.
    const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
    const live = await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, l!.id), eq(reviews.status, 'published'))).orderBy(desc(reviews.publishedAt));
    const r = live.find((x) => x.authorId !== live[0]!.authorId)!;
    const writer = (await env.deps.db.select().from(users).where(eq(users.id, r.authorId)))[0]!;
    const email = await env.deps.keys.decrypt(writer.emailEnc);
    const b = new Browser(env);
    await b.signIn(email);
    await b.post('/account/emails', {});

    const owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
    const res = await owner.post(`/business/listings/patang-crm/reviews/${r.publicId}/reply`, { reply: 'Thanks for taking the time to write this review for us.', show: 'all' });
    expect(res.status).toBe(303);
    expect(env.mailer.sent.some((m) => m.kind === 'C12' && m.subject === 'Patang Labs replied to your review' && m.to === email)).toBe(false);
    // The same reply to someone who kept them on does send one: the check above isn't passing by accident.
    expect(env.mailer.sent.filter((m) => m.kind === 'C12')).toHaveLength(1);
  });

});
