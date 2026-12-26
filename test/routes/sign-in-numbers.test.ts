/** How people sign in, kept per session: the devices list, and the admin home's numbers (Z01). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { leakBlocks, sessions, users } from '../../src/modules/identity/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const EMAIL = 'farah@tilakfoods.example';
const GOOD = 'paper boats on a quiet lake';
let env: TestEnv;
let farah: Browser;

beforeAll(async () => {
  env = await makeEnv();
  farah = new Browser(env);
  await farah.signIn(EMAIL, 'member', 'Farah Khan');
});
afterAll(() => env.close());

const userId = async () => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', EMAIL))))[0]!.id;
const row = (html: string, label: string) => new RegExp(`<dt>${label}</dt><dd>([^<]*)</dd>`).exec(html)?.[1];

describe('sign-in methods', () => {
  it('counts a refused leaked password without keeping who tried it', async () => {
    const res = await farah.post('/account/password/add', { password: 'correct horse battery staple' });
    expect(res.status).toBe(422);
    const rows = await env.deps.db.select().from(leakBlocks);
    expect(rows).toEqual([{ month: new Date('2026-12-01T00:00:00Z'), n: 1 }]);
    expect(JSON.stringify(rows)).not.toContain(await userId());
  });

  it('keeps how each device signed in and shows it in the devices list', async () => {
    const to = (await farah.post('/account/password/add', { password: GOOD })).headers.get('location')!;
    const code = /\b(\d{6})\b/.exec(env.mailer.lastTo(EMAIL, 'A23')!.text)![1]!;
    expect((await farah.post(to, { code })).status).toBe(303);

    const laptop = new Browser(env);
    await laptop.get('/signin/password');
    expect((await laptop.post('/signin/password', { email: EMAIL, password: GOOD, as: 'member' })).status).toBe(303);

    const kept = await env.deps.db.select({ m: sessions.signInMethod }).from(sessions).where(eq(sessions.userId, await userId()));
    expect(kept.map((s) => s.m).sort()).toEqual(['code', 'password']);
    const html = await (await farah.get('/account')).text();
    expect(html).toContain('Signed in with an email code');
    expect(html).toContain('Signed in with a password');
  });

  it('adds up on the admin home, with the second step for each group', async () => {
    const admin = await deskBrowser(env, 'ana', 'Ana Rao', 'admin');
    const html = await (await admin.get('/admin')).text();
    expect(html).toContain('How people signed in, December');
    expect(row(html, 'Email code')).toBe('50%');
    expect(row(html, 'Password')).toBe('50%');
    expect(row(html, 'Passkey')).toBe('0%');
    expect(html.indexOf('<dt>Passkey</dt>')).toBeGreaterThan(html.indexOf('<dt>Password</dt>'));
    expect(row(html, 'Leaked passwords blocked')).toBe('1 this month');
    for (const group of ['business owners', 'business members', 'reviewers']) expect(row(html, `Second step: ${group}`), group).toMatch(/^(\d+%|No one yet)$/);
    expect(row(html, 'Second step: staff')).toBe('A passkey, every time');
    expect(html).not.toContain('Google');
    expect(html).not.toContain('LinkedIn');
  });
});
