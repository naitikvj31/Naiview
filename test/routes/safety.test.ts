/** “Is this really NaiView?” (Y06): checks, reports, the desk, and keeping reports a year. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweepSafety } from '../../src/modules/safety';
import { SCAM } from '../../src/modules/safety/domain';
import { scamReports } from '../../src/modules/safety/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, metaOf, type TestEnv } from '../helpers';

const PATH = '/trust/is-this-naiview';
let env: TestEnv;
let support: Browser;
let mod: Browser;

beforeAll(async () => {
  env = await makeEnv();
  await deskBrowser(env, 'sana', 'Sana Khan', 'support');
});
afterAll(() => env.close());

const check = async (q: string, b = new Browser(env)) => (await b.get(`${PATH}?q=${encodeURIComponent(q)}`)).text();
const STORY = 'Someone from offers@naiveiw.com asked me to pay 5,000 rupees by UPI to remove a bad review.';

describe('the page', () => {
  it('is public, indexed once, private to each visitor, and linked from the footer and sitemap', async () => {
    const b = new Browser(env);
    const res = await b.get(PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    const meta = metaOf(html);
    expect(meta.robots).toBe('index, follow');
    expect(meta.canonical).toBe(`http://localhost${PATH}`);
    expect(html).toContain('NaiView never');
    expect(await (await b.get('/')).text()).toContain(`href="${PATH}"`);
    expect(await (await b.get('/sitemaps/core.xml')).text()).toContain(PATH);
    expect(metaOf(await check('naiview.com')).robots).toBe('noindex, nofollow');
  });
});

describe('checking', () => {
  it('names what our real addresses send, and warns about lookalikes, other sites and phone numbers', async () => {
    expect(await check('account@naiview.com')).toContain('NaiView sends sign-in codes and account emails from account@naiview.com');
    expect(await check('offers@naiveiw.com')).toContain('naiveiw.com looks like NaiView but isn’t');
    expect(await check('https://naiview.com.evil.example/login')).toContain('naiview.com.evil.example looks like NaiView but isn’t');
    expect(await check('http://naiview.com/r/abc')).toContain('Real NaiView links always start with https');
    expect(await check('someone@gmail.com')).toContain('gmail.com isn’t ours');
    expect(await check('+91 98765 43210')).toContain('NaiView has no phone line');
    expect(await check('hello')).toContain('We couldn’t read that');
  });

  it('confirms a real team address without naming the person, and catches made-up ones', async () => {
    const real = await check('Sana@NaiView.com');
    expect(real).toContain('This is a NaiView team address');
    expect(real).not.toContain('Sana Khan');
    expect(await check('ceo@naiview.com')).toContain('Nobody at NaiView uses ceo@naiview.com');
  });

  it('shows what was pasted as text, never as markup', async () => {
    const html = await check('"><script>alert(1)</script>');
    expect(html).not.toContain('<script>alert(1)');
  });

  it('stops after 30 checks an hour from one connection', async () => {
    const b = new Browser(env);
    for (let i = 0; i < SCAM.checksPerHour; i++) await check('naiview.com', b);
    expect(await check('naiview.com', b)).toContain('You’ve checked a lot from this connection');
    env.clock.advance(3_601_000);
    expect(await check('naiview.com', b)).toContain('Real NaiView links always start with https');
  });
});

describe('reporting', () => {
  it('refuses a report without the CSRF token, or one that is too short', async () => {
    const b = new Browser(env);
    expect((await b.post(`${PATH}/report`, { text: STORY }, { csrf: null })).status).toBe(403);
    const short = await b.post(`${PATH}/report`, { text: 'scam', email: 'nope' });
    expect(short.status).toBe(422);
    const html = await short.text();
    expect(html).toContain('Tell us what happened in 20 to 1,000 characters');
    expect(html).toContain('Enter an email address like you@company.com');
    expect(await env.deps.db.select().from(scamReports)).toEqual([]);
  });

  it('keeps the report with the email encrypted, and gives a number only the sender can show', async () => {
    const b = new Browser(env);
    const res = await b.post(`${PATH}/report`, [
      ['text', STORY],
      ['email', 'Owner@Shop.example'],
      ['asked', 'remove'],
      ['asked', 'pay'],
      ['asked', 'made-up'],
    ]);
    expect(res.status).toBe(303);
    const to = res.headers.get('location')!;
    expect(to).toMatch(/^\/trust\/is-this-naiview\?sent=1001&sig=[\w-]+#report$/);
    const done = await (await b.get(to.replace(/#.*/, ''))).text();
    expect(done).toContain('Thank you. Your report is SC-1001.');
    expect(metaOf(done).robots).toBe('noindex, nofollow');

    const [row] = await env.deps.db.select().from(scamReports);
    expect(row).toMatchObject({ number: 1001, body: STORY, asked: ['remove', 'pay'], status: 'open' });
    expect(row!.emailEnc).not.toContain('shop.example');
    expect(row!.emailEnc).not.toContain('Shop.example');
    // J09: the number, and an answer by the next working day.
    const ack = env.mailer.lastTo('owner@shop.example', 'J09')!;
    expect(ack.subject).toBe('[SC-1001] We’re checking the message you sent us');
    expect(ack.text).toContain('Hi there, we’ll look at what you sent and tell you by 22 Dec 2026 (UTC) whether it really came from NaiView.');

    expect(await (await b.get(`${PATH}?sent=1002&sig=${to.match(/sig=([\w-]+)/)![1]}`)).text()).not.toContain('Your report is');
  });

  it('takes 5 reports an hour from one connection', async () => {
    const b = new Browser(env);
    for (let i = 0; i < SCAM.reportsPerHour; i++) expect((await b.post(`${PATH}/report`, { text: `${STORY} (${i})` })).status).toBe(303);
    const over = await b.post(`${PATH}/report`, { text: STORY });
    expect(over.status).toBe(429);
    expect(await over.text()).toContain('Too many reports from this connection');
  });
});

describe('the desk', () => {
  // Signed in here: the checks above move the clock past a desk session.
  beforeAll(async () => {
    [support, mod] = [await deskBrowser(env, 'tara', 'Tara Das', 'support'), await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator')];
  });

  it('is for support, trust leads and admins, and is where support starts', async () => {
    expect((await mod.get('/scam-reports')).status).toBe(403);
    expect((await support.get('/')).status).toBe(200);
  });

  it('shows each report with its asks and the decrypted email, and marks it done once', async () => {
    const html = await (await support.get('/scam-reports')).text();
    expect(html).toContain('SC-1001');
    expect(html).toContain('Pay to remove or hide a review');
    expect(html).toContain('owner@shop.example');
    expect(html).toContain('We said we’d answer by 22 Dec 2026');
    expect(html).toMatch(/Scam reports[\s\S]*?class="[^"]*count[^"]*"[^>]*>6</);

    const [row] = await env.deps.db.select().from(scamReports).where(eq(scamReports.number, 1001));
    const res = await support.post(`/scam-reports/${row!.id}/done`, {});
    expect(res.headers.get('location')).toBe('/scam-reports?done=closed');
    expect((await support.post(`/scam-reports/${row!.id}/done`, {})).headers.get('location')).toBe('/scam-reports?done=gone');
    expect(await (await support.get('/scam-reports?show=done')).text()).toContain('SC-1001');
    expect(await (await support.get('/scam-reports')).text()).not.toContain('SC-1001');

    const logged = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'safety.scam_report_done'));
    expect(logged.map((a) => a.target)).toEqual(['SC-1001']);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('forgets reports after a year', async () => {
    const before = (await env.deps.db.select().from(scamReports)).length;
    env.clock.advance((SCAM.keepDays + 1) * 86_400_000);
    await env.deps.db.insert(scamReports).values({ id: crypto.randomUUID(), body: STORY, createdAt: env.deps.now() });
    expect(await sweepSafety(env.deps)).toEqual({ scamReports: before, grievances: 0, grievancesDueSoon: 0, securityIncidents: 0, legalRequests: 0, legalFiles: 0, claimantEmails: 0, securityReports: 0, securityReportEmails: 0 });
    expect((await env.deps.db.select().from(scamReports)).length).toBe(1);
  });
});

describe('telling the reporter', () => {
  it('sends J09 only with an email, and at most 3 a day to one address', async () => {
    const sent = () => env.mailer.sent.filter((m) => m.kind === 'J09' && m.to === 'victim@inbox.example').length;
    const none = env.mailer.sent.filter((m) => m.kind === 'J09').length;
    expect((await new Browser(env).post(`${PATH}/report`, { text: STORY })).status).toBe(303);
    expect(env.mailer.sent.filter((m) => m.kind === 'J09').length).toBe(none);
    for (let i = 0; i < SCAM.acksPerAddressPerDay + 1; i++) expect((await new Browser(env).post(`${PATH}/report`, { text: `${STORY} (${i})`, email: 'victim@inbox.example' })).status).toBe(303);
    expect(sent()).toBe(SCAM.acksPerAddressPerDay);
  });
});
