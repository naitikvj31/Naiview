/** Approvals (Z05) and the platform admin home (Z01): what waits for a second person, and the admin's numbers. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { awardSeasons } from '../../src/modules/discovery/tables';
import { announcements } from '../../src/modules/notices/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { legalRequests } from '../../src/modules/safety/tables';
import { ringCases } from '../../src/modules/trust/tables';
import { sanctions } from '../../src/modules/vendors/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

const COURT = { kind: 'court', from: 'High Court, CS(OS) 101/2026', about: 'A review of a CRM', ask: 'Take down for now (interim order)', received: '' };
const NOTE = 'Interim order, checked with the court registry by phone.';

let env: TestEnv;
let vikram: Browser;
let ana: Browser;

beforeAll(async () => {
  env = await makeEnv();
  vikram = await deskBrowser(env, 'vikram', 'Vikram Rao', 'trust_lead');
  ana = await deskBrowser(env, 'ana', 'Ana Roy', 'admin');
});
afterAll(() => env.close());

const menuCount = (html: string) => /href="\/approvals"[^>]*>(?:(?!<\/a>).)*?<span class="desk-count">(\d+)<\/span>/s.exec(html)?.[1];

describe('approvals', () => {
  it('is for trust leads and admins, and starts empty', async () => {
    const mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
    expect((await mod.get('/approvals')).status).toBe(403);
    const html = await (await vikram.get('/approvals')).text();
    expect(html).toContain('<h1 class="h1">Approvals</h1>');
    expect(html).toContain('Nothing waits for a second person.');
    expect(menuCount(html)).toBe('0');
  });

  it('lists a legal decision and an award draft for the other person, oldest first', async () => {
    const [r] = await env.deps.db.select({ publicId: reviews.publicId }).from(reviews).where(eq(reviews.status, 'published')).limit(1);
    const logged = await vikram.post('/legal-requests/new', { ...COURT, reviews: `R-${r!.publicId.toUpperCase()}` });
    expect(logged.status).toBe(303);
    const n = Number(/\/legal-requests\/(\d+)/.exec(logged.headers.get('location')!)![1]);
    const decided = await vikram.post(`/legal-requests/${n}/decide`, { decision: 'remove', source: 'yes', number: 'yes', tell: 'yes', note: NOTE });
    expect(decided.status).toBe(303);
    env.clock.now = new Date(env.clock.now.getTime() + 60_000);
    expect((await ana.post('/awards/build', {})).headers.get('location')).toBe('/awards?done=built');

    const mine = await (await vikram.get('/approvals')).text();
    expect(mine).toContain('aria-label="Open LR-001"');
    expect(mine).toContain('Decided: Remove everywhere');
    expect(mine).toContain('You asked');
    expect(mine).toContain('Asked by Ana Roy');
    expect(mine.indexOf('LR-001')).toBeLessThan(mine.indexOf('Awards Q1 2027'));
    expect(menuCount(mine)).toBe('1');

    const theirs = await (await ana.get('/approvals')).text();
    expect(theirs).toContain('Asked by Vikram Rao');
    expect(theirs).toContain('1 for you to decide.');
    expect(menuCount(theirs)).toBe('1');
  });

  it('drops an item once the second person approves it', async () => {
    expect((await vikram.post('/awards/approve', {})).headers.get('location')).toBe('/awards?done=approved');
    const html = await (await vikram.get('/approvals')).text();
    expect(html).not.toContain('Awards Q1 2027');
    expect(html).toContain('LR-001');
  });
});

describe('the database', () => {
  const A = uuidv7();
  const B = uuidv7();
  const at = new Date('2026-12-21T06:00:00.000Z');
  const db = () => env.deps.db;
  const sanction = (v: Partial<typeof sanctions.$inferInsert>) =>
    db().insert(sanctions).values({ id: uuidv7(), caseId: uuidv7(), vendorId: uuidv7(), listingId: uuidv7(), step: 'alert', finding: 'f', until: at, openedBy: A, openedAt: at, ...v });
  const season = (v: Partial<typeof awardSeasons.$inferInsert>) => db().insert(awardSeasons).values({ id: uuidv7(), state: 'approved', lines: [], checked: 0, builtBy: A, builtAt: at, ...v });
  const legal = (v: Partial<typeof legalRequests.$inferInsert>) =>
    db().insert(legalRequests).values({ id: uuidv7(), kind: 'court', sender: 's', about: 'a', ask: 'a', receivedAt: at, dueAt: at, status: 'answered', decision: 'hide_in', decidedBy: A, createdBy: A, createdAt: at, ...v });
  const ring = (v: Partial<typeof ringCases.$inferInsert>) =>
    db().insert(ringCases).values({ id: uuidv7(), kind: 'network', hash: uuidv7(), lockAccounts: true, takeDown: false, note: 'n', userIds: [], reviewIds: [], state: 'approved', askedBy: A, askedAt: at, ...v });
  const notice = (v: Partial<typeof announcements.$inferInsert>) =>
    db().insert(announcements).values({ id: uuidv7(), ref: uuidv7(), kind: 'terms', changes: [], effectiveOn: '2027-02-01', status: 'approved', createdBy: A, createdAt: at, ...v });
  const refusedBy = async (write: Promise<unknown>) => {
    const err = await write.then(() => null, (e: Error) => e);
    return (err?.cause as { constraint?: string } | undefined)?.constraint ?? null;
  };

  it('refuses an approval by the person who asked, for everything on the page', async () => {
    expect(await refusedBy(sanction({ status: 'active', approvedBy: A }))).toBe('sanctions_two_people_ck');
    expect(await refusedBy(season({ approvedBy: A }))).toBe('award_seasons_two_people_ck');
    expect(await refusedBy(legal({ approvedBy: A }))).toBe('legal_requests_second_ck');
    expect(await refusedBy(legal({ approvedBy: B, liftAskedBy: A, liftedBy: A, liftedAt: at }))).toBe('legal_requests_lift_ck');
    expect(await refusedBy(ring({ decidedBy: A }))).toBe('ring_cases_two_people_ck');
    expect(await refusedBy(notice({ decidedBy: A }))).toBe('announcements_two_people_ck');
  });

  it('refuses an approval that names nobody, or doesn’t say who asked', async () => {
    for (const step of ['closed', 'alert']) {
      for (const status of ['active', 'ended']) expect(await refusedBy(sanction({ step, status })), `${step} ${status}`).toBe('sanctions_approved_ck');
    }
    expect(await refusedBy(season({}))).toBe('award_seasons_approved_ck');
    for (const decision of ['remove', 'hide_in', 'share', null] as const) expect(await refusedBy(legal({ decision })), String(decision)).toBe('legal_requests_approved_ck');
    expect(await refusedBy(legal({ decidedBy: null, approvedBy: B }))).toBe('legal_requests_second_ck');
    expect(await refusedBy(legal({ approvedBy: B, liftedBy: B, liftedAt: at }))).toBe('legal_requests_lift_ck');
    expect(await refusedBy(legal({ approvedBy: B, liftAskedBy: A, liftedAt: at }))).toBe('legal_requests_lifted_ck');
    expect(await refusedBy(ring({}))).toBe('ring_cases_decided_ck');
    expect(await refusedBy(notice({}))).toBe('announcements_two_people_ck');
  });

  it('takes a second person’s approval, and the steps one person can take alone', async () => {
    const undo = new Error('undo');
    const kept = db().transaction(async (tx) => {
      const row = { vendorId: uuidv7(), listingId: uuidv7(), finding: 'f', openedBy: A, openedAt: at };
      const states = [
        { step: 'warning', status: 'active', until: at },
        { step: 'strike', status: 'ended', until: at },
        { step: 'closed', status: 'waiting' },
        { step: 'alert', status: 'sent_back' },
        { step: 'alert', status: 'active', until: at, approvedBy: B },
      ];
      await tx.insert(sanctions).values(states.map((s) => ({ ...row, ...s, id: uuidv7(), caseId: uuidv7() })));
      const request = { kind: 'court' as const, sender: 's', about: 'a', ask: 'a', receivedAt: at, dueAt: at, createdBy: A, createdAt: at };
      await tx.insert(legalRequests).values([
        { ...request, id: uuidv7(), status: 'answered', decision: 'keep', decidedBy: A },
        { ...request, id: uuidv7(), status: 'answered', decision: 'hide_in', decidedBy: A, approvedBy: B, liftAskedBy: B, liftedBy: A, liftedAt: at },
      ]);
      throw undo;
    });
    await expect(kept).rejects.toBe(undo);
  });
});

describe('platform admin home', () => {
  it('is for admins, with the numbers, every page they run and what no admin can do', async () => {
    expect((await vikram.get('/admin')).status).toBe(403);
    const html = await (await ana.get('/admin')).text();
    expect(html).toContain('<h1 class="h1">Platform admin</h1>');
    expect(html).toContain('href="/admin" aria-current="page"');
    expect(html).toContain('Approvals (1)');
    expect(/Waiting for you<\/span><span class="n">(\d+)</.exec(html)?.[1]).toBe('1');
    expect(html).toMatch(/\d[\d,]* reviewers · \d[\d,]* business users · 3 staff/);
    const tile = (href: string) => html.indexOf(`run-tile" href="${href}"`);
    expect(tile('/awards')).toBeGreaterThan(0);
    expect(html).toContain('Seasons, winners and awards taken away');
    // Admins don't decide reviews, so the review queue isn't theirs to run.
    expect(tile('/reviews')).toBe(-1);
    expect(tile('/sign-in-rules')).toBeLessThan(tile('/help-feedback'));
    expect(html).toContain('A passkey, every time');
    expect(html).toContain('Edit or delete the audit log');
    expect(await (await vikram.get('/')).text()).not.toContain('href="/admin"');
  });
});
