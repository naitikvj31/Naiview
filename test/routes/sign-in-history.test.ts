/** Sign-in history (X07): the last 7 days of sign-ins and of each time the person confirmed it was them (section 58). */
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountExport } from '../../src/modules/identity';
import { startSession } from '../../src/modules/identity/service';
import { signInHistory } from '../../src/modules/identity/sign-in-history';
import { passkeys, sessions, users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { auditLog } from '../../src/platform/db/tables';
import { audit, verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, ORIGIN, type TestEnv } from '../helpers';
import { SoftPasskey } from '../passkey';

const MIN = 60_000;
const DAY = 86_400_000;
const EMAIL = 'rohini@hisaabkitab.example';
const PASSWORD = 'mango kite river forty two';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/130';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0) Firefox/121';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1';
let env: TestEnv;
let rohini: Browser;
let secret: Uint8Array<ArrayBuffer>;
let backup: string[] = [];
const phoneKey = new SoftPasskey(ORIGIN);
const laptopKey = new SoftPasskey(ORIGIN);

beforeAll(async () => {
  env = await makeEnv();
  rohini = new Browser(env, { 'x-test-country': 'IN' });
  // The zone the browser reports, as business.js keeps it: times show in India time.
  rohini.cookies.set('nv_tz', 'Asia/Kolkata');
  await rohini.signIn(EMAIL, 'member', 'Rohini Das');
});
afterAll(() => env.close());

const json = async (res: Response) => (await res.json()) as { next?: string; error?: string; options?: never };
const userId = async (email = EMAIL) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const tick = () => env.clock.advance(31_000);
const appCode = () => hotp(secret, stepAt(env.clock.now.getTime()));
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const audits = async (action: string) => env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, action), eq(auditLog.target, `user:${await userId()}`))).orderBy(auditLog.seq);
const steps = () => audits('confirm.second_step');
/** The same code with its last digit changed. */
const notThis = (code: string) => code.slice(0, 5) + String((Number(code[5]) + 5) % 10);

/** The history card on the account page, and its rows as the text of each cell. */
async function historyOf(b: Browser): Promise<{ card: string; rows: string[][] }> {
  const html = await (await b.get('/account')).text();
  const card = /<section[^>]*aria-label="Sign-in history, last 7 days"[^>]*>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? '';
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(card)?.[1] ?? '';
  return { card, rows: [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1]!))) };
}
const rowsOf = async (b: Browser) => (await historyOf(b)).rows;

/** Up to the email code, then the code: a confirmation of its own (A23). */
async function addPasskey(b: Browser, key: SoftPasskey, email = EMAIL) {
  const { options } = await json(await b.postJson('/account/passkeys/options', {}));
  const to = (await json(await b.postJson('/account/passkeys', { response: key.create(options as never) }))).next!;
  const code = /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A23')!.text)![1]!;
  expect((await b.post(to, { code })).headers.get('location')).toBe('/account#passkeys');
}

async function passkeyAnswer(b: Browser, key: SoftPasskey) {
  const { options } = await json(await b.postJson('/signin/passkey/options', {}));
  return key.get(options as never);
}

describe('sign-ins', () => {
  it('shows the first sign-in in the reader’s own time, with the browser, the country and how it began', async () => {
    const { card, rows } = await historyOf(rohini);
    expect(rows).toEqual([['21 Dec 2026, 11:30 am', 'Chrome on Mac', 'India', 'Email code', 'Signed in · new browser']]);
    expect(card).toContain('<h2 class="h2">Sign-in history, last 7 days</h2>');
    expect(card).toContain('<p class="small">Places show only the country. We delete sign-ins 30 days after they end.</p>');
    const [row] = await env.deps.db.select({ country: sessions.country }).from(sessions).where(eq(sessions.userId, await userId()));
    expect(row!.country).toBe('IN');
  });

  it('lists ended sign-ins too, newest first, and flags only a browser new to the account', async () => {
    env.clock.advance(2 * MIN);
    await rohini.post('/signout', {});
    await rohini.signIn(EMAIL);
    env.clock.advance(2 * MIN);
    // Cloudflare says XX when it can't tell the country.
    await new Browser(env, { 'x-test-country': 'XX', 'user-agent': ANDROID }).signIn(EMAIL);
    expect(await rowsOf(rohini)).toEqual([
      ['21 Dec 2026, 11:34 am', 'Chrome on Android', 'Not known', 'Email code', 'Signed in · new browser'],
      ['21 Dec 2026, 11:32 am', 'Chrome on Mac', 'India', 'Email code', 'Signed in'],
      ['21 Dec 2026, 11:30 am', 'Chrome on Mac', 'India', 'Email code', 'Signed in · new browser'],
    ]);
  });

  it('says a password or a passkey began the sign-in', async () => {
    env.clock.advance(2 * MIN);
    const to = (await rohini.post('/account/password/add', { password: PASSWORD })).headers.get('location')!;
    const code = /\b(\d{6})\b/.exec(env.mailer.lastTo(EMAIL, 'A23')!.text)![1]!;
    expect((await rohini.post(to, { code })).headers.get('location')).toBe('/account#password');
    env.clock.advance(2 * MIN);
    const laptop = new Browser(env, { 'x-test-country': 'GB', 'user-agent': WINDOWS });
    await laptop.get('/signin/password');
    expect((await laptop.post('/signin/password', { email: EMAIL, password: PASSWORD, as: 'member' })).headers.get('location')).toBe('/account');

    env.clock.advance(2 * MIN);
    await addPasskey(rohini, phoneKey);
    env.clock.advance(2 * MIN);
    const phone = new Browser(env, { 'x-test-country': 'IN', 'user-agent': IPHONE });
    expect((await json(await phone.postJson('/signin/passkey', { response: await passkeyAnswer(phone, phoneKey), next: '/account' }))).next).toBe('/account');

    const rows = await rowsOf(rohini);
    expect(rows[0]).toEqual(['21 Dec 2026, 11:42 am', 'Safari on iPhone or iPad', 'India', 'Passkey', 'Signed in · new browser']);
    expect(rows[2]).toEqual(['21 Dec 2026, 11:38 am', 'Firefox on Windows', 'United Kingdom', 'Password', 'Signed in · new browser']);
  });

  it('stores only a two-letter country code', async () => {
    const id = await userId();
    const before = await env.deps.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, id));
    await startSession(env.deps, id, { ipPrefix: '203.0.113.0/24', userAgent: ANDROID, country: 'Mumbai' });
    const added = (await env.deps.db.select({ id: sessions.id, country: sessions.country }).from(sessions).where(eq(sessions.userId, id))).filter((s) => !before.some((b) => b.id === s.id));
    expect(added.map((s) => s.country)).toEqual([null]);
    await env.deps.db.delete(sessions).where(eq(sessions.id, added[0]!.id));
  });
});

describe('confirming it’s you', () => {
  it('shows each email code with the device and country it was given on, and what it was for', async () => {
    const rows = await rowsOf(rohini);
    expect(rows[1]).toEqual(['21 Dec 2026, 11:40 am', 'Chrome on Mac', 'India', 'Email code', 'Confirmed it’s you to add a passkey']);
    expect(rows[3]).toEqual(['21 Dec 2026, 11:36 am', 'Chrome on Mac', 'India', 'Email code', 'Confirmed it’s you to add a password']);
    const [live] = await env.deps.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, await userId()), eq(sessions.userAgent, 'Chrome on Mac'), isNull(sessions.revokedAt)));
    expect((await audits('confirm.passed')).map((r) => r.detail)).toEqual([
      { for: 'password.add', session: live!.id },
      { for: 'passkey.add', session: live!.id },
    ]);
  });

  it('shows each second step given just before one change, but not a wrong code', async () => {
    env.clock.advance(2 * MIN);
    await rohini.post('/account/two-step/start', { method: 'app' });
    const key = /<code>([A-Z2-7 ]{39})<\/code>/.exec(await (await rohini.get('/account/two-step/app')).text())![1]!;
    secret = fromBase32(key.replace(/ /g, ''));
    expect((await rohini.post('/account/two-step/app', { code: await appCode() })).headers.get('location')).toBe('/account/two-step/codes');
    backup = [...(await (await rohini.get('/account/two-step/codes')).text()).matchAll(/<code>([0-9A-Z]{4}-[0-9A-Z]{4})<\/code>/g)].map((m) => m[1]!);
    expect((await rohini.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=on');

    tick();
    expect((await rohini.post('/account/two-step/check', { do: 'codes', code: notThis(await appCode()) })).status).toBe(422);
    expect(await steps()).toEqual([]);
    expect((await rohini.post('/account/two-step/check', { do: 'codes', code: await appCode() })).headers.get('location')).toBe('/account/two-step/codes');
    tick();
    expect((await rohini.post('/account/two-step/check', { do: 'email', code: backup[0]! })).headers.get('location')).toBe('/account/email');
    tick();
    await addPasskey(rohini, laptopKey);
    const laptop = (await env.deps.db.select().from(passkeys).where(eq(passkeys.userId, await userId()))).find((k) => k.credentialId === laptopKey.credentialId)!;
    expect((await rohini.post(`/account/passkeys/${laptop.id}/remove`, {})).headers.get('location')).toBe(`/account/two-step/check?do=passkey%3A${laptop.id}`);
    tick();
    const removed = await rohini.postJson(`/account/two-step/passkey?do=passkey:${laptop.id}`, { response: await passkeyAnswer(rohini, phoneKey) });
    expect((await json(removed)).next).toBe('/account#passkeys');
    tick();
    expect((await rohini.post('/account/two-step/check', { do: 'recent', next: '/business', code: await appCode() })).headers.get('location')).toBe('/business');
    tick();
    expect((await rohini.post('/account/two-step/check', { do: 'off', code: await appCode() })).headers.get('location')).toBe('/account/two-step?done=off');

    const rows = (await rowsOf(rohini)).slice(0, 6);
    expect(rows.map((r) => r.slice(1))).toEqual([
      ['Chrome on Mac', 'India', 'Authenticator app', 'Confirmed it’s you to turn off two-step sign-in'],
      ['Chrome on Mac', 'India', 'Authenticator app', 'Confirmed it’s you to make a business change'],
      ['Chrome on Mac', 'India', 'Passkey', 'Confirmed it’s you to remove a passkey'],
      ['Chrome on Mac', 'India', 'Email code', 'Confirmed it’s you to add a passkey'],
      ['Chrome on Mac', 'India', 'Backup code', 'Confirmed it’s you to change your sign-in email'],
      ['Chrome on Mac', 'India', 'Authenticator app', 'Confirmed it’s you to make new backup codes'],
    ]);
    const session = (await steps())[0]!.detail.session;
    expect((await steps()).map((r) => r.detail)).toEqual([
      { via: 'app', for: 'codes', session },
      { via: 'backup', for: 'email', session },
      { via: 'passkey', for: `passkey:${laptop.id}`, session },
      { via: 'app', for: 'recent', session },
      { via: 'app', for: 'off', session },
    ]);
  });
});

describe('the window', () => {
  it('keeps to the last 7 days, and still names the device of a session that began before them', async () => {
    env.clock.advance(8 * DAY);
    const { card, rows } = await historyOf(rohini);
    expect(rows).toEqual([]);
    expect(card).toContain('<p class="p">Nothing in the last 7 days.</p>');

    await addPasskey(rohini, new SoftPasskey(ORIGIN));
    expect((await rowsOf(rohini)).map((r) => r.slice(1))).toEqual([['Chrome on Mac', 'India', 'Email code', 'Confirmed it’s you to add a passkey']]);
  });

  it('shows the newest 20 and only the person’s own; a confirmation from before sessions were kept shows what it was for', async () => {
    const id = await userId();
    const now = env.deps.now().getTime();
    await env.deps.db.insert(sessions).values(
      Array.from({ length: 25 }, (_, i) => ({
        id: randomUUID(),
        tokenHash: `history-test-${i}`,
        userId: id,
        createdAt: new Date(now - (i + 1) * MIN),
        lastSeenAt: new Date(now - (i + 1) * MIN),
        expiresAt: new Date(now + 30 * DAY),
        userAgent: 'Edge on Windows',
        country: 'IN',
        signInMethod: 'code' as const,
      })),
    );
    env.clock.advance(MIN);
    await env.deps.db.transaction((tx) => audit(tx, { actorId: id, actorKind: 'user', action: 'confirm.passed', target: `user:${id}`, detail: { for: 'data.download' } }, env.deps.now()));
    const arjun = new Browser(env, { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/121' });
    await arjun.signIn('arjun@saralbooks.example', 'member', 'Arjun Rao');

    const { lines, cut } = await signInHistory(env.deps, id);
    expect(lines).toHaveLength(20);
    expect(cut).toBe(true);
    expect(await (await rohini.get('/account')).text()).toContain('Showing the newest 20.');
    const times = lines.map((l) => l.at.getTime());
    expect(times).toEqual(times.toSorted((a, b) => b - a));
    expect(lines[0]).toEqual({ at: env.deps.now(), device: 'Not known', place: 'Not known', how: 'Email code', result: { kind: 'confirmed', what: 'download your data' } });
    expect(lines.at(-1)!.at).toEqual(new Date(now - 18 * MIN));
    expect(lines.some((l) => l.device === 'Firefox on Linux')).toBe(false);
    expect(await (await arjun.get('/account')).text()).not.toContain('Showing the newest');
    expect((await rowsOf(arjun)).map((r) => r.slice(1))).toEqual([['Firefox on Linux', 'Not known', 'Email code', 'Signed in · new browser']]);
  });
});

describe('the data download', () => {
  it('has each sign-in’s country, and second steps in the history', async () => {
    const data = (await accountExport(env.deps, await userId()))!;
    expect(new Set(data.signIns.map((s) => s.place))).toEqual(new Set(['India', 'Not known', 'United Kingdom']));
    const history = data.history.map((h) => h.what);
    expect(history.filter((w) => w === 'Confirmed it was them with their second step')).toHaveLength(5);
    expect(history).toContain('Confirmed it was them with a code');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});
