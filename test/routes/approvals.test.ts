/** Approvals (Z05) and the platform admin home (Z01): what waits for a second person, and the admin's numbers. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reviews } from '../../src/modules/reviews/tables';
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
