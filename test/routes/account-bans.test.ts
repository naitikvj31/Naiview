/**
 * Banning a member account (B14): one trust lead asks, a different one approves, and only then is the account banned.
 * One appeal within 30 days, decided by a trust lead who neither asked nor approved.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { bansOf, eraseAccount } from '../../src/modules/identity';
import { completeDetails } from '../../src/modules/identity/service';
import { accountAppeals, accountBans, emailChanges, sessions, users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { staffMembers } from '../../src/modules/staff/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const EMAIL = 'kabir.rao@lotus.example';
const NOTE = 'Six reviews of LedgerLeaf came from one device in an hour, cluster D-41, and all name the same rival.';
const APPEAL = 'Those reviews came from our office laptop, which five of us share. I can send the invoices for every product.';
let env: TestEnv;
let asker: Browser;
let approver: Browser;
let third: Browser;
let support: Browser;
let kabir: Browser;
let kabirId = '';

beforeAll(async () => {
  env = await makeEnv();
  asker = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
  approver = await deskBrowser(env, 'lata', 'Lata Menon', 'trust_lead');
  third = await deskBrowser(env, 'tara', 'Tara Bose', 'trust_lead');
  support = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
  kabir = new Browser(env);
  await kabir.signIn(EMAIL, 'member', 'Kabir Rao');
  kabirId = (await idOf(EMAIL))!;
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const idOf = async (email: string) => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]?.id;
const userOf = async (id: string) => (await env.deps.db.select().from(users).where(eq(users.id, id)))[0]!;
const html = async (b: Browser, path: string) => {
  const res = await b.get(path);
  return { status: res.status, body: await res.text(), location: res.headers.get('location') };
};
const lastAudit = async (action: string) => (await env.deps.db.select().from(auditLog).where(eq(auditLog.action, action))).at(-1);
const bansFor = (userId: string) => env.deps.db.select().from(accountBans).where(eq(accountBans.userId, userId));
const ask = (by: Browser, userId: string, reason = 'ring', note = NOTE) => by.post(`/people/${userId}/ban`, { banReason: reason, banNote: note });
const banLink = (email: string) => /\/account\/ban\/[0-9a-f-]{36}\.[0-9a-f]{32}/.exec(env.mailer.lastTo(email, 'B14')?.text ?? '')?.[0] ?? '';

/** Signs in with an emailed code and returns where the code step sent the browser. */
async function codeSignIn(b: Browser, email: string): Promise<string> {
  await b.get('/signin?as=member');
  expect((await b.post('/signin', { email, as: 'member' })).status).toBe(303);
  const code = /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A01')?.text ?? '')?.[1] ?? '';
  const res = await b.post('/signin/code', { code });
  expect(res.status).toBe(303);
  return res.headers.get('location') ?? '';
}

describe('asking for a ban', () => {
  it('is for trust leads, needs a reason from the list and a note, and changes nothing yet', async () => {
    const page = await html(asker, `/people/${kabirId}`);
    expect(page.body).toContain('Ask to ban');
    expect(page.body).toContain('Part of a review ring');
    expect((await html(support, `/people/${kabirId}`)).body).toContain('Only a trust lead can lock, unlock or ban an account.');
    expect((await html(support, `/people/${kabirId}`)).body).not.toContain('Ask to ban');
    expect((await ask(support, kabirId)).status).toBe(403);
    expect((await asker.post(`/people/${kabirId}/ban`, { banReason: 'ring', banNote: NOTE }, { csrf: null })).status).toBe(403);

    const bad = await ask(asker, kabirId, 'spam', 'too short');
    expect(bad.status).toBe(422);
    const badText = await bad.text();
    expect(badText).toContain('Choose why.');
    expect(badText).toContain('Write 20 to 1,000 characters on what you found. You have 9.');
    expect(await bansFor(kabirId)).toHaveLength(0);

    const res = await ask(asker, kabirId);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/people/${kabirId}?done=ban_asked`);
    const [ban] = await bansFor(kabirId);
    expect([ban!.state, ban!.reason, ban!.note, ban!.decidedBy]).toEqual(['waiting', 'ring', NOTE, null]);
    expect((await lastAudit('account.ban_asked'))?.detail).toEqual({ ban: `BN-${ban!.publicId.toUpperCase()}`, reason: 'ring' });

    expect((await userOf(kabirId)).state).toBe('active');
    expect((await kabir.get('/account')).status).toBe(200);
    const after = await html(asker, `/people/${kabirId}?done=ban_asked`);
    expect(after.body).toContain('Nothing changes until a second trust lead approves it.');
    expect(after.body).toContain(`Ban BN-${ban!.publicId.toUpperCase()} waits for a second trust lead.`);
    expect((await ask(approver, kabirId)).status).toBe(422);
    expect(await bansFor(kabirId)).toHaveLength(1);
  });

  it('waits on Approvals for trust leads other than the asker; admins don’t see it', async () => {
    const [ban] = await bansFor(kabirId);
    const ref = `BN-${ban!.publicId.toUpperCase()}`;
    const theirs = await html(approver, '/approvals');
    expect(theirs.body).toContain(ref);
    expect(theirs.body).toContain('Account ban');
    expect(theirs.body).toContain('Part of a review ring: Kabir Rao');
    expect(theirs.body).toContain('Banning a member account: trust leads only');
    expect((await html(asker, '/approvals')).body).toContain('You asked');
    const admin = await deskBrowser(env, 'arjun', 'Arjun Rao', 'admin');
    expect((await html(admin, '/approvals')).body).not.toContain(ref);
    expect((await admin.get(`/bans/${ban!.publicId}`)).status).toBe(403);
    expect((await support.get(`/bans/${ban!.publicId}`)).status).toBe(403);
    expect((await html(approver, '/my-work')).body).toContain(`Ban ${ref} to approve`);
    expect((await html(asker, '/my-work')).body).not.toContain(`Ban ${ref} to approve`);
  });

  it('never lets the asker approve their own, in the page or in the database', async () => {
    const [ban] = await bansFor(kabirId);
    const page = await html(asker, `/bans/${ban!.publicId}`);
    expect(page.body).toContain('You asked, so a trust lead other than you approves it.');
    expect(page.body).not.toContain('Approve: ban the account');
    const tried = await asker.post(`/bans/${ban!.publicId}/approve`, {});
    expect(tried.status).toBe(422);
    expect(await tried.text()).toContain('You asked for this ban, so a trust lead other than you approves it.');
    await expect(env.deps.db.update(accountBans).set({ state: 'banned', decidedBy: ban!.askedBy, decidedAt: env.clock.now }).where(eq(accountBans.id, ban!.id))).rejects.toThrow();
    expect((await userOf(kabirId)).state).toBe('active');
  });
});

describe('approving a ban', () => {
  it('needs a third active trust lead, who could decide the appeal', async () => {
    const [ban] = await bansFor(kabirId);
    const [tara] = await env.deps.db.select().from(staffMembers).where(eq(staffMembers.name, 'Tara Bose'));
    const setState = (state: 'active' | 'suspended') => env.deps.db.update(staffMembers).set({ state }).where(eq(staffMembers.id, tara!.id));
    await setState('suspended');
    const res = await approver.post(`/bans/${ban!.publicId}/approve`, {});
    await setState('active');
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('A ban needs a third active trust lead, to decide an appeal.');
    expect((await userOf(kabirId)).state).toBe('active');
    expect((await bansFor(kabirId))[0]!.state).toBe('waiting');
  });

  it('bans the account at once: sessions end, a waiting email move stops, and B14 goes with the appeal link', async () => {
    const move = await kabir.post('/account/email', { email: 'kabir@another.example' });
    expect(move.status).toBe(303);
    expect((await kabir.post(move.headers.get('location')!, { code: /\b(\d{6})\b/.exec(env.mailer.lastTo('kabir@another.example', 'A10')?.text ?? '')?.[1] ?? '' })).status).toBe(303);
    expect((await env.deps.db.select().from(emailChanges).where(eq(emailChanges.userId, kabirId))).filter((r) => !r.endedAt)).toHaveLength(1);

    const [ban] = await bansFor(kabirId);
    const ref = `BN-${ban!.publicId.toUpperCase()}`;
    const page = await html(approver, `/bans/${ban!.publicId}`);
    expect(page.body).toContain('Approve: ban the account');
    expect(page.body).toContain('their email says it was banned because it was part of a group posting fake reviews.');
    expect((await approver.post(`/bans/${ban!.publicId}/approve`, {}, { csrf: null })).status).toBe(403);
    const res = await approver.post(`/bans/${ban!.publicId}/approve`, {});
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/bans/${ban!.publicId}?done=banned`);

    expect((await userOf(kabirId)).state).toBe('banned');
    const live = (await env.deps.db.select().from(sessions).where(eq(sessions.userId, kabirId))).filter((s) => !s.revokedAt);
    expect(live).toHaveLength(0);
    expect((await kabir.get('/account')).headers.get('location')).toMatch(/^\/signin\?/);
    expect((await env.deps.db.select().from(emailChanges).where(eq(emailChanges.userId, kabirId))).map((r) => r.outcome)).toEqual(['cancelled']);
    const audit = await lastAudit('account.banned');
    expect(audit?.target).toBe(`user:${kabirId}`);
    expect(audit?.detail).toMatchObject({ ban: ref, reason: 'ring', askedBy: ban!.askedBy });

    await deliver();
    const mail = env.mailer.lastTo(EMAIL, 'B14');
    expect(mail?.subject).toBe('Your NaiView account is banned');
    expect(mail?.text).toContain('banned it because it was part of a group posting fake reviews.');
    expect(mail?.text).toContain(`Decision ${ref}`);
    expect(mail?.text).toContain('privacy@naiview.com');
    expect(mail?.text).not.toContain(NOTE);
    expect(banLink(EMAIL)).not.toBe('');
    expect((await approver.post(`/bans/${ban!.publicId}/approve`, {})).headers.get('location')).toBe(`/bans/${ban!.publicId}?done=gone`);

    const person = await html(approver, `/people/${kabirId}`);
    expect(person.body).toContain('They can’t sign in.');
    expect(person.body).not.toContain('Lock account');
    expect(person.body).toContain(`Open ${ref}`);
  });

  it('refuses the sign-in with a page that says why and offers the one appeal', async () => {
    const b = new Browser(env);
    const to = await codeSignIn(b, EMAIL);
    expect(to).toBe(banLink(EMAIL));
    expect(b.cookies.has('nv_sid')).toBe(false);
    expect((await b.get('/account')).status).toBe(303);
    const page = await html(b, to);
    expect(page.status).toBe(200);
    expect(page.body).toContain('Your account is banned');
    expect(page.body).toContain('because it was part of a group posting fake reviews.');
    expect(page.body).toContain('You can appeal once, until');
    expect(page.body).toContain('What did we get wrong?');
    expect(page.body).not.toContain(NOTE);
    expect((await html(b, '/account/ban/not-a-token')).status).toBe(404);
    expect((await html(b, `${to.slice(0, -4)}0000`)).status).toBe(404);
  });
});

describe('the appeal', () => {
  it('is sent once from the ban page, and reaches trust leads who had no part in the ban (B19, K11)', async () => {
    const link = banLink(EMAIL);
    const b = new Browser(env);
    const short = await b.post(link, { body: 'Not me' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Tell us what we got wrong, in at least 20 characters.');
    expect((await b.post(link, { body: APPEAL }, { csrf: null })).status).toBe(403);
    const sent = await b.post(link, { body: APPEAL });
    expect(sent.status).toBe(303);
    expect(sent.headers.get('location')).toBe(`${link}?appeal=sent`);
    const after = await html(b, `${link}?appeal=sent`);
    expect(after.body).toContain('Appeal sent.');
    expect(after.body).toContain('Your appeal is with a trust lead who had no part in the ban.');
    expect(after.body).not.toContain('What did we get wrong?');
    expect((await b.post(link, { body: APPEAL })).headers.get('location')).toBe(link);
    expect((await lastAudit('account.ban_appealed'))?.actorKind).toBe('user');

    await deliver();
    const got = env.mailer.lastTo(EMAIL, 'B19');
    expect(got?.subject).toMatch(/^We’ve got your appeal \(BN-[A-Z0-9]{8}\)$/);
    expect(got?.text).toContain('A trust lead with no part in the ban');
    expect(got?.text).toContain('Your account stays banned until then.');
    expect(env.mailer.lastTo('tara@naiview.com', 'K11')?.text).toContain('Account ban · Part of a review ring');
    expect(env.mailer.lastTo('neha@naiview.com', 'K11')).toBeUndefined();
    expect(env.mailer.lastTo('lata@naiview.com', 'K11')).toBeUndefined();
  });

  it('is listed on Appeals, and neither the asker nor the approver can decide it, even in the database', async () => {
    const [ban] = await bansFor(kabirId);
    const ref = `BN-${ban!.publicId.toUpperCase()}`;
    const list = await html(asker, '/appeals');
    expect(list.body).toContain(ref);
    expect(list.body).toContain('Your ban: someone else decides');
    expect((await html(third, '/appeals')).body).not.toContain('Your ban');
    expect((await html(third, '/my-work')).body).toContain(`Appeal ${ref} against a ban`);
    for (const b of [asker, approver]) {
      const page = await html(b, `/bans/${ban!.publicId}`);
      expect(page.body).toContain('You asked for or approved this ban, so you can’t decide its appeal.');
      const tried = await b.post(`/bans/${ban!.publicId}/decide`, { outcome: 'kept', answer: 'The reviews still look like a ring to me.' });
      expect(tried.status).toBe(422);
    }
    await expect(
      env.deps.db.update(accountBans).set({ appealOutcome: 'kept', appealAnswer: 'x', appealDecidedBy: ban!.decidedBy, appealDecidedAt: env.clock.now }).where(eq(accountBans.id, ban!.id)),
    ).rejects.toThrow();
    const senior = await deskBrowser(env, 'dev', 'Dev Menon', 'senior_moderator');
    expect((await html(senior, '/appeals')).body).not.toContain(ref);
    expect((await senior.get(`/bans/${ban!.publicId}`)).status).toBe(403);
  });

  it('kept: the answer goes word for word, and there is no second appeal (B20)', async () => {
    const [ban] = await bansFor(kabirId);
    const bad = await third.post(`/bans/${ban!.publicId}/decide`, { outcome: '', answer: 'No.' });
    expect(bad.status).toBe(422);
    const badText = await bad.text();
    expect(badText).toContain('Choose Lift the ban or Keep the ban.');
    expect(badText).toContain('Write 20 to 1,200 characters.');

    const answer = 'The invoices cover one product only, and the six reviews all praise the other one.';
    const res = await third.post(`/bans/${ban!.publicId}/decide`, { outcome: 'kept', answer });
    expect(res.headers.get('location')).toBe('/appeals?done=decided');
    expect((await third.post(`/bans/${ban!.publicId}/decide`, { outcome: 'lifted', answer })).headers.get('location')).toBe('/appeals?done=gone');
    expect((await lastAudit('account.ban_appeal_decided'))?.detail).toEqual({ ban: `BN-${ban!.publicId.toUpperCase()}`, outcome: 'kept' });
    expect((await userOf(kabirId)).state).toBe('banned');

    await deliver();
    const mail = env.mailer.lastTo(EMAIL, 'B20');
    expect(mail?.subject).toBe('Your NaiView account stays banned');
    expect(mail?.text).toContain(answer);
    const page = await html(new Browser(env), banLink(EMAIL));
    expect(page.body).toContain('The decision stands');
    expect(page.body).toContain(answer);
    expect(page.body).toContain('This was your one appeal, so the decision is final.');
    expect(page.body).not.toContain('What did we get wrong?');
    expect((await new Browser(env).post(banLink(EMAIL), { body: APPEAL })).headers.get('location')).toBe(banLink(EMAIL));
    expect((await html(third, '/appeals?show=decided')).body).toContain('Ban kept');
  });

  it('lifted: the account is active again and the person is told with B15', async () => {
    const email = 'ira.sen@lotus.example';
    const ira = new Browser(env);
    await ira.signIn(email, 'member', 'Ira Sen');
    const iraId = (await idOf(email))!;
    expect((await ask(approver, iraId, 'impersonation', 'Her profile and reviews use the name and photo of a LedgerLeaf director.')).status).toBe(303);
    const [ban] = await bansFor(iraId);
    expect((await third.post(`/bans/${ban!.publicId}/approve`, {})).status).toBe(303);
    await deliver();
    const link = banLink(email);
    expect((await new Browser(env).post(link, { body: 'I am the director; my company email is on the LedgerLeaf site.' })).status).toBe(303);
    expect((await third.post(`/bans/${ban!.publicId}/decide`, { outcome: 'kept', answer: 'You approved the ban, so you can’t decide this.' })).status).toBe(422);
    const answer = 'You are the director: your address is on their site. Sorry for the trouble.';
    expect((await asker.post(`/bans/${ban!.publicId}/decide`, { outcome: 'lifted', answer })).headers.get('location')).toBe('/appeals?done=decided');
    expect((await userOf(iraId)).state).toBe('active');
    expect((await bansFor(iraId))[0]?.state).toBe('lifted');
    expect((await lastAudit('account.ban_lifted'))?.target).toBe(`user:${iraId}`);
    await deliver();
    const mail = env.mailer.lastTo(email, 'B15');
    expect(mail?.subject).toBe('The ban on your NaiView account is lifted');
    expect(mail?.text).toContain('We read your appeal and agree with you. The ban on your account is lifted.');
    expect(mail?.text).not.toContain('unlocked');
    expect(mail?.text).toContain(answer);
    expect((await html(new Browser(env), link)).location).toBe('/signin');
    const b = new Browser(env);
    expect(await codeSignIn(b, email)).toBe('/account');
    expect((await b.get('/account')).status).toBe(200);
  });
});

describe('what else a ban touches', () => {
  /** Asks, approves and appeals, and returns the ban. */
  async function banned(userId: string, email: string) {
    expect((await ask(asker, userId)).status).toBe(303);
    const [ban] = await bansFor(userId);
    expect((await approver.post(`/bans/${ban!.publicId}/approve`, {})).status).toBe(303);
    await deliver();
    expect((await new Browser(env).post(banLink(email), { body: APPEAL })).headers.get('location')).toMatch(/\?appeal=sent$/);
    return ban!;
  }

  it('clears the cached pages of the products they reviewed, when banned and when lifted', async () => {
    const email = 'esha.pai@lotus.example';
    const esha = new Browser(env);
    await esha.signIn(email, 'member', 'Esha Pai');
    const eshaId = (await idOf(email))!;
    const page = await (await esha.get('/products/neev-crm/write')).text();
    env.clock.advance(6 * 60_000);
    const sent = await esha.post('/products/neev-crm/write', {
      t: /name="t" value="([^"]+)"/.exec(page)![1]!,
      relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
      part_ease_of_use: '4', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na',
      title: 'Every enquiry has an owner now',
      likes: 'The pipeline board shows every deal and its next step. Our team updates it from the phone after each call.',
      dislikes: 'Reports need the higher plan and exports lose some formatting.',
      problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
      proof: 'none', outsideReward: 'no', honest: 'yes', intent: 'send', rating: '4', recommend: '8', display: 'first_initial',
    });
    expect(sent.status).toBe(303);
    const [r] = await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.clock.now }).where(eq(reviews.authorId, eshaId)).returning();
    await deliver();

    env.edge.purged.length = 0;
    const ban = await banned(eshaId, email);
    expect(env.edge.purged.flat()).toContain(`l-${r!.listingId}`);
    env.edge.purged.length = 0;
    expect((await third.post(`/bans/${ban.publicId}/decide`, { outcome: 'lifted', answer: 'The invoices match the review, so the ban is lifted.' })).status).toBe(303);
    await deliver();
    expect(env.edge.purged.flat()).toContain(`l-${r!.listingId}`);
  });

  it('holds a delete that is due while their appeal is open, and finishes it after the decision', async () => {
    const email = 'farid.ali@lotus.example';
    await new Browser(env).signIn(email, 'member', 'Farid Ali');
    const faridId = (await idOf(email))!;
    const ban = await banned(faridId, email);
    await env.deps.db.update(users).set({ deleteAt: new Date(env.clock.now.getTime() - 60_000), deleteKeepReviews: true }).where(eq(users.id, faridId));
    expect((await runHousekeeping(env.deps)).erased).toBe(0);
    expect((await userOf(faridId)).state).toBe('banned');

    expect((await third.post(`/bans/${ban.publicId}/decide`, { outcome: 'kept', answer: 'The invoices don’t match the reviewed products.' })).status).toBe(303);
    expect((await runHousekeeping(env.deps)).erased).toBe(1);
    expect(await idOf(email)).toBeUndefined();
  });

  it('stands when the person was still sending their new-account details', async () => {
    const email = 'gita.das@lotus.example';
    await new Browser(env).signIn(email, 'member', 'Gita Das');
    const gitaId = (await idOf(email))!;
    await env.deps.db.update(users).set({ state: 'banned' }).where(eq(users.id, gitaId));
    const details = { name: 'Someone Else', displayStyle: 'full', companyName: null, companyWebsite: null, newsletter: false } as Parameters<typeof completeDetails>[2];
    expect(await completeDetails(env.deps, gitaId, details)).toBe(false);
    const u = await userOf(gitaId);
    expect([u.state, u.displayName]).toEqual(['banned', 'Gita Das']);
  });
});

describe('sending back, what a ban waits for, and the 30 days', () => {
  it('lets the asker take it back, or another trust lead send it back, and nothing happens to the account', async () => {
    const email = 'zoya.khan@lotus.example';
    await new Browser(env).signIn(email, 'member', 'Zoya Khan');
    const zoyaId = (await idOf(email))!;
    expect((await ask(asker, zoyaId, 'fake', 'Two reviews of LedgerLeaf copy a rival’s marketing page word for word.')).status).toBe(303);
    let [ban] = await bansFor(zoyaId);
    expect((await html(asker, `/bans/${ban!.publicId}`)).body).toContain('Take it back');
    expect((await asker.post(`/bans/${ban!.publicId}/send-back`, {})).headers.get('location')).toBe(`/bans/${ban!.publicId}?done=sent_back`);
    expect((await lastAudit('account.ban_sent_back'))?.actorId).toBe(ban!.askedBy);

    expect((await ask(asker, zoyaId, 'fake', 'Two reviews of LedgerLeaf copy a rival’s marketing page word for word.')).status).toBe(303);
    ban = (await bansFor(zoyaId)).find((x) => x.state === 'waiting');
    expect((await html(approver, `/bans/${ban!.publicId}`)).body).toContain('Send back');
    expect((await approver.post(`/bans/${ban!.publicId}/send-back`, {})).status).toBe(303);
    expect((await bansFor(zoyaId)).map((x) => x.state)).toEqual(['sent_back', 'sent_back']);
    expect((await userOf(zoyaId)).state).toBe('active');
    expect(env.mailer.lastTo(email, 'B14')).toBeUndefined();
  });

  it('waits for an open appeal against a lock to be decided first', async () => {
    const email = 'dev.nair@lotus.example';
    const dev = new Browser(env);
    await dev.signIn(email, 'member', 'Dev Nair');
    const devId = (await idOf(email))!;
    expect((await asker.post(`/people/${devId}/lock`, { reason: 'reviews of two rival products came from one device' })).status).toBe(303);
    await dev.signIn(email);
    expect((await dev.post('/account/appeal', { body: 'The device is our shared office laptop; I can send invoices.' })).status).toBe(303);
    const res = await ask(approver, devId);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Their appeal against the lock is still open. Decide it first.');

    const [appeal] = await env.deps.db.select().from(accountAppeals).where(eq(accountAppeals.userId, devId));
    expect((await approver.post(`/appeals/${appeal!.publicId}/decide`, { outcome: 'kept', answer: 'The invoices don’t match the reviewed products.' })).status).toBe(303);
    expect((await ask(approver, devId)).status).toBe(303);
    const [ban] = await bansFor(devId);
    expect((await third.post(`/bans/${ban!.publicId}/approve`, {})).status).toBe(303);
    const u = await userOf(devId);
    expect([u.state, u.lockReason, u.lockedAt]).toEqual(['banned', null, null]);
  });

  it('finds a ban by its reference from “Go to anything”', async () => {
    const [ban] = await bansFor(kabirId);
    const res = await third.post('/go', { q: `bn-${ban!.publicId}` });
    expect(res.headers.get('location')).toBe(`/bans/${ban!.publicId}`);
    expect((await third.post('/go', { q: 'BN-ZZZZZZZZ' })).status).toBe(422);
  });

  // Last of the desk's tests: a month later, staff sessions have long ended.
  it('ends the chance to appeal 30 days after the ban', async () => {
    const email = 'om.joshi@lotus.example';
    await new Browser(env).signIn(email, 'member', 'Om Joshi');
    const omId = (await idOf(email))!;
    expect((await ask(asker, omId, 'abuse', 'He sent threats to a LedgerLeaf owner in four review replies this week.')).status).toBe(303);
    const [ban] = await bansFor(omId);
    expect((await approver.post(`/bans/${ban!.publicId}/approve`, {})).status).toBe(303);
    await deliver();
    expect(env.mailer.lastTo(email, 'B14')?.text).toContain('it was used to threaten or abuse people.');
    env.clock.advance(31 * DAY);
    const page = await html(new Browser(env), banLink(email));
    expect(page.body).toContain('The 30 days to appeal ended on');
    expect(page.body).not.toContain('What did we get wrong?');
    expect((await new Browser(env).post(banLink(email), { body: APPEAL })).headers.get('location')).toBe(banLink(email));
  });
});

describe('privacy', () => {
  it('puts bans that took effect in the data download, without the desk’s note or who decided', async () => {
    const mine = await bansOf(env.deps.db, kabirId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ reason: 'Part of a review ring', appeal: { yourWords: APPEAL, outcome: 'Ban kept' } });
    const text = JSON.stringify(mine);
    expect(text).not.toContain(NOTE);
    expect(text).not.toMatch(/askedBy|decidedBy|[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it('keeps a standing ban, and deletes one sent back or lifted a year later', async () => {
    env.clock.advance(366 * DAY);
    const swept = await runHousekeeping(env.deps);
    expect(swept.accountBans).toBe(4);
    const left = await env.deps.db.select({ state: accountBans.state }).from(accountBans);
    expect(left.map((b) => b.state).sort()).toEqual(['banned', 'banned', 'banned']);
  });

  it('erases the bans with the account', async () => {
    expect(await bansFor(kabirId)).toHaveLength(1);
    const u = await userOf(kabirId);
    await env.deps.db.transaction((tx) => eraseAccount(tx, u, {}, env.clock.now));
    expect(await bansFor(kabirId)).toHaveLength(0);
  });

  it('is in the privacy notice', async () => {
    const notice = await (await new Browser(env).get('/privacy')).text();
    expect(notice).toContain('You can appeal a ban once within 30 days');
    expect(notice).toContain('A ban, with your appeal against it: while the ban stands');
  });
});
