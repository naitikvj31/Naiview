/** The Grievance Officer (Y07): anyone complains, gets a case number by email, and a trust lead decides within 15 days. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { sweepSafety } from '../../src/modules/safety';
import { GRIEVANCE } from '../../src/modules/safety/domain';
import { grievances } from '../../src/modules/safety/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, metaOf, type TestEnv } from '../helpers';

const PATH = '/trust/grievance';
const STORY = 'A review of my shop gives my home address and phone number. I reported it a week ago and it is still up.';
let env: TestEnv;
/** Asha's first case, followed from filing to decision. */
let asha = '';

beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const file = (b: Browser, over: Record<string, string> = {}) =>
  b.post(PATH, { topic: 'content', link: 'https://naiview.com/products/neev-crm/reviews', body: STORY, name: 'Asha  Verma', email: 'Asha@Shop.example', ...over });

describe('the page', () => {
  it('is public, indexed, private to each visitor, and linked from the footer, privacy notice, terms and sitemap', async () => {
    const b = new Browser(env);
    const res = await b.get(PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    expect(metaOf(html).robots).toBe('index, follow');
    expect(html).toContain('grievance@naiview.com');
    expect(html).toContain('Within 15 days');
    expect(html).toContain('Grievance Appellate Committee');
    for (const p of ['/', '/privacy', '/terms']) expect(await (await b.get(p)).text()).toContain(`href="${PATH}"`);
    expect(await (await b.get('/sitemaps/core.xml')).text()).toContain(PATH);
  });

  it('names the Grievance Officer when one is set', async () => {
    const named = await makeEnv({ GRIEVANCE_OFFICER: 'Asha Verma' });
    try {
      expect(await (await new Browser(named).get(PATH)).text()).toMatch(/Name<\/dt>\s*<dd[^>]*>Asha Verma/);
    } finally {
      await named.close();
    }
  });
});

describe('complaining', () => {
  it('refuses a form without the CSRF token, or with missing parts', async () => {
    const b = new Browser(env);
    expect((await b.post(PATH, { topic: 'content', body: STORY, name: 'Asha', email: 'a@shop.example' }, { csrf: null })).status).toBe(403);
    const bad = await b.post(PATH, { topic: 'money', body: 'too short', name: 'A', email: 'nope' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Choose what it is about.');
    expect(html).toContain('Use 30 to 2,000 characters.');
    expect(html).toContain('Use 2 to 80 characters.');
    expect(html).toContain('Enter an email address like name@example.com.');
    expect(await env.deps.db.select().from(grievances)).toEqual([]);
  });

  it('keeps it with name and email encrypted, emails the case number at once, and shows it only to the sender', async () => {
    const b = new Browser(env);
    const before = env.mailer.sent.length;
    const res = await file(b);
    expect(res.status).toBe(303);
    const to = res.headers.get('location')!;
    expect(to).toMatch(/^\/trust\/grievance\?case=GR-[0-9A-Z]{6}&sig=[\w-]+#grievance$/);
    const caseId = to.match(/case=(GR-\w+)/)![1]!;
    asha = caseId;

    const [row] = await env.deps.db.select().from(grievances);
    expect(row).toMatchObject({ caseId, topic: 'content', body: STORY, status: 'open' });
    expect(row!.dueAt.getTime() - row!.createdAt.getTime()).toBe(GRIEVANCE.days * 86_400_000);
    expect(row!.nameEnc).not.toContain('Asha');
    expect(row!.emailEnc).not.toContain('shop.example');

    const mail = env.mailer.sent.slice(before).find((m) => m.to === 'asha@shop.example');
    expect(mail?.kind).toBe('B11');
    expect(mail?.subject).toBe(`We got your grievance ${caseId}`);
    expect(mail?.text).toContain('Hi Asha,');
    expect(mail?.text).toContain('A review, reply or other content on NaiView');

    const done = await (await b.get(to.replace(/#.*/, ''))).text();
    expect(done).toContain(`Thank you. Your case is ${caseId}.`);
    expect(done).toMatch(/We emailed a\*+@shop\.example to confirm/);
    expect(metaOf(done).robots).toBe('noindex, nofollow');
    expect(await (await b.get(`${PATH}?case=GR-AAAAAA&sig=${to.match(/sig=([\w-]+)/)![1]}`)).text()).not.toContain('Your case is');

    const [a] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'safety.grievance_filed'));
    expect(a).toMatchObject({ actorKind: 'system', target: caseId });
  });

  it('takes 3 an hour from one connection, and sends one address 3 a day', async () => {
    const b = new Browser(env);
    for (let i = 0; i < GRIEVANCE.perHour; i++) expect((await file(b, { email: `p${i}@shop.example` })).status).toBe(303);
    const over = await file(b, { email: 'p9@shop.example' });
    expect(over.status).toBe(429);
    expect(await over.text()).toContain('Too many grievances from this connection or to this email today');

    env.clock.advance(3_601_000);
    // Asha's address already had one above: two more from other networks reach it, the next doesn't.
    for (let i = 0; i < GRIEVANCE.perAddressPerDay - 1; i++) expect((await file(new Browser(env, { 'cf-connecting-ip': `198.51.100.${i + 10}` }))).status).toBe(303);
    expect((await file(new Browser(env, { 'cf-connecting-ip': '198.51.100.99' }))).status).toBe(429);
  });
});

describe('the desk', () => {
  let lead: Browser;
  let mod: Browser;
  let admin: Browser;
  beforeAll(async () => {
    [lead, mod, admin] = [await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead'), await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator'), await deskBrowser(env, 'arun', 'Arun Rao', 'admin')];
  });

  it('is for trust leads only, with the open count in the menu', async () => {
    expect((await mod.get('/grievances')).status).toBe(403);
    expect((await admin.get('/grievances')).status).toBe(403);
    const html = await (await lead.get('/grievances')).text();
    expect(html).toMatch(/Grievances[\s\S]*?class="[^"]*count[^"]*"[^>]*>6</);
    expect(html).toContain('Decide by');
  });

  it('shows one case without the full email, and only links our own pages', async () => {
    const [row] = await env.deps.db.select().from(grievances).where(eq(grievances.caseId, asha));
    const html = await (await lead.get(`/grievances/${row!.caseId}`)).text();
    expect(html).toContain('Asha Verma');
    expect(html).not.toContain('asha@shop.example');
    expect(html).toContain(STORY);
    expect((await lead.get('/grievances/GR-NOPE00')).status).toBe(404);
    expect((await lead.get('/grievances/nonsense')).status).toBe(404);

    await env.deps.db.update(grievances).set({ link: 'https://evil.example/login' }).where(eq(grievances.id, row!.id));
    const theirs = await (await lead.get(`/grievances/${row!.caseId}`)).text();
    expect(theirs).not.toContain('href="https://evil.example/login"');
    expect(theirs).toContain('https://evil.example/login');
    await env.deps.db.update(grievances).set({ link: '/products/neev-crm/reviews' }).where(eq(grievances.id, row!.id));
    expect(await (await lead.get(`/grievances/${row!.caseId}`)).text()).toContain('href="http://localhost/products/neev-crm/reviews"');
    await env.deps.db.update(grievances).set({ link: row!.link }).where(eq(grievances.id, row!.id));
  });

  it('tells the Grievance Officer two days before the limit, once', async () => {
    const open = await env.deps.db.select().from(grievances).where(eq(grievances.status, 'open'));
    env.clock.advance(Math.min(...open.map((g) => g.dueAt.getTime())) - env.deps.now().getTime() - 86_400_000);
    const before = env.mailer.sent.length;
    const { grievancesDueSoon } = await sweepSafety(env.deps);
    expect(grievancesDueSoon).toBeGreaterThan(0);
    await createEventBus().drainAll(env.deps);
    const sent = env.mailer.sent.slice(before).filter((m) => m.kind === 'K14');
    expect(sent).toHaveLength(grievancesDueSoon);
    expect(new Set(sent.map((m) => m.to))).toEqual(new Set(['neha@naiview.com']));
    expect(sent[0]!.subject).toMatch(/^Grievance GR-[A-Z0-9]{6} is due on \d{1,2} [A-Z][a-z]{2} 20\d\d$/);
    expect(sent[0]!.text).toMatch(/\/grievances\/GR-[A-Z0-9]{6}/);
    expect((await sweepSafety(env.deps)).grievancesDueSoon).toBe(0);
  });

  it('marks it late after 15 days', async () => {
    env.clock.advance(16 * 86_400_000);
    lead = await deskBrowser(env, 'neha2', 'Neha Two', 'trust_lead');
    expect(await (await lead.get('/grievances')).text()).toContain('Late by');
  });

  it('sends the decision word for word with how to appeal, once, and logs it', async () => {
    const [row] = await env.deps.db.select().from(grievances).where(eq(grievances.caseId, asha));
    const short = await lead.post(`/grievances/${row!.caseId}/decide`, { decision: 'Removed.' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Use 20 to 1000 characters.');

    const before = env.mailer.sent.length;
    const decision = 'We removed the review. It gave your home address, which our guidelines don’t allow.';
    const res = await lead.post(`/grievances/${row!.caseId}/decide`, { decision });
    expect(res.headers.get('location')).toBe('/grievances?done=sent');
    const mail = env.mailer.sent.slice(before).find((m) => m.to === 'asha@shop.example');
    expect(mail?.kind).toBe('B12');
    expect(mail?.text).toContain(decision);
    expect(mail?.text).toContain('gac.gov.in within 30 days');
    expect((await lead.post(`/grievances/${row!.caseId}/decide`, { decision })).headers.get('location')).toBe('/grievances?done=gone');
    expect(await (await lead.get('/grievances?show=decided')).text()).toContain(row!.caseId);

    const [a] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'safety.grievance_decided'));
    expect(a).toMatchObject({ actorKind: 'staff', target: row!.caseId, detail: { late: true } });
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('deletes a case a year after its decision, and keeps open ones', async () => {
    const open = (await env.deps.db.select().from(grievances).where(eq(grievances.status, 'open'))).length;
    env.clock.advance((GRIEVANCE.keepDays + 1) * 86_400_000);
    expect(await sweepSafety(env.deps)).toMatchObject({ grievances: 1 });
    expect((await env.deps.db.select().from(grievances)).length).toBe(open);
  });
});
