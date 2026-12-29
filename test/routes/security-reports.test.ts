/** Security reports (J10): the trust center's form, the reporter's email, the security team's desk, and forgetting. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweepSafety } from '../../src/modules/safety';
import { SEC_REPORT } from '../../src/modules/safety/security-domain';
import { securityReports } from '../../src/modules/safety/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, metaOf, type TestEnv } from '../helpers';

const PATH = '/trust/security/report';
const DAY = 86_400_000;
const TITLE = 'Stored script in a business name field';
const STEPS = 'Set the business name to <script>alert(1)</script> on the dashboard, then open the product page as a visitor.';
let env: TestEnv;

beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

describe('the form', () => {
  it('is public, indexed, linked from the security page, the footer, security.txt and the sitemap', async () => {
    const b = new Browser(env);
    const res = await b.get(PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    expect(metaOf(html).robots).toBe('index, follow');
    expect(html).toContain('replies within 3 working days');
    expect(html).toContain('We don’t pay rewards for reports.');
    const policy = await (await b.get('/trust/security')).text();
    expect(policy).toContain(`href="${PATH}"`);
    expect(policy).toContain('<h2 class="h2">Found a security bug?</h2>');
    expect(policy).toContain('href="/.well-known/security.txt"');
    expect(await (await b.get('/')).text()).toContain(`href="${PATH}"`);
    const txt = await (await b.get('/.well-known/security.txt')).text();
    expect(txt).toContain(`Contact: http://localhost${PATH}\nContact: mailto:security@naiview.com\nExpires: `);
    expect(await (await b.get('/sitemaps/core.xml')).text()).toContain(PATH);
  });

  it('refuses a report without the CSRF token, or one that is too short', async () => {
    const b = new Browser(env);
    expect((await b.post(PATH, { title: TITLE, body: STEPS }, { csrf: null })).status).toBe(403);
    const bad = await b.post(PATH, { title: 'xss', body: 'it breaks', email: 'nope' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Say what the problem is in 5 to 120 characters.');
    expect(html).toContain('Describe what you found in 30 to 5,000 characters');
    expect(html).toContain('Enter an email address like you@company.com');
    expect(await env.deps.db.select().from(securityReports)).toEqual([]);
  });

  it('keeps the report with the email encrypted, sends J10, and shows the case number only to the sender', async () => {
    const b = new Browser(env);
    const res = await b.post(PATH, { title: TITLE, body: STEPS, place: 'https://naiview.com/products/patang-crm', email: 'Dev@Research.example' });
    expect(res.status).toBe(303);
    const to = res.headers.get('location')!;
    expect(to).toMatch(/^\/trust\/security\/report\?sent=1&sig=[\w-]+#report$/);
    const done = await (await b.get(to.replace(/#.*/, ''))).text();
    expect(done).toContain('Thank you. Your case is SEC-0001.');
    expect(done).toContain('will reply by 24 Dec 2026');
    expect(metaOf(done).robots).toBe('noindex, nofollow');
    expect(await (await b.get(`${PATH}?sent=2&sig=${to.match(/sig=([\w-]+)/)![1]}`)).text()).not.toContain('Your case is');

    const [row] = await env.deps.db.select().from(securityReports);
    expect(row).toMatchObject({ number: 1, title: TITLE, body: STEPS, place: 'https://naiview.com/products/patang-crm', status: 'open' });
    expect(row!.emailEnc).not.toMatch(/research\.example/i);
    // Monday 21 Dec plus 3 working days.
    const ack = env.mailer.lastTo('dev@research.example', 'J10')!;
    expect(ack.subject).toBe('[SEC-0001] We got your security report');
    expect(ack.text).toContain('Hi there, our security team has your report “Stored script in a business name field” and will reply by 24 Dec 2026 (UTC).');
  });

  it('sends J10 only with an email, at most 3 a day to one address, and takes 3 reports an hour from one connection', async () => {
    const sent = () => env.mailer.sent.filter((m) => m.kind === 'J10' && m.to === 'victim@inbox.example').length;
    const all = () => env.mailer.sent.filter((m) => m.kind === 'J10').length;
    const none = all();
    expect((await new Browser(env).post(PATH, { title: TITLE, body: STEPS })).status).toBe(303);
    expect(all()).toBe(none);
    for (let i = 0; i < SEC_REPORT.acksPerAddressPerDay + 1; i++) expect((await new Browser(env).post(PATH, { title: `${TITLE} ${i}`, body: STEPS, email: 'victim@inbox.example' })).status).toBe(303);
    expect(sent()).toBe(SEC_REPORT.acksPerAddressPerDay);

    const b = new Browser(env);
    for (let i = 0; i < SEC_REPORT.perHour; i++) expect((await b.post(PATH, { title: `${TITLE} ${i}`, body: STEPS })).status).toBe(303);
    const over = await b.post(PATH, { title: TITLE, body: STEPS });
    expect(over.status).toBe(429);
    expect(await over.text()).toContain('Too many reports from this connection');
  });
});

describe('the desk', () => {
  let lead: Browser;
  let support: Browser;
  // Signed in here: the posts above move nothing, but a fresh session keeps this block independent.
  beforeAll(async () => {
    [lead, support] = [await deskBrowser(env, 'vikram', 'Vikram Rao', 'trust_lead'), await deskBrowser(env, 'tara', 'Tara Das', 'support')];
  });

  it('is for trust leads and admins only, and shows in their menu', async () => {
    expect((await support.get('/security-reports')).status).toBe(403);
    expect((await support.get('/security-reports/1')).status).toBe(403);
    const html = await (await lead.get('/security-reports')).text();
    expect(html).toMatch(/Security reports[\s\S]*?class="[^"]*count[^"]*"[^>]*>9</);
    expect(html).toContain('SEC-0001: Stored script in a business name field');
    expect(html).toContain('Reply by 24 Dec 2026');
  });

  it('shows the report as text, with the decrypted email, and closes it once with a note', async () => {
    const page = await (await lead.get('/security-reports/1')).text();
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page).not.toContain('<script>alert(1)</script>');
    expect(page).toContain('dev@research.example');
    // The page they named is never a link on the desk.
    expect(page).not.toContain('href="https://naiview.com/products/patang-crm"');
    expect((await lead.get('/security-reports/99')).status).toBe(404);
    expect((await lead.get('/security-reports/abc')).status).toBe(404);

    const short = await lead.post('/security-reports/1/close', { note: 'ok' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Say what happened in 5 to 500 characters');

    const before = env.mailer.sent.length;
    const res = await lead.post('/security-reports/1/close', { note: 'Fixed: names are escaped on the product page now.' });
    expect(res.headers.get('location')).toBe('/security-reports?done=closed');
    expect(env.mailer.sent.length).toBe(before);
    expect((await lead.post('/security-reports/1/close', { note: 'Fixed twice?' })).headers.get('location')).toBe('/security-reports/1');
    const closed = await (await lead.get('/security-reports/1')).text();
    expect(closed).toContain('Fixed: names are escaped on the product page now.');
    expect(closed).toContain('By Vikram Rao');
    expect(await (await lead.get('/security-reports?show=closed')).text()).toContain('SEC-0001');
    expect(await (await lead.get('/security-reports')).text()).not.toContain('SEC-0001');

    const logged = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'safety.security_report_closed'));
    expect(logged.map((a) => a.target)).toEqual(['SEC-0001']);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});

describe('forgetting', () => {
  it('drops the email 30 days after closing and the report a year after; open ones stay', async () => {
    const at = (days: number) => new Date(env.deps.now().getTime() - days * DAY);
    const add = (number: string, closedDaysAgo: number | null) =>
      env.deps.db
        .insert(securityReports)
        .values({ id: crypto.randomUUID(), title: number, body: STEPS, emailEnc: 'enc', createdAt: at(400), dueAt: at(397), ...(closedDaysAgo === null ? {} : { status: 'closed' as const, note: 'Done.', closedAt: at(closedDaysAgo) }) });
    await add('old-open', null);
    await add('closed-31', 31);
    await add('closed-366', 366);
    const r = await sweepSafety(env.deps);
    expect(r.securityReports).toBe(1);
    // SEC-0001 closed today keeps its email; the one closed 31 days ago loses it.
    expect(r.securityReportEmails).toBe(1);
    const left = await env.deps.db.select({ title: securityReports.title, emailEnc: securityReports.emailEnc }).from(securityReports);
    expect(left.find((x) => x.title === 'closed-366')).toBeUndefined();
    expect(left.find((x) => x.title === 'closed-31')!.emailEnc).toBeNull();
    expect(left.find((x) => x.title === 'old-open')!.emailEnc).toBe('enc');
    expect(await sweepSafety(env.deps)).toMatchObject({ securityReports: 0, securityReportEmails: 0 });
  });

  it('is in the privacy notice', async () => {
    const html = await (await new Browser(env).get('/privacy')).text();
    expect(html).toContain('If you report a security problem');
    expect(html).toContain('Security reports: one year after we close them.');
  });
});
