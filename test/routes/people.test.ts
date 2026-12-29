/** People and accounts (Z02, Z03): finding a member without showing their address, signing them out, and locking. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lockAccount, unlockAccount } from '../../src/modules/identity';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let support: Browser;
let lead: Browser;
let riya: Browser;
let riyaId = '';

beforeAll(async () => {
  env = await makeEnv();
  support = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
  lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
  riya = new Browser(env);
  await riya.signIn('riya.sharma@lotus.example', 'member', 'Riya Sharma');
  const other = new Browser(env);
  await other.signIn('arun@lotus.example', 'member', 'Arun Mehta');
});
afterAll(() => env.close());

const html = async (b: Browser, path: string) => {
  const res = await b.get(path);
  return { status: res.status, text: await res.text() };
};
const search = async (q: string) => {
  const res = await support.post('/people', { q });
  return { status: res.status, text: await res.text() };
};
const lastAudit = async (action: string) => (await env.deps.db.select().from(auditLog).where(eq(auditLog.action, action))).at(-1);

describe('finding a member', () => {
  it('is for support and trust leads', async () => {
    const page = await html(support, '/people');
    expect(page.status).toBe(200);
    expect(page.text).toContain('href="/people"');
    for (const [user, role] of [['meera', 'moderator'], ['arjun', 'admin']] as const) {
      const b = await deskBrowser(env, user, user, role);
      expect((await b.get('/people')).status, role).toBe(403);
    }
  });

  it('searches part of a name or a whole address, and never shows the address', async () => {
    const byName = await search('SHARMA');
    expect(byName.text).toContain('Riya Sharma');
    expect(byName.text).not.toContain('Arun Mehta');
    expect(byName.text).not.toContain('riya.sharma@lotus.example');
    expect(byName.text).toContain('r******@lotus.example');
    // Members can keep a password now, so the page must not say none is stored.
    expect(byName.text).toContain('Support can only send a reset link');
    expect(byName.text).not.toContain('no password is stored');
    riyaId = byName.text.match(/href="\/people\/([0-9a-f-]{36})"/)![1]!;

    expect((await search('Riya.Sharma@Lotus.example')).text).toContain(`/people/${riyaId}`);
    expect((await search('riya.sharma@')).text).toContain('Nobody matches');
    expect((await search('ri%')).text).toContain('Nobody matches');
    expect((await search('r')).text).toContain('Nobody matches');
    expect((await html(support, '/people?q=sharma')).text).not.toContain('Riya Sharma');
    expect((await support.post('/people', { q: 'sharma' }, { csrf: null })).status).toBe(403);
    const logged = await lastAudit('people.searched');
    expect(logged?.detail).toEqual({ by: 'name', found: 0 });
    expect(JSON.stringify(logged)).not.toContain('riya');
  });

  it('shows the account without the address, and logs that it was opened', async () => {
    const page = await html(support, `/people/${riyaId}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('Riya Sharma');
    expect(page.text).toContain('lotus.example');
    expect(page.text).not.toContain('riya.sharma@lotus.example');
    expect(page.text).toContain('1 device');
    expect(page.text).toContain('Only a trust lead can lock, unlock or ban an account.');
    expect((await lastAudit('people.viewed'))?.target).toBe(`user:${riyaId}`);
    expect((await support.get('/people/not-an-id')).status).toBe(404);
  });
});

describe('acting on an account', () => {
  it('signs a member out everywhere, with a reason', async () => {
    expect((await support.post(`/people/${riyaId}/signout`, { reason: 'lost' })).status).toBe(422);
    const res = await support.post(`/people/${riyaId}/signout`, { reason: 'Lost phone, support case 1042' });
    expect(res.status).toBe(303);
    expect((await riya.get('/account')).status).toBe(303);
    expect((await lastAudit('account.signed_out_by_staff'))?.detail).toEqual({ reason: 'Lost phone, support case 1042', sessions: 1 });
    await riya.signIn('riya.sharma@lotus.example');
  });

  it('lets only a trust lead lock, and the member then sees only the reason and their data', async () => {
    expect((await support.post(`/people/${riyaId}/lock`, { reason: 'Several reviews from one network' })).status).toBe(403);
    expect((await lead.post(`/people/${riyaId}/lock`, { reason: 'short' })).status).toBe(422);
    const res = await lead.post(`/people/${riyaId}/lock`, { reason: 'several reviews came from one network and named products you sell' });
    expect(res.status).toBe(303);
    expect((await html(lead, `/people/${riyaId}?done=locked`)).text).toContain('Account locked.');
    expect((await riya.get('/account')).status).toBe(303);

    await riya.signIn('riya.sharma@lotus.example');
    const account = await html(riya, '/account');
    expect(account.status).toBe(403);
    expect(account.text).toContain('Your account is locked');
    expect(account.text).toContain('several reviews came from one network and named products you sell');
    expect((await riya.get('/products/patang-crm/write')).status).toBe(403);
    expect((await riya.get('/account/privacy')).status).toBe(200);
    expect((await lastAudit('account.locked'))?.actorKind).toBe('staff');
    expect((await lead.post(`/people/${riyaId}/lock`, { reason: 'several reviews from one network' })).status).toBe(422);
  });

  it('unlocks with a reason, and the member is back', async () => {
    const res = await lead.post(`/people/${riyaId}/unlock`, { reason: 'Checked the invoices; the reviews are genuine' });
    expect(res.status).toBe(303);
    expect((await riya.get('/account')).status).toBe(200);
    expect((await lastAudit('account.unlocked'))?.detail).toEqual({ reason: 'Checked the invoices; the reviews are genuine', appealClosed: false });
    expect((await lead.post(`/people/${riyaId}/unlock`, { reason: 'Checked the invoices again' })).status).toBe(422);
  });

  it('locks or unlocks once when two trust leads press it at the same moment', async () => {
    const logged = async (action: string) => (await env.deps.db.select().from(auditLog).where(eq(auditLog.action, action))).length;
    const act = { userId: riyaId, by: riyaId, reason: 'several reviews from one network' };
    const before = [await logged('account.locked'), await logged('account.unlocked')];
    expect((await Promise.all([lockAccount(env.deps, act), lockAccount(env.deps, act)])).sort()).toEqual([false, true]);
    expect((await Promise.all([unlockAccount(env.deps, act), unlockAccount(env.deps, act)])).sort()).toEqual([false, true]);
    expect([await logged('account.locked'), await logged('account.unlocked')]).toEqual(before.map((n) => n + 1));
  });

  it('is described in the privacy notice', async () => {
    const notice = await (await new Browser(env).get('/privacy')).text();
    expect(notice).toContain('What NaiView staff see');
    expect(notice).toContain('a trust lead can lock it');
  });
});
