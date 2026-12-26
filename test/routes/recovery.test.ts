/** Account recovery (J09): from the second step, a question about your own activity, a 72-hour wait, and the stop link. */
import { and, desc, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listingsByIds } from '../../src/modules/catalog';
import { passkeys, sessions, twoStep, users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { recoveries } from '../../src/modules/privacy/tables';
import { latestReviewedListing } from '../../src/modules/reviews';
import { cases, messages } from '../../src/modules/support/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
const HOUR = 3_600_000;
const deliver = () => createEventBus().drainAll(env.deps);
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const recoveryOf = async (email: string) => (await env.deps.db.select().from(recoveries).where(eq(recoveries.userId, await idOf(email))).orderBy(desc(recoveries.createdAt)).limit(1))[0];
const isOn = async (email: string) => !!(await env.deps.db.select().from(twoStep).where(eq(twoStep.userId, await idOf(email))))[0]?.onAt;

beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

/** Signs in and turns on two-step sign-in with an authenticator app. Returns that browser, which is now trusted. */
async function withTwoStep(email: string, as: 'member' | 'business' = 'member'): Promise<Browser> {
  const b = new Browser(env);
  await b.signIn(email, as, 'Test Person');
  await b.post('/account/two-step/start', { method: 'app' });
  const key = /<code>([A-Z2-7 ]{39})<\/code>/.exec(await (await b.get('/account/two-step/app')).text())![1]!.replace(/ /g, '');
  env.clock.advance(31_000);
  expect((await b.post('/account/two-step/app', { code: await hotp(fromBase32(key), stepAt(env.clock.now.getTime())) })).headers.get('location')).toBe('/account/two-step/codes');
  await b.get('/account/two-step/codes');
  expect((await b.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=on');
  await deliver();
  return b;
}

/** A new browser that passed the email code and waits at the second step. */
async function atSecondStep(email: string): Promise<Browser> {
  const b = new Browser(env);
  env.clock.advance(31_000);
  await b.get('/signin');
  await b.post('/signin', { email });
  const code = /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A01', 'F01')!.text)![1]!;
  expect((await b.post('/signin/code', { code })).headers.get('location')).toBe('/signin/second-step');
  return b;
}

async function rightAnswer(email: string): Promise<string> {
  const latest = await latestReviewedListing(env.deps.db, await idOf(email));
  return latest ?? 'none';
}

describe('starting from the second step', () => {
  let email = '';
  let home: Browser;
  let b: Browser;

  beforeAll(async () => {
    email = env.sample.reviewerEmails[0]!;
    home = await withTwoStep(email);
  });

  it('links to recovery where the codes run out', async () => {
    b = await atSecondStep(email);
    expect(await (await b.get('/signin/second-step')).text()).toContain('<a href="/signin/recover">Recover your account</a>');
    const page = await b.get('/signin/recover');
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    const html = await page.text();
    expect(html).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(html).toContain('What can’t you reach?');
    expect(html).toContain('NaiView support can’t shorten the 72-hour wait or read codes to you.');
  });

  it('asks what was lost, and says plainly what to do without email', async () => {
    const none = await b.post('/signin/recover', {});
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('Choose what you can’t reach.');
    const mail = await (await b.post('/signin/recover', { lost: 'email' })).text();
    expect(mail).toContain('If you can’t reach your email');
    expect(mail).toContain('We can’t move an account to a new address without it.');
  });

  it('needs the email step first', async () => {
    const stranger = new Browser(env);
    const html = await (await stranger.post('/signin/recover', { lost: 'second_step' })).text();
    expect(html).toContain('First, sign in with an email code');
    expect(await env.deps.db.select().from(recoveries)).toEqual([]);
  });

  it('ends the waiting sign-in and asks about the newest review', async () => {
    const res = await b.post('/signin/recover', { lost: 'second_step' });
    expect(res.headers.get('location')).toBe('/signin/recover/status');
    expect((await b.get('/signin/second-step')).status).toBe(410);
    const html = await (await b.get('/signin/recover/status')).text();
    expect(html).toContain('Which product did you review most recently?');
    const [right] = await listingsByIds(env.deps.db, [await rightAnswer(email)]);
    expect(html).toContain(`>${right!.name}</option>`);
    expect(html).toContain('>None of these</option>');
    const row = (await recoveryOf(email))!;
    expect(row.state).toBe('asking');
    expect(row.choices).toHaveLength(5);
  });

  it('gives one more try after a wrong answer', async () => {
    const row = (await recoveryOf(email))!;
    const wrong = row.choices.find((c) => c.id !== row.answer)!.id;
    const res = await b.post('/signin/recover/answer', { answer: wrong });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('That answer doesn’t match. You have 1 try left');
  });

  it('starts the 72-hour wait on a right answer, and tells the email and the signed-in devices', async () => {
    expect((await b.post('/signin/recover/answer', { answer: await rightAnswer(email) })).headers.get('location')).toBe('/signin/recover/status');
    const html = await (await b.get('/signin/recover/status')).text();
    expect(html).toContain('For your safety, recovery takes 72 hours');
    expect(html).toContain('Waiting until');
    await deliver();
    const a13 = env.mailer.lastTo(email, 'A13')!;
    expect(a13.subject).toBe('Someone asked to recover your NaiView account');
    expect(a13.text).toMatch(/\/signin\/recover\/stop\/[0-9a-f-]{36}\.[0-9a-f]{32}/);
    expect(await (await home.get('/account/notifications')).text()).toContain('Someone asked to recover your account.');
  });

  it('changes nothing before the wait is over', async () => {
    env.clock.advance(71 * HOUR);
    await runHousekeeping(env.deps);
    expect(await isOn(email)).toBe(true);
    expect((await recoveryOf(email))!.state).toBe('waiting');
  });

  it('then removes two-step sign-in and passkeys, signs out every device and sends A14', async () => {
    env.clock.advance(2 * HOUR);
    const done = await runHousekeeping(env.deps);
    expect(done.recovered).toBe(1);
    expect(await isOn(email)).toBe(false);
    const id = await idOf(email);
    expect(await env.deps.db.select().from(passkeys).where(eq(passkeys.userId, id))).toEqual([]);
    const live = await env.deps.db.select().from(sessions).where(eq(sessions.userId, id));
    expect(live.every((s) => s.revokedAt)).toBe(true);
    expect((await home.get('/account')).status).toBe(303);
    await deliver();
    expect(env.mailer.lastTo(email, 'A14')!.subject).toBe('Your NaiView account is recovered');
    expect(await (await b.get('/signin/recover/status')).text()).toContain('Your account is back');
    const fresh = new Browser(env);
    await fresh.signIn(email);
    expect((await fresh.get('/account')).status).toBe(200);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});

describe('stopping it', () => {
  it('takes the link from A13 and a press, never a visit alone', async () => {
    const email = env.sample.reviewerEmails[1]!;
    await withTwoStep(email);
    const b = await atSecondStep(email);
    await b.post('/signin/recover', { lost: 'second_step' });
    await b.post('/signin/recover/answer', { answer: await rightAnswer(email) });
    await deliver();
    const stop = /\/signin\/recover\/stop\/[^\s)]+/.exec(env.mailer.lastTo(email, 'A13')!.text)![0];
    const other = new Browser(env);
    const page = await other.get(stop);
    expect(await page.text()).toContain('Stop this recovery?');
    expect((await recoveryOf(email))!.state).toBe('waiting');
    expect(await (await other.post(stop, {})).text()).toContain('Recovery stopped');
    expect((await recoveryOf(email))!.state).toBe('stopped');
    expect((await other.get(`${stop.slice(0, -4)}0000`)).status).toBe(410);
    env.clock.advance(73 * HOUR);
    await runHousekeeping(env.deps);
    expect(await isOn(email)).toBe(true);
  });
});

describe('when a person takes over', () => {
  it('after two wrong answers, opens a support case and the desk can start the wait', async () => {
    const email = env.sample.reviewerEmails[2]!;
    await withTwoStep(email);
    const b = await atSecondStep(email);
    await b.post('/signin/recover', { lost: 'second_step' });
    const row = (await recoveryOf(email))!;
    const wrong = row.choices.find((c) => c.id !== row.answer)!.id;
    await b.post('/signin/recover/answer', { answer: wrong });
    expect((await b.post('/signin/recover/answer', { answer: wrong })).headers.get('location')).toBe('/signin/recover/status');
    expect(await (await b.get('/signin/recover/status')).text()).toContain('A person checks your request');
    const after = (await recoveryOf(email))!;
    expect(after.state).toBe('person');
    const [kase] = await env.deps.db.select().from(cases).where(eq(cases.ref, after.caseRef!));
    expect(kase!.subject).toBe(`Account recovery ${after.ref}`);

    const support = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
    const id = await idOf(email);
    const card = await (await support.get(`/people/${id}`)).text();
    expect(card).toContain(`Account recovery ${after.ref}`);
    expect(card).toContain('Start the 72-hour wait');
    expect((await support.post(`/people/${id}/recovery/wait`, { reason: 'short' })).status).toBe(422);
    expect((await support.post(`/people/${id}/recovery/wait`, { reason: 'Called back on the case and their answers match.' })).headers.get('location')).toBe(`/people/${id}?done=waiting`);
    expect((await recoveryOf(email))!.state).toBe('waiting');
    expect((await recoveryOf(email))!.dueAt!.getTime()).toBe(env.clock.now.getTime() + 72 * HOUR);
    await deliver();
    expect(env.mailer.lastTo(email, 'A13')).toBeTruthy();
    const [logged] = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'account.recovery_waiting'), eq(auditLog.target, `user:${id}`)));
    expect(logged!.actorKind).toBe('staff');
  });

  it('asks a business owner for proof, and a turn-down reaches them on the case', async () => {
    const email = env.sample.ownerEmails[0]!;
    await withTwoStep(email, 'business');
    const b = await atSecondStep(email);
    await b.post('/signin/recover', { lost: 'second_step' });
    const html = await (await b.get('/signin/recover/status')).text();
    expect(html).toContain('Proof you run the business');
    expect(html).toContain('enctype="multipart/form-data"');
    const missing = await b.post('/signin/recover/answer', { answer: await rightAnswer(email) });
    expect(missing.status).toBe(422);
    expect(await missing.text()).toContain('Attach a GST certificate or a letter signed by a director.');

    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])], 'gst.png', { type: 'image/png' });
    expect((await b.postForm('/signin/recover/answer', { answer: await rightAnswer(email) }, png, 'files')).headers.get('location')).toBe('/signin/recover/status');
    const row = (await recoveryOf(email))!;
    expect(row.state).toBe('person');

    const lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
    const id = await idOf(email);
    const reason = 'The GST certificate names a different business.';
    expect((await lead.post(`/people/${id}/recovery/decline`, { reason })).headers.get('location')).toBe(`/people/${id}?done=declined`);
    expect((await recoveryOf(email))!.state).toBe('declined');
    const [kase] = await env.deps.db.select().from(cases).where(eq(cases.ref, row.caseRef!));
    const sent = await env.deps.db.select().from(messages).where(and(eq(messages.caseId, kase!.id), eq(messages.author, 'staff')));
    expect(sent.at(-1)!.body).toContain(reason);
    expect(await (await b.get('/signin/recover/status')).text()).toContain('Recovery was turned down');
  });

  it('won’t take a large upload from a browser that isn’t an owner’s asking recovery', async () => {
    const big = new File([new Uint8Array(200 * 1024)], 'big.png', { type: 'image/png' });
    expect((await new Browser(env).postForm('/signin/recover/answer', { answer: 'none' }, big, 'files')).status).toBe(413);
  });
});

describe('when someone else is using the account', () => {
  it('signs every device out at once, before any question', async () => {
    const email = env.sample.reviewerEmails[3]!;
    const home = await withTwoStep(email);
    const b = await atSecondStep(email);
    await b.post('/signin/recover', { lost: 'taken' });
    expect((await home.get('/account')).status).toBe(303);
    expect(await (await b.get('/signin/recover/status')).text()).toContain('We signed out every device and removed the password and passkeys.');
    expect(await isOn(email)).toBe(true);
    const [secured] = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'session.secured'), eq(auditLog.target, `user:${await idOf(email)}`)));
    expect(secured).toBeTruthy();
  });

  it('limits starts to 3 a day', async () => {
    const email = env.sample.reviewerEmails[3]!;
    for (let i = 0; i < 2; i++) await (await atSecondStep(email)).post('/signin/recover', { lost: 'second_step' });
    const res = await (await atSecondStep(email)).post('/signin/recover', { lost: 'second_step' });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('You’ve started recovery 3 times today.');
    expect(await env.deps.db.select().from(recoveries).where(and(eq(recoveries.userId, await idOf(email)), like(recoveries.state, 'asking')))).toHaveLength(1);
  });
});
