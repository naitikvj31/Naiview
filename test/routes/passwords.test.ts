/** Passwords (section 43): add one after a code, sign in with it, wrong tries, change, remove and reset by email. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { accountExport } from '../../src/modules/identity';
import { passwordFails, passwordResets, users } from '../../src/modules/identity/tables';
import { hashPassword } from '../../src/platform/password';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const MIN = 60_000;
const EMAIL = 'meera@kirantraders.example';
const GOOD = 'mango kite river forty two';
const NEWER = 'blue tram over the old bridge';
let env: TestEnv;
let meera: Browser;

beforeAll(async () => {
  env = await makeEnv();
  meera = new Browser(env);
  await meera.signIn(EMAIL, 'member', 'Meera Iyer');
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const user = async () => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', EMAIL))))[0]!;
const tryPassword = (b: Browser, email: string, password: string, extra: Record<string, string> = {}) => b.post('/signin/password', { email, password, as: 'member', ...extra });
const resetLink = () => /\/signin\/reset\/[A-Za-z0-9_-]{43}/.exec(env.mailer.lastTo(EMAIL, 'A06')?.text ?? '')?.[0] ?? '';

describe('adding a password', () => {
  it('shows on the account page, and refuses short, personal and leaked passwords', async () => {
    const account = await (await meera.get('/account')).text();
    expect(account).toContain('None. You sign in with a code we email you.');
    expect(account).toContain('href="/account/password"');
    const page = await meera.get('/account/password');
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    expect(await page.text()).toContain('Add a password');

    for (const [password, message] of [
      ['too short', 'Use at least 15 characters.'],
      ['meera walks to the market', 'Leave out your name, email, company and “NaiView”.'],
      ['my naiview password 2026', 'Leave out your name, email, company and “NaiView”.'],
      ['correct horse battery staple', 'This password is in a known data leak'],
    ] as const) {
      const res = await meera.post('/account/password/add', { password });
      expect(res.status, password).toBe(422);
      expect(await res.text(), password).toContain(message);
    }
    expect((await user()).passwordHash).toBeNull();
  });

  it('waits for an email code, then works and emails the person', async () => {
    const res = await meera.post('/account/password/add', { password: GOOD });
    const to = res.headers.get('location')!;
    expect(to).toMatch(/^\/account\/password\/confirm\/[0-9a-f-]{36}$/);
    expect((await user()).passwordHash).toBeNull();
    const mail = env.mailer.lastTo(EMAIL, 'A23')!;
    expect(mail.subject).toMatch(/^\d{6} is your code to add a password$/);
    expect(await (await meera.get(to)).text()).toContain('Add a password');
    expect((await meera.post(to, { code: '000000' })).status).toBe(422);
    const code = /\b(\d{6})\b/.exec(mail.text)![1]!;
    const done = await meera.post(to, { code });
    expect(done.headers.get('location')).toBe('/account#password');
    expect(await (await meera.get('/account')).text()).toContain('Password added.');
    const row = await user();
    expect(row.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(row.passwordHash).not.toContain(GOOD);
    await deliver();
    const told = env.mailer.lastTo(EMAIL, 'A04')!;
    expect(told.subject).toBe('You added a password to NaiView');
    const secure = /\/account\/secure\/[^\s)]+/.exec(told.text)![0];
    expect((await new Browser(env).get(secure)).status).toBe(200);
  });
});

describe('signing in with a password', () => {
  it('is offered on the sign-in page and signs in, with the new-browser email', async () => {
    const b = new Browser(env);
    expect(await (await b.get('/signin')).text()).toContain('Sign in with a password instead');
    expect((await b.get('/signin/password')).status).toBe(200);
    const res = await tryPassword(b, 'Meera@KiranTraders.example', GOOD, { next: '/account/reviews' });
    expect(res.headers.get('location')).toBe('/account/reviews');
    expect((await b.get('/account')).status).toBe(200);
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A02')).toBeTruthy();
  });

  it('answers a wrong password, an unknown email and an account without one in the same words', async () => {
    const b = new Browser(env);
    await new Browser(env).signIn('ravi@kirantraders.example');
    for (const [email, password] of [
      [EMAIL, 'not the right password at all'],
      ['nobody@kirantraders.example', GOOD],
      ['ravi@kirantraders.example', GOOD],
    ] as const) {
      const res = await tryPassword(b, email, password);
      expect(res.status, email).toBe(422);
      expect(await res.text(), email).toContain('That email and password don’t match.');
    }
    expect(b.cookies.has('nv_sid')).toBe(false);
    await env.deps.db.delete(passwordFails);
  });

  it('asks for the person check after 3 wrong tries, when the check is on', async () => {
    env.deps.human = { siteKey: '1x00000000000000000000AA', verify: async (token) => token === 'passed' };
    try {
      const b = new Browser(env);
      for (let i = 0; i < 3; i++) expect((await tryPassword(b, EMAIL, `wrong guess number ${i} here`)).status).toBe(422);
      const asked = await tryPassword(b, EMAIL, GOOD);
      expect(asked.status).toBe(422);
      expect(await asked.text()).toContain('There were wrong passwords for this email');
      expect(asked.headers.get('content-security-policy')).toContain('challenges.cloudflare.com');
      expect((await tryPassword(b, EMAIL, GOOD, { 'cf-turnstile-response': 'passed' })).status).toBe(303);
    } finally {
      delete env.deps.human;
    }
  });

  it('pauses password sign-in for 15 minutes after 5 wrong tries, emails the owner, and codes still work', async () => {
    const b = new Browser(env);
    for (let i = 0; i < 4; i++) expect((await tryPassword(b, EMAIL, `wrong guess number ${i} here`)).status).toBe(422);
    const fifth = await tryPassword(b, EMAIL, 'wrong guess number five');
    expect(fifth.status).toBe(423);
    expect(await fifth.text()).toContain('password sign-in is paused for 15 minutes');
    expect((await tryPassword(b, EMAIL, GOOD)).status).toBe(423);
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A07')!.subject).toBe('Password sign-in to NaiView is paused');

    // An address with no account pauses the same way, and nobody is emailed.
    const before = env.mailer.sent.length;
    for (let i = 0; i < 5; i++) await tryPassword(b, 'nobody@kirantraders.example', `wrong guess number ${i} here`);
    expect((await tryPassword(b, 'nobody@kirantraders.example', GOOD)).status).toBe(423);
    await deliver();
    expect(env.mailer.sent.length).toBe(before);

    await new Browser(env).signIn(EMAIL);
    env.clock.advance(16 * MIN);
    expect((await tryPassword(new Browser(env), EMAIL, GOOD)).status).toBe(303);
  });

  it('slows a network that tries too many passwords, before doing the work', async () => {
    const b = new Browser(env);
    for (let i = 0; i < 30; i++) await tryPassword(b, `guess${i}@kirantraders.example`, 'any password at all here');
    const res = await tryPassword(b, EMAIL, GOOD);
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('Too many passwords were tried from this connection.');
  });
});

describe('changing and removing it', () => {
  it('checks the current password, refuses the same one, and signs out other devices', async () => {
    env.clock.advance(16 * MIN);
    await meera.signIn(EMAIL);
    const other = new Browser(env);
    await other.signIn(EMAIL);
    const wrong = await meera.post('/account/password/change', { current: 'not my password at all', password: NEWER });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('That isn’t your current password.');
    const same = await meera.post('/account/password/change', { current: GOOD, password: GOOD });
    expect(same.status).toBe(422);
    expect(await same.text()).toContain('Choose a password different from your current one.');
    const ok = await meera.post('/account/password/change', { current: GOOD, password: NEWER });
    expect(ok.headers.get('location')).toBe('/account#password');
    expect((await other.get('/account')).status).toBe(303);
    expect((await meera.get('/account')).status).toBe(200);
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A05')!.subject).toBe('Your NaiView password was changed');
    expect((await tryPassword(new Browser(env), EMAIL, NEWER)).status).toBe(303);
  });

  it('removes it with the current password, and then only codes work', async () => {
    expect((await meera.post('/account/password/remove', { current: 'not my password at all' })).status).toBe(422);
    expect((await meera.post('/account/password/remove', { current: NEWER })).headers.get('location')).toBe('/account#password');
    expect((await user()).passwordHash).toBeNull();
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A22')!.subject).toBe('Your password was removed from your NaiView account');
    expect((await tryPassword(new Browser(env), EMAIL, NEWER)).status).toBe(422);
  });
});

describe('resetting it by email', () => {
  it('answers every email the same, and sends a link only to an account', async () => {
    const b = new Browser(env);
    const before = env.mailer.sent.length;
    const res = await b.post('/signin/forgot', { email: 'nobody@kirantraders.example' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('If an account uses n*****@kirantraders.example, we sent a link to it.');
    await deliver();
    expect(env.mailer.sent.length).toBe(before);

    expect(await (await b.post('/signin/forgot', { email: EMAIL })).text()).toContain('we sent a link to it. The link works once, for 30 minutes.');
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A06')!.subject).toBe('Reset your NaiView password');
    expect(resetLink()).not.toBe('');
  });

  it('works once, for the newest link only, signs out every device and emails the person', async () => {
    const b = new Browser(env);
    const first = resetLink();
    await b.post('/signin/forgot', { email: EMAIL });
    await deliver();
    const link = resetLink();
    expect(link).not.toBe(first);
    expect((await b.get(first)).status).toBe(410);
    const form = await b.get(link);
    expect(form.status).toBe(200);
    expect(await form.text()).toContain('For m****@kirantraders.example');
    const weak = await b.post(link, { password: 'short' });
    expect(weak.status).toBe(422);

    const done = await b.post(link, { password: GOOD });
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('Sign in with your new password.');
    expect((await meera.get('/account')).status).toBe(303);
    expect((await b.get(link)).status).toBe(410);
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A04')).toBeTruthy();
    expect((await tryPassword(new Browser(env), EMAIL, GOOD)).status).toBe(303);
  });

  it('stops after 30 minutes and after 3 links an hour', async () => {
    const b = new Browser(env);
    env.clock.advance(61 * MIN);
    await b.post('/signin/forgot', { email: EMAIL });
    await deliver();
    const link = resetLink();
    env.clock.advance(31 * MIN);
    expect((await b.get(link)).status).toBe(410);
    for (let i = 0; i < 3; i++) expect((await b.post('/signin/forgot', { email: EMAIL })).status).toBe(200);
    const limited = await b.post('/signin/forgot', { email: EMAIL });
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain('We’ve sent enough reset links for now.');
  });

  it('deletes ended links a day later', async () => {
    env.clock.advance(25 * 60 * MIN);
    await runHousekeeping(env.deps);
    expect(await env.deps.db.select().from(passwordResets)).toEqual([]);
  });
});

describe('a password that turns up in a leak later', () => {
  const LEAKED = 'iloveyouiloveyou';
  const email = 'tara@mithaas.example';
  let tara: Browser;
  const row = async () => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!;

  beforeAll(async () => {
    tara = new Browser(env);
    await tara.signIn(email, 'member', 'Tara Bose');
    // Passed the check when chosen; the leak lists have grown since.
    await env.deps.db.update(users).set({ passwordHash: hashPassword(LEAKED), passwordSetAt: new Date('2026-11-02T08:00:00Z') }).where(eq(users.id, (await row()).id));
  });

  it('is checked at password sign-in: one email, a note and a warning until it changes', async () => {
    const before = env.mailer.sent.length;
    const phone = new Browser(env);
    await phone.get('/signin/password');
    expect((await tryPassword(phone, email, LEAKED)).status).toBe(303);
    await deliver();
    const mail = env.mailer.lastTo(email, 'A08')!;
    expect(mail.subject).toBe('Your NaiView password is on a list of leaked passwords');
    expect(mail.text).toContain('/account/password');
    expect(mail.text).not.toContain(LEAKED);
    expect((await row()).passwordLeakedAt).not.toBeNull();

    const account = await (await phone.get('/account')).text();
    expect(account).toContain('Your password is on a list leaked from another website.');
    expect(account).not.toContain('Password set on');
    expect(await (await phone.get('/account/password')).text()).toContain('Change your password today');
    expect(await (await phone.get('/account/notifications')).text()).toContain('Your password is on a list of leaked passwords.');
    const data = (await accountExport(env.deps, (await row()).id))!;
    expect(data.account.passwordFoundInLeak).toBe((await row()).passwordLeakedAt!.toISOString());
    expect(data.signIns.map((s) => s.signedInWith).sort()).toEqual(['Email code', 'Password']);
    expect(data.history.map((h) => h.what)).toContain('Your password was found on a list leaked from another website');

    // Signing in with it again doesn't send another.
    const again = new Browser(env);
    await again.get('/signin/password');
    expect((await tryPassword(again, email, LEAKED)).status).toBe(303);
    await deliver();
    expect(env.mailer.sent.slice(before).filter((m) => m.to === email && m.kind === 'A08')).toHaveLength(1);
  });

  it('stops warning once the password changes', async () => {
    expect((await tara.post('/account/password/change', { current: LEAKED, password: NEWER })).status).toBe(303);
    expect((await row()).passwordLeakedAt).toBeNull();
    const account = await (await tara.get('/account')).text();
    expect(account).not.toContain('on a list leaked from another website');
    expect(account).toContain('Password set on');
    expect(await (await tara.get('/account/password')).text()).not.toContain('Change your password today');
  });

  it('isn’t looked at for a wrong password, nor when the check can’t answer', async () => {
    const leaks = env.deps.leaks;
    let asked = 0;
    env.deps.leaks = { leaked: async () => ((asked += 1), null) };
    try {
      const b = new Browser(env);
      await b.get('/signin/password');
      expect((await tryPassword(b, email, 'not the right one at all')).status).toBe(422);
      expect(asked).toBe(0);
      expect((await tryPassword(b, email, NEWER)).status).toBe(303);
      expect(asked).toBe(1);
      expect((await row()).passwordLeakedAt).toBeNull();
    } finally {
      env.deps.leaks = leaks;
    }
  });
});
