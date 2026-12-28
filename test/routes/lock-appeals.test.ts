/** Appeals against a locked account (O03, J10): one per lock, within 30 days, never decided by the person who locked it. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { accountExport } from '../../src/modules/identity/service';
import { accountAppeals, users } from '../../src/modules/identity/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const EMAIL = 'kiran.das@lotus.example';
const REASON = 'six reviews came from one device for products of a single business';
let env: TestEnv;
let locker: Browser;
let other: Browser;
let senior: Browser;
let kiran: Browser;
let kiranId = '';

beforeAll(async () => {
  env = await makeEnv();
  locker = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
  other = await deskBrowser(env, 'lata', 'Lata Menon', 'trust_lead');
  senior = await deskBrowser(env, 'dev', 'Dev Menon', 'senior_moderator');
  kiran = new Browser(env);
  await kiran.signIn(EMAIL, 'member', 'Kiran Das');
  kiranId = (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', EMAIL))))[0]!.id;
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const text = async (b: Browser, path: string) => {
  const res = await b.get(path);
  return { status: res.status, body: await res.text(), location: res.headers.get('location') };
};
const lock = async (by: Browser, reason = REASON) => {
  env.clock.advance(60_000);
  expect((await by.post(`/people/${kiranId}/lock`, { reason })).status).toBe(303);
  await kiran.signIn(EMAIL);
};
const appeal = (body = 'We pay for both products. The reviews came from our shared office laptop, and I can send the invoices.') =>
  kiran.post('/account/appeal', { body });
const openAppeal = async () => (await env.deps.db.select().from(accountAppeals).where(eq(accountAppeals.userId, kiranId))).filter((a) => !a.outcome).at(-1);
const lastAudit = async (action: string) => (await env.deps.db.select().from(auditLog).where(eq(auditLog.action, action))).at(-1);

describe('appealing a lock', () => {
  it('emails the reason and the way to appeal when a trust lead locks the account (B13)', async () => {
    await lock(locker);
    await deliver();
    const mail = env.mailer.lastTo(EMAIL, 'B13');
    expect(mail?.subject).toBe('Your NaiView account is locked');
    expect(mail?.text).toContain(REASON);
    expect(mail?.text).toMatch(/https?:\/\/[^\s]+\/account\/appeal/);
  });

  it('offers one appeal on the locked page, and checks its length', async () => {
    const page = await text(kiran, '/account');
    expect(page.status).toBe(403);
    expect(page.body).toContain('href="/account/appeal"');
    expect(page.body).toContain('You can appeal once, until');
    expect(page.body).not.toContain('support@naiview.com');

    const form = await text(kiran, '/account/appeal');
    expect(form.status).toBe(200);
    expect(form.body).toContain('Appeal the lock');
    expect(form.body).toContain(REASON);

    const short = await appeal('Not me');
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Tell us what we got wrong, in at least 20 characters.');
    expect((await kiran.post('/account/appeal', { body: 'x'.repeat(30) }, { csrf: null })).status).toBe(403);

    const sent = await appeal();
    expect(sent.status).toBe(303);
    expect(sent.headers.get('location')).toBe('/account?appeal=sent');
    const after = await text(kiran, '/account?appeal=sent');
    expect(after.body).toContain('Appeal sent.');
    expect(after.body).toMatch(/Your appeal AP-[A-Z0-9]{8} is with a trust lead who didn’t lock your account/);
    expect(after.body).not.toContain('href="/account/appeal"');

    expect((await text(kiran, '/account/appeal')).location).toBe('/account');
    expect((await appeal()).headers.get('location')).toBe('/account');
    expect((await env.deps.db.select().from(accountAppeals).where(eq(accountAppeals.userId, kiranId))).length).toBe(1);

    await deliver();
    const got = env.mailer.lastTo(EMAIL, 'B19');
    expect(got?.subject).toMatch(/^We’ve got your appeal \(AP-[A-Z0-9]{8}\)$/);
    expect(got?.text).toContain('A trust lead who didn’t lock it');
    expect((await lastAudit('account.appealed'))?.actorKind).toBe('user');
  });

  it('lists it for trust leads; seniors see only review appeals; others can’t open the page', async () => {
    const a = (await openAppeal())!;
    const ref = `AP-${a.publicId.toUpperCase()}`;
    const list = await text(locker, '/appeals');
    expect(list.status).toBe(200);
    expect(list.body).toContain('href="/appeals"');
    expect(list.body).toContain(ref);
    expect(list.body).toContain('Kiran Das');
    expect(list.body).toContain('Your lock: you can only unlock');
    expect((await text(other, '/appeals')).body).not.toContain('Your lock');

    const seniorList = await text(senior, '/appeals');
    expect(seniorList.status).toBe(200);
    expect(seniorList.body).not.toContain(ref);
    expect((await senior.get(`/appeals/${a.publicId}`)).status).toBe(403);
    for (const [user, role] of [['asha', 'moderator'], ['sana', 'support'], ['arjun', 'admin']] as const) {
      const b = await deskBrowser(env, user, user, role);
      expect((await b.get('/appeals')).status, role).toBe(403);
    }
  });

  it('lets the trust lead who locked it unlock, but never keep it locked', async () => {
    const a = (await openAppeal())!;
    const page = await text(locker, `/appeals/${a.publicId}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain('Only another trust lead can keep it locked');
    expect(page.body).toContain('value="unlocked"');
    expect(page.body).not.toContain('value="kept"');
    const tried = await locker.post(`/appeals/${a.publicId}/decide`, { outcome: 'kept', answer: 'The six reviews still look linked to me.' });
    expect(tried.status).toBe(422);
    expect(await tried.text()).toContain('You locked this account, so only another trust lead can keep it locked.');
    expect((await openAppeal())?.outcome).toBeNull();
  });

  it('lets another trust lead keep the lock, and that answer is final (B20)', async () => {
    const a = (await openAppeal())!;
    const page = await text(other, `/appeals/${a.publicId}`);
    expect(page.body).toContain('Locked');
    expect(page.body).toContain('by Neha Pillai');
    expect(page.body).toContain('Decide and email Kiran');

    const bad = await other.post(`/appeals/${a.publicId}/decide`, { outcome: '', answer: 'No.' });
    expect(bad.status).toBe(422);
    const badText = await bad.text();
    expect(badText).toContain('Choose Unlock or Keep locked.');
    expect(badText).toContain('Write 20 to 1,200 characters.');

    const answer = 'The invoices are for one product only, and the six reviews praise the other one.';
    const res = await other.post(`/appeals/${a.publicId}/decide`, { outcome: 'kept', answer });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/appeals?done=decided');
    expect((await other.post(`/appeals/${a.publicId}/decide`, { outcome: 'unlocked', answer })).headers.get('location')).toBe('/appeals?done=gone');
    expect((await lastAudit('account.appeal_decided'))?.detail).toEqual({ appeal: `AP-${a.publicId.toUpperCase()}`, outcome: 'kept' });

    await deliver();
    const mail = env.mailer.lastTo(EMAIL, 'B20');
    expect(mail?.subject).toBe('Your NaiView account stays locked');
    expect(mail?.text).toContain(answer);
    const locked = await text(kiran, '/account');
    expect(locked.status).toBe(403);
    expect(locked.body).toContain('The decision stands');
    expect(locked.body).toContain(answer);
    expect(locked.body).not.toContain('href="/account/appeal"');
    expect((await text(other, '/appeals?show=decided')).body).toContain('Kept locked');
  });

  it('allows a new appeal after a new lock, and unlocks the account when it succeeds (B15)', async () => {
    expect((await locker.post(`/people/${kiranId}/unlock`, { reason: 'Unlocking to lock again with a clearer reason' })).status).toBe(303);
    expect((await lastAudit('account.unlocked'))?.detail).toEqual({ reason: 'Unlocking to lock again with a clearer reason', appealClosed: false });
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'B15')?.text).toContain('Our Trust team unlocked your account.');

    await lock(locker, 'reviews of two rival products came from one device within an hour');
    expect((await appeal()).headers.get('location')).toBe('/account?appeal=sent');
    const a = (await openAppeal())!;
    const answer = 'You sent invoices for both products, so the reviews are genuine. Sorry for the trouble.';
    expect((await other.post(`/appeals/${a.publicId}/decide`, { outcome: 'unlocked', answer })).status).toBe(303);
    expect((await kiran.get('/account')).status).toBe(200);
    await deliver();
    const mail = env.mailer.lastTo(EMAIL, 'B15');
    expect(mail?.subject).toBe('Your NaiView account is unlocked');
    expect(mail?.subject).toBe('Your NaiView account is unlocked');
    expect(mail?.text).toContain('We read your appeal and agree with you.');
    expect(mail?.text).toContain(answer);
    const u = (await env.deps.db.select().from(users).where(eq(users.id, kiranId)))[0]!;
    expect([u.state, u.lockReason, u.lockedAt, u.lockedBy]).toEqual(['active', null, null, null]);
  });

  it('closes an open appeal when the account is unlocked from its page', async () => {
    await lock(other, 'reviews of two rival products came from one network in one hour');
    await appeal();
    const a = (await openAppeal())!;
    expect((await other.post(`/people/${kiranId}/unlock`, { reason: 'Read the appeal; the office shares one network' })).status).toBe(303);
    const closed = (await env.deps.db.select().from(accountAppeals).where(eq(accountAppeals.id, a.id)))[0]!;
    expect([closed.outcome, closed.answer, closed.decidedAt !== null]).toEqual(['unlocked', null, true]);
    expect((await text(locker, '/appeals')).body).not.toContain(`AP-${a.publicId.toUpperCase()}`);
    expect((await text(locker, `/appeals/${a.publicId}`)).body).toContain('Unlocked from their account page');
  });

  it('lets the trust lead who locked it accept the appeal and unlock', async () => {
    const mohanEmail = 'mohan.lal@lotus.example';
    const mohan = new Browser(env);
    await mohan.signIn(mohanEmail, 'member', 'Mohan Lal');
    const mohanId = (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', mohanEmail))))[0]!.id;
    expect((await locker.post(`/people/${mohanId}/lock`, { reason: 'reviews of four rival products came from one device in a week' })).status).toBe(303);
    await mohan.signIn(mohanEmail);
    expect((await mohan.post('/account/appeal', { body: 'The device is our office laptop, and I can send the invoices for every product.' })).status).toBe(303);
    const a = (await env.deps.db.select().from(accountAppeals).where(eq(accountAppeals.userId, mohanId)))[0]!;
    const answer = 'You are right: the device is your office laptop, and the invoices match.';
    expect((await locker.post(`/appeals/${a.publicId}/decide`, { outcome: 'unlocked', answer })).headers.get('location')).toBe('/appeals?done=decided');
    expect((await mohan.get('/account')).status).toBe(200);
    await deliver();
    expect(env.mailer.lastTo(mohanEmail, 'B15')?.text).toContain(answer);
  });

  it('ends the chance to appeal 30 days after the lock', async () => {
    await lock(locker, 'reviews of three rival products came from one device in a day');
    env.clock.advance(31 * DAY);
    await kiran.signIn(EMAIL);
    const page = await text(kiran, '/account');
    expect(page.body).toContain('The 30 days to appeal ended on');
    expect(page.body).not.toContain('href="/account/appeal"');
    expect((await text(kiran, '/account/appeal')).location).toBe('/account');
    expect((await appeal()).headers.get('location')).toBe('/account');
    expect(await openAppeal()).toBeUndefined();
  });

  it('puts the appeals in the data download, and deletes decided ones a year after the decision', async () => {
    const data = await accountExport(env.deps, kiranId);
    expect(data?.appeals.map((a) => a.outcome)).toEqual(['Kept locked', 'Unlocked', 'Unlocked']);
    expect(data?.appeals[0]?.answer).toContain('The invoices are for one product only');
    env.clock.advance(366 * DAY);
    const swept = await runHousekeeping(env.deps);
    expect(swept.lockAppeals).toBe(4);
  });

  it('is in the privacy notice', async () => {
    const notice = await (await new Browser(env).get('/privacy')).text();
    expect(notice).toContain('You can appeal a lock once within 30 days');
    expect(notice).toContain('An appeal against a locked account: until one year after our decision');
  });
});
