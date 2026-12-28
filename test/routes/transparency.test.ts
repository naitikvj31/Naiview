/** Transparency reports (M03): counted from real decisions, approved by a second person, then public and emailed to news readers. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { NEWS_WORDING } from '../../src/modules/identity/domain';
import { users } from '../../src/modules/identity/tables';
import { sendNews } from '../../src/modules/news';
import { foldSmall, smallCount } from '../../src/modules/news/domain';
import { issues } from '../../src/modules/news/tables';
import { reviewDecisions } from '../../src/modules/reviews/tables';
import { legalRequests } from '../../src/modules/safety/tables';
import { randomId, uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

const PAGE = '/trust/transparency/2026-h1';
const COURT = 'District Court of Example';

let env: TestEnv;
let vikram: Browser;
let ana: Browser;
let mod: Browser;
let ref = '';
const reviewIds = Array.from({ length: 8 }, () => uuidv7());
const decisionIds: string[] = [];

const done = (res: Response) => new URL(res.headers.get('location')!, 'http://x').searchParams.get('done');
const refOf = (res: Response) => new URL(res.headers.get('location')!, 'http://x').hash.slice(1);
const rowOf = async (r: string) => (await env.deps.db.select().from(issues).where(eq(issues.ref, r)))[0]!;
const drain = async () => {
  while ((await createEventBus().drainAll(env.deps)) > 0);
};

async function decide(review: number, action: 'publish' | 'fix' | 'reject' | 'remove', reason: string | null, at: string) {
  const publicId = randomId(8);
  decisionIds.push(publicId);
  await env.deps.db.insert(reviewDecisions).values({ id: uuidv7(), publicId, reviewId: reviewIds[review]!, action, reason, decidedBy: uuidv7(), decidedAt: new Date(at) });
}

async function request(kind: 'court' | 'gov' | 'police' | 'privacy' | 'business', at: string) {
  await env.deps.db.insert(legalRequests).values({ id: uuidv7(), kind, sender: COURT, about: 'A review of Patang CRM', ask: 'Take it down', receivedAt: new Date(at), dueAt: new Date(at), createdBy: uuidv7(), createdAt: new Date(at) });
}

beforeAll(async () => {
  env = await makeEnv();
  vikram = await deskBrowser(env, 'vikram', 'Vikram Rao', 'trust_lead');
  ana = await deskBrowser(env, 'ana', 'Ana Roy', 'admin');
  mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');

  // January to June 2026, India time: 1 Jan 00:00 IST is 31 Dec 18:30 UTC.
  await decide(0, 'publish', null, '2026-02-10T10:00:00Z');
  await decide(1, 'reject', 'fake', '2026-03-03T10:00:00Z');
  await decide(2, 'reject', 'fake', '2026-04-01T10:00:00Z');
  await decide(2, 'publish', null, '2026-05-01T10:00:00Z'); // put right on appeal: not removed
  await decide(3, 'remove', 'abuse', '2026-06-10T10:00:00Z');
  await decide(4, 'fix', 'personal_info', '2026-01-15T10:00:00Z');
  await decide(5, 'remove', 'legal_order', '2026-06-20T10:00:00Z');
  await decide(6, 'reject', 'conflict', '2026-06-30T19:00:00Z'); // 1 July in India: the next half-year
  await decide(7, 'publish', null, '2025-12-31T19:00:00Z'); // 1 January in India: this one
  await request('court', '2026-02-01T10:00:00Z');
  await request('court', '2026-03-01T10:00:00Z');
  await request('police', '2026-04-01T10:00:00Z');
  await request('privacy', '2026-05-01T10:00:00Z');
  await request('business', '2026-06-01T10:00:00Z');
  await request('gov', '2026-07-02T10:00:00Z');
});
afterAll(() => env.close());

describe('before a report is approved', () => {
  it('has a public list with none yet, kept out of search, and no page for the half-year', async () => {
    const res = await new Browser(env).get('/trust/transparency');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('None yet. Each report comes after its half-year ends.');
    expect(metaOf(html).robots).toBe('noindex, follow');
    for (const path of [PAGE, '/trust/transparency/2026-h2', '/trust/transparency/2026-h3', '/trust/transparency/latest']) expect((await new Browser(env).get(path)).status, path).toBe(404);
    expect(await (await new Browser(env).get('/sitemaps/core.xml')).text()).not.toContain('/trust/transparency');
    expect(await (await new Browser(env).get('/trust/how-we-check')).text()).toContain('href="/trust/transparency"');
  });
});

describe('starting a report on the desk', () => {
  it('is for trust leads and admins, and only for a half-year that has ended', async () => {
    expect((await mod.get('/transparency-reports')).status).toBe(403);
    expect((await mod.post('/transparency-reports', { period: '2026-h1' })).status).toBe(403);
    const html = await (await vikram.get('/transparency-reports')).text();
    expect(html).toContain('href="/transparency-reports"');
    expect(html).toContain('No reports yet.');
    for (const p of ['2026-h1', '2025-h2', '2025-h1', '2024-h2']) expect(html).toContain(`value="${p}"`);
    expect(html).not.toContain('value="2026-h2"');
    for (const period of ['2026-h2', '2024-h1', 'soon']) {
      const res = await vikram.post('/transparency-reports', { period });
      expect(res.status).toBe(422);
      expect(await res.text()).toContain('Choose a half-year that has ended.');
    }
    expect(await env.deps.db.select().from(issues)).toHaveLength(0);
  });

  it('shows the numbers as they stand while it waits, and the email it will send', async () => {
    const res = await vikram.post('/transparency-reports', { period: '2026-h1' });
    expect(done(res)).toBe('started');
    ref = refOf(res);
    expect(ref).toMatch(/^TR-[0-9A-Z]{6}$/);
    expect(await rowOf(ref)).toMatchObject({ kind: 'report', period: '2026-h1', status: 'waiting', numbers: null });
    const twice = await vikram.post('/transparency-reports', { period: '2026-h1' });
    expect(twice.status).toBe(422);
    expect(await twice.text()).toContain('January to June 2026 already has a report.');

    const html = await (await ana.get('/transparency-reports')).text();
    expect(html).toContain('The transparency report for January to June 2026');
    expect(html).toMatch(/Reviews checked<\/dt><dd>7</);
    expect(html).toMatch(/Removed<\/dt><dd>3</);
    expect(html).toMatch(/Fake reviews found<\/dt><dd>1</);
    expect(html).toMatch(/Legal orders received<\/dt><dd>3</);
    expect(html).toContain('Counted just now.');
    expect(html).toContain('Subject: NaiView transparency report: January to June 2026');
    expect(html).toContain(`aria-label="Approve ${ref}"`);
    expect(await (await new Browser(env).get(PAGE)).status).toBe(404);

    const list = await (await ana.get('/approvals')).text();
    expect(list).toContain('Transparency report');
    expect(list).toContain(`href="/transparency-reports#${ref}"`);
  });
});

describe('approving it', () => {
  it('needs a second person, then fixes the numbers, puts the page up and clears the cache', async () => {
    expect(done(await vikram.post(`/transparency-reports/${ref}/approve`, {}))).toBe('same');
    const row = await rowOf(ref);
    await expect(env.deps.db.update(issues).set({ status: 'approved', decidedBy: row.createdBy }).where(eq(issues.id, row.id))).rejects.toThrow();
    // An approved report always carries its numbers.
    await expect(env.deps.db.update(issues).set({ status: 'approved', decidedBy: uuidv7() }).where(eq(issues.id, row.id))).rejects.toThrow();

    const purged = env.edge.purged.length;
    const res = await ana.post(`/transparency-reports/${ref}/approve`, {});
    expect(done(res)).toBe('published');
    expect(await (await ana.get('/transparency-reports?done=published')).text()).toContain('Approved. The report is on the site now, and the emails start within the hour.');
    await drain();
    expect(env.edge.purged.slice(purged)).toContainEqual(['transparency']);
    expect((await rowOf(ref)).numbers).toEqual({
      checked: 7,
      removed: 3,
      fake: 1,
      orders: 3,
      reasons: [['abuse', 1], ['fake', 1], ['legal_order', 1]],
      requests: [['court', 2], ['police', 1], ['privacy', 1], ['business', 1]],
    });
    const [log] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'news.approved'));
    expect(log).toMatchObject({ actorKind: 'staff', target: `news:${ref}`, detail: { kind: 'report', period: '2026-h1', checked: 7, removed: 3, fake: 1, orders: 3 } });
    expect(done(await vikram.post(`/transparency-reports/${ref}/withdraw`, {}))).toBe('gone');
  });

  it('publishes counts only, with search tags that fit, and they never change afterwards', async () => {
    // A decision recorded late, after approval, changes nothing in the published report.
    await decide(0, 'remove', 'abuse', '2026-06-29T10:00:00Z');
    const res = await new Browser(env).get(PAGE);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('public');
    const html = await res.text();
    const meta = metaOf(html);
    expect(meta.title).toBe('Transparency report: January to June 2026 | NaiView');
    expect(meta.title!.length).toBeGreaterThanOrEqual(30);
    expect(meta.title!.length).toBeLessThanOrEqual(60);
    expect(meta.description!.length).toBeGreaterThanOrEqual(70);
    expect(meta.description!.length).toBeLessThanOrEqual(155);
    expect(meta.canonical).toBe(`${ORIGIN}${PAGE}`);
    expect(meta.robots).toBe('index, follow');
    expect(html).toMatch(/Reviews checked<\/dt><dd>7</);
    expect(html).toMatch(/Removed<\/dt><dd>3</);
    expect(html).toContain('A review deleted before we approved this report isn’t counted.');
    // Every row here is under 5: one row adds them up, and none says which kind it was.
    expect(html).toMatch(/Fake reviews found<\/dt><dd>Fewer than 5</);
    expect(html).toMatch(/Legal orders received<\/dt><dd>Fewer than 5</);
    expect(html).toContain('<td>Other, fewer than 5 each</td><td class="num">3</td>');
    expect(html).toContain('<td>Other, fewer than 5 each</td><td class="num">5</td>');
    for (const s of ['Abuse, hate or threats', 'Not written by a real user', 'A court or government order', 'Court order', 'Police or agency asks for data', 'Complaint about someone’s private details']) expect(html).not.toContain(`<td>${s}</td>`);
    // Nothing that points to a person, a review or a business.
    expect(html).not.toContain(COURT);
    expect(html).not.toContain('Patang CRM');
    for (const id of [...decisionIds, ...reviewIds]) expect(html).not.toContain(id);

    const list = await new Browser(env).get('/trust/transparency');
    const listHtml = await list.text();
    expect(metaOf(listHtml).robots).toBe('index, follow');
    const listMeta = metaOf(listHtml);
    expect(listMeta.title!.length).toBeLessThanOrEqual(60);
    expect(listMeta.description!.length).toBeGreaterThanOrEqual(70);
    expect(listMeta.description!.length).toBeLessThanOrEqual(155);
    expect(listHtml).toContain(`<a href="${PAGE}">January to June 2026</a>: 7 reviews checked, 3 removed.`);

    const sitemap = await (await new Browser(env).get('/sitemaps/core.xml')).text();
    expect(sitemap).toContain(`<loc>${ORIGIN}/trust/transparency</loc>`);
    expect(sitemap).toContain(`<loc>${ORIGIN}${PAGE}</loc>`);

    const desk = await (await vikram.get('/transparency-reports')).text();
    expect(desk).toContain('See the report for January to June 2026');
    expect(desk).toContain(`href="${ORIGIN}${PAGE}"`);
    expect(desk).not.toContain('value="2026-h1"');
    expect(desk).not.toContain('Counted just now.');
  });
});

describe('small counts', () => {
  it('prints 0 and 5 or more, and folds the rest into one row', () => {
    expect([0, 1, 4, 5, 1236].map(smallCount)).toEqual(['0', 'Fewer than 5', 'Fewer than 5', '5', '1,236']);
    expect(foldSmall([['fake', 9], ['abuse', 5], ['conflict', 4], ['off_topic', 1]])).toEqual([['fake', 9], ['abuse', 5], ['Other, fewer than 5 each', 5]]);
    expect(foldSmall([['fake', 9]])).toEqual([['fake', 9]]);
  });
});

describe('emailing M03', () => {
  it('goes to members with news on, and says what the report found', async () => {
    const add = async (email: string, newsletter: boolean) =>
      env.deps.db.insert(users).values({ id: uuidv7(), emailHash: await env.deps.keys.hash('email', email), emailEnc: await env.deps.keys.encrypt(email), emailDomain: 'example.com', state: 'active', displayName: 'Reader Person', newsletter, newsWording: newsletter ? NEWS_WORDING : null });
    for (const e of ['one@example.com', 'two@example.com', 'three@example.com']) await add(e, true);
    await add('quiet@example.com', false);

    expect((await sendNews(env.deps)).newsEmails).toBe(3);
    const before = env.mailer.sent.length;
    await drain();
    const m03 = env.mailer.sent.slice(before).filter((m) => m.kind === 'M03');
    expect(m03.map((m) => m.to).sort()).toEqual(['one@example.com', 'three@example.com', 'two@example.com']);
    const mail = env.mailer.lastTo('two@example.com', 'M03')!;
    expect(mail.subject).toBe('NaiView transparency report: January to June 2026');
    expect(mail.text).toContain('Reviews checked: 7\nRemoved: 3\nFake reviews found: Fewer than 5\nLegal orders received: Fewer than 5');
    expect(mail.text).toContain(`Read the report: ${ORIGIN}${PAGE}`);
    expect(mail.unsubscribeUrl).toMatch(/\/emails\/stop\/[0-9a-f-]{36}\.news\.[0-9a-f]{32}$/);
    expect(await (await ana.get('/transparency-reports')).text()).toContain('Emailed 3 people');
  });
});
