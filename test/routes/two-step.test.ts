/** Two-step sign-in (J08): setup, the second step on a new browser, backup codes, and confirming it's you (section 58). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { accountExport } from '../../src/modules/identity';
import { backupCodes, passkeys, twoStep, users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, ORIGIN, type TestEnv } from '../helpers';
import { SoftPasskey } from '../passkey';

const EMAIL = 'kavya@ledgerly.example';
const WRONG = 'That code did not match. Check that your phone sets the time automatically, then try the newest code.';
let env: TestEnv;
let kavya: Browser;
let secret: Uint8Array<ArrayBuffer>;
let appKey = '';
let codes: string[] = [];

beforeAll(async () => {
  env = await makeEnv();
  kavya = new Browser(env);
  await kavya.signIn(EMAIL, 'member', 'Kavya Nair');
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const json = async (res: Response) => (await res.json()) as { next?: string; error?: string; options?: never };
const userId = async (email = EMAIL) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
/** The next 30-second step, so each app code given is newer than the last one taken. */
const tick = () => env.clock.advance(31_000);
const appCode = (offset = 0) => hotp(secret, stepAt(env.clock.now.getTime()) + offset);
const notThis = (code: string) => code.slice(0, 5) + String((Number(code[5]) + 5) % 10);
const codesOf = (html: string) => [...html.matchAll(/<code>([0-9A-Z]{4}-[0-9A-Z]{4})<\/code>/g)].map((m) => m[1]!);
const actions = async (action: string) => env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, action), eq(auditLog.target, `user:${await userId()}`)));

/** The email and its code on a browser. Returns where the code sent it. */
async function firstStep(b: Browser, email = EMAIL): Promise<string> {
  tick();
  await b.get('/signin');
  expect((await b.post('/signin', { email })).status).toBe(303);
  const code = /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A01', 'F01')!.text)![1]!;
  return (await b.post('/signin/code', { code })).headers.get('location') ?? '';
}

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

describe('turning it on with an authenticator app', () => {
  it('starts from the security checkup, on a page never cached or indexed', async () => {
    expect(await (await kavya.get('/account')).text()).toContain('<a href="/account/two-step">Turn on two-step sign-in</a>');
    const page = await kavya.get('/account/two-step');
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    const html = await page.text();
    expect(html).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(html).toContain('Choose your second step');
    expect(html).toContain('aria-current="step"><span class="dot">1</span>Choose</li>');
    expect(html).toContain('We don’t offer text messages for the second step');
    expect(html).toContain('No passkey yet.');
  });

  it('can’t choose passkeys until the account has one', async () => {
    const res = await kavya.post('/account/two-step/start', { method: 'passkey' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Add a passkey first, then choose it as your second step.');
  });

  it('shows a QR code and the key, and refuses a wrong code', async () => {
    expect((await kavya.post('/account/two-step/start', { method: 'app' })).headers.get('location')).toBe('/account/two-step/app');
    const html = await (await kavya.get('/account/two-step/app')).text();
    expect(html).toContain('<svg width="200" height="200"');
    expect(html).toContain('QR code for your authenticator app');
    expect(html).toContain('aria-current="step"><span class="dot">2</span>Set up</li>');
    appKey = /<code>([A-Z2-7 ]{39})<\/code>/.exec(html)![1]!.replace(/ /g, '');
    secret = fromBase32(appKey);
    const wrong = await kavya.post('/account/two-step/app', { code: notThis(await appCode()) });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain(WRONG);
    expect((await kavya.post('/account/two-step/app', { code: '' })).status).toBe(422);
    expect((await kavya.get('/account/two-step/codes')).headers.get('location')).toBe('/account/two-step');
  });

  it('then shows 10 backup codes, which must be saved before it turns on', async () => {
    expect((await kavya.post('/account/two-step/app', { code: await appCode() })).headers.get('location')).toBe('/account/two-step/codes');
    const html = await (await kavya.get('/account/two-step/codes')).text();
    expect(html).toContain('Save your backup codes');
    expect(html).toContain('aria-current="step"><span class="dot">3</span>Backup codes</li>');
    codes = codesOf(html);
    expect(codes).toHaveLength(10);
    const file = await kavya.get('/account/two-step/codes.txt');
    expect(file.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(file.headers.get('content-disposition')).toBe('attachment; filename="naiview-backup-codes.txt"');
    expect(file.headers.get('cache-control')).toBe('private, no-store');
    expect(await file.text()).toContain(codes[9]!);

    const unsaved = await kavya.post('/account/two-step/on', {});
    expect(unsaved.status).toBe(422);
    expect(await unsaved.text()).toContain('Save your backup codes first. They are the only way in if you lose your phone.');
    expect((await env.deps.db.select().from(twoStep).where(eq(twoStep.userId, await userId())))[0]!.onAt).toBeNull();
  });

  it('turns on, keeps only hashes of the codes, and emails A17', async () => {
    expect((await kavya.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=on');
    const html = await (await kavya.get('/account/two-step?done=on')).text();
    expect(html).toContain('Two-step sign-in is on. We emailed you to confirm.');
    expect(html).toContain('10 backup codes left.');
    expect(await (await kavya.get('/account')).text()).toContain('<a href="/account/two-step">Two-step sign-in</a> is on. 10 backup codes left.');
    expect(kavya.cookies.has('nv_2sb')).toBe(true);

    const [row] = await env.deps.db.select().from(twoStep).where(eq(twoStep.userId, await userId()));
    expect(row!.newCodesEnc).toBeNull();
    expect(row!.secretEnc).not.toContain(appKey);
    const stored = await env.deps.db.select().from(backupCodes).where(eq(backupCodes.userId, await userId()));
    expect(stored).toHaveLength(10);
    expect(JSON.stringify(stored)).not.toContain(codes[0]!.replace('-', ''));

    await deliver();
    const told = env.mailer.lastTo(EMAIL, 'A17')!;
    expect(told.subject).toBe('Two-step sign-in is on for your NaiView account');
    expect(told.text).toMatch(/\/account\/secure\//);
  });

  it('is in the data download, without the secret or the codes', async () => {
    const data = (await accountExport(env.deps, await userId()))!;
    expect(data.account.twoStepSignIn).toEqual({ on: expect.any(String), secondStep: 'Authenticator app', backupCodesLeft: 10 });
    const text = JSON.stringify(data);
    for (const c of codes) expect(text).not.toContain(c.replace('-', ''));
    expect(text).not.toContain(appKey);
  });
});

describe('signing in on a new browser', () => {
  let laptop: Browser;

  it('asks for the second step after the email code, and no session exists until it is given', async () => {
    laptop = new Browser(env);
    expect(await firstStep(laptop)).toBe('/signin/second-step');
    expect(laptop.cookies.has('nv_2step')).toBe(true);
    expect(laptop.cookies.has('nv_sid')).toBe(false);
    expect((await laptop.get('/account')).headers.get('location')).toMatch(/^\/signin/);
    const page = await laptop.get('/signin/second-step');
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('One more step');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(html).toContain('Don’t ask again on this browser for 90 days');
    expect(html).toContain('10 backup codes left.');
    expect(html).not.toContain('data-passkey=');
  });

  it('refuses a wrong code, then takes the newest code and remembers the browser', async () => {
    const wrong = await laptop.post('/signin/second-step', { code: notThis(await appCode()) });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain(WRONG);
    tick();
    const code = await appCode();
    const done = await laptop.post('/signin/second-step', { code, remember: 'yes' });
    expect(done.headers.get('location')).toBe('/account');
    expect(laptop.cookies.has('nv_sid')).toBe(true);
    expect(laptop.cookies.has('nv_2step')).toBe(false);
    expect(laptop.cookies.has('nv_2sb')).toBe(true);
    const account = await laptop.get('/account');
    expect(account.status).toBe(200);
    // The sign-in began with an email code; the second step doesn't change that.
    expect(await account.text()).toContain('Signed in with an email code');

    // The same code can't sign in a second browser.
    const other = new Browser(env);
    expect(await firstStep(other)).toBe('/signin/second-step');
    expect((await other.post('/signin/second-step', { code })).status).toBe(422);
  });

  it('isn’t asked again where it was remembered, nor where it was turned on, but is where it wasn’t remembered', async () => {
    await laptop.post('/signout', {});
    expect(await firstStep(laptop)).toBe('/account');
    await kavya.post('/signout', {});
    expect(await firstStep(kavya)).toBe('/account');

    const tablet = new Browser(env);
    expect(await firstStep(tablet)).toBe('/signin/second-step');
    tick();
    expect((await tablet.post('/signin/second-step', { code: await appCode() })).headers.get('location')).toBe('/account');
    await tablet.post('/signout', {});
    expect(await firstStep(tablet)).toBe('/signin/second-step');
  });

  it('takes a backup code once, typed any way, and emails how many are left (A19)', async () => {
    const phone = new Browser(env);
    await firstStep(phone);
    expect((await phone.post('/signin/second-step', { code: codes[0]!.toLowerCase() })).headers.get('location')).toBe('/account');
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A19')!.text).toContain('You have 9 codes left.');

    const again = new Browser(env);
    await firstStep(again);
    const res = await again.post('/signin/second-step', { code: codes[0]! });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('That backup code did not match, or it was used already.');
    expect(await actions('two_step.backup_used')).toHaveLength(1);
  });

  it('pauses app codes after 5 wrong in a row, while backup codes still work', async () => {
    const b = new Browser(env);
    await firstStep(b);
    let last = '';
    for (let i = 0; i < 5; i++) last = await (await b.post('/signin/second-step', { code: await appCode(10 + i) })).text();
    expect(last).toContain('Too many wrong codes. App codes are paused for 15 minutes. A backup code or a passkey still works.');
    tick();
    expect(await (await b.post('/signin/second-step', { code: await appCode() })).text()).toContain('App codes are paused');
    expect((await b.post('/signin/second-step', { code: codes[1]! })).headers.get('location')).toBe('/account');
    expect(await actions('two_step.paused')).toHaveLength(1);
  });

  it('ends a waiting sign-in after 10 minutes, or after 10 tries', async () => {
    const slow = new Browser(env);
    await firstStep(slow);
    env.clock.advance(11 * 60_000);
    const gone = await slow.get('/signin/second-step');
    expect(gone.status).toBe(410);
    expect(await gone.text()).toContain('That sign-in took too long. Sign in again.');
    expect(slow.cookies.has('nv_2step')).toBe(false);

    const guesser = new Browser(env);
    await firstStep(guesser);
    for (let i = 0; i < 10; i++) expect((await guesser.post('/signin/second-step', { code: 'no' })).status).toBe(422);
    expect((await guesser.post('/signin/second-step', { code: codes[2]! })).status).toBe(410);
    expect(guesser.cookies.has('nv_sid')).toBe(false);
  });
});

describe('confirming it’s you before one change', () => {
  it('asks for the second step before a new sign-in email, and it lasts 10 minutes', async () => {
    env.clock.advance(16 * 60_000);
    const NEW = 'kavya.nair@ledgerly.example';
    expect((await kavya.get('/account/email')).headers.get('location')).toBe('/account/two-step/check?do=email');
    expect(await (await kavya.get('/account/two-step/check?do=email')).text()).toContain('Give your second step to change your sign-in email. It lasts 10 minutes.');
    // A stolen session can't skip the page: the form's own post asks too, and no code goes out.
    expect((await kavya.post('/account/email', { email: NEW })).headers.get('location')).toBe('/account/two-step/check?do=email');
    expect(env.mailer.lastTo(NEW, 'A10')).toBeUndefined();

    tick();
    expect((await kavya.post('/account/two-step/check', { do: 'email', code: await appCode() })).headers.get('location')).toBe('/account/email');
    const form = await (await kavya.get('/account/email')).text();
    expect(form).toContain('You give your second step, because two-step sign-in is on.');
    env.clock.advance(11 * 60_000);
    expect((await kavya.post('/account/email', { email: NEW })).headers.get('location')).toBe('/account/two-step/check?do=email');

    tick();
    expect((await kavya.post('/account/two-step/check', { do: 'email', code: await appCode() })).headers.get('location')).toBe('/account/email');
    expect((await kavya.post('/account/email', { email: NEW })).headers.get('location')).toMatch(/^\/account\/email\/confirm\/[0-9a-f-]{36}$/);
    expect(env.mailer.lastTo(NEW, 'A10')).toBeDefined();
  });

  it('asks for the second step to turn it off, then turns it off and emails A18', async () => {
    env.clock.advance(16 * 60_000);
    const page = await kavya.get('/account/two-step/check?do=off');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Give your second step to turn off two-step sign-in. It counts for this one change.');
    expect((await kavya.get('/account/two-step/check?do=everything')).headers.get('location')).toBe('/account/two-step');

    expect((await kavya.post('/account/two-step/check', { do: 'off', code: notThis(await appCode()) })).status).toBe(422);
    expect((await env.deps.db.select().from(twoStep).where(eq(twoStep.userId, await userId()))).length).toBe(1);
    tick();
    expect((await kavya.post('/account/two-step/check', { do: 'off', code: await appCode() })).headers.get('location')).toBe('/account/two-step?done=off');
    const html = await (await kavya.get('/account/two-step?done=off')).text();
    expect(html).toContain('Two-step sign-in is off. We emailed you to confirm.');
    expect(await env.deps.db.select().from(twoStep).where(eq(twoStep.userId, await userId()))).toEqual([]);
    expect(await env.deps.db.select().from(backupCodes).where(eq(backupCodes.userId, await userId()))).toEqual([]);
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A18')!.subject).toBe('Two-step sign-in is off for your NaiView account');
    expect(await firstStep(new Browser(env))).toBe('/account');
  });
});

describe('a passkey as the second step', () => {
  const phoneKey = new SoftPasskey(ORIGIN);
  const laptopKey = new SoftPasskey(ORIGIN);

  it('turns on once the account has a passkey, which then signs in as both steps', async () => {
    // A fresh hour: the sign-ins above used up most of this email's codes.
    env.clock.advance(61 * 60_000);
    await addPasskey(kavya, phoneKey);
    expect((await kavya.post('/account/two-step/start', { method: 'passkey' })).headers.get('location')).toBe('/account/two-step/codes');
    const html = await (await kavya.get('/account/two-step/codes')).text();
    expect(html).toContain('Use one if you lose your passkey.');
    codes = codesOf(html);
    expect((await kavya.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=on');

    const b = new Browser(env);
    const signed = await json(await b.postJson('/signin/passkey', { response: await passkeyAnswer(b, phoneKey), next: '/account' }));
    expect(signed.next).toBe('/account');
    expect(b.cookies.has('nv_sid')).toBe(true);
  });

  it('offers the passkey at the second step after an email code', async () => {
    const b = new Browser(env);
    expect(await firstStep(b)).toBe('/signin/second-step');
    const html = await (await b.get('/signin/second-step')).text();
    expect(html).toContain('data-passkey="signin" data-options="/signin/passkey/options" data-verify="/signin/passkey"');
    expect(html).toContain('Backup code');
    const signed = await json(await b.postJson('/signin/passkey', { response: await passkeyAnswer(b, phoneKey), next: '/account' }));
    expect(signed.next).toBe('/account');
    expect(b.cookies.has('nv_2step')).toBe(false);
  });

  it('won’t remove the last passkey while it is the second step', async () => {
    const [row] = await env.deps.db.select().from(passkeys).where(eq(passkeys.userId, await userId()));
    expect((await kavya.post(`/account/passkeys/${row!.id}/remove`, {})).headers.get('location')).toBe('/account#passkeys');
    expect(await (await kavya.get('/account')).text()).toContain('Your passkey is your second step. Turn off two-step sign-in, or add another passkey, before you remove this one.');
    expect(await env.deps.db.select().from(passkeys).where(eq(passkeys.userId, await userId()))).toHaveLength(1);
  });

  it('asks the second step before removing another passkey, and a passkey of this account can give it', async () => {
    await addPasskey(kavya, laptopKey);
    const row = (await env.deps.db.select().from(passkeys).where(eq(passkeys.userId, await userId()))).find((k) => k.credentialId === laptopKey.credentialId)!;
    const asked = await kavya.post(`/account/passkeys/${row.id}/remove`, {});
    expect(asked.headers.get('location')).toBe(`/account/two-step/check?do=passkey%3A${row.id}`);
    const page = await (await kavya.get(asked.headers.get('location')!)).text();
    expect(page).toContain('Give your second step to remove this passkey.');
    expect(page).toContain(`data-verify="/account/two-step/passkey?do=passkey%3A${row.id}"`);

    // Someone else's passkey proves nothing about this account.
    const arjun = new Browser(env);
    await arjun.signIn('arjun@saralbooks.example', 'member', 'Arjun Rao');
    const arjunKey = new SoftPasskey(ORIGIN);
    await addPasskey(arjun, arjunKey, 'arjun@saralbooks.example');
    const theirs = await kavya.postJson(`/account/two-step/passkey?do=passkey:${row.id}`, { response: await passkeyAnswer(kavya, arjunKey) });
    expect(theirs.status).toBe(400);
    expect((await json(theirs)).error).toBe('That passkey is on another account. Use one of yours.');

    const done = await kavya.postJson(`/account/two-step/passkey?do=passkey:${row.id}`, { response: await passkeyAnswer(kavya, phoneKey) });
    expect((await json(done)).next).toBe('/account#passkeys');
    expect(await (await kavya.get('/account')).text()).toContain('Passkey removed.');
    expect(await env.deps.db.select().from(passkeys).where(eq(passkeys.userId, await userId()))).toHaveLength(1);
  });

  it('makes new backup codes after the second step; the old ones work until the new ones are saved', async () => {
    expect((await kavya.post('/account/two-step/check', { do: 'codes', code: codes[0]! })).headers.get('location')).toBe('/account/two-step/codes');
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A19')!.text).toContain('You have 9 codes left.');
    const html = await (await kavya.get('/account/two-step/codes')).text();
    expect(html).toContain('Your new backup codes');
    expect(html).toContain('Keep my old codes');
    const fresh = codesOf(html);
    expect(fresh.some((c) => codes.includes(c))).toBe(false);

    const before = new Browser(env);
    await firstStep(before);
    expect((await before.post('/signin/second-step', { code: codes[1]! })).headers.get('location')).toBe('/account');

    expect((await kavya.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=codes');
    expect(await (await kavya.get('/account/two-step?done=codes')).text()).toContain('Your new backup codes are saved. The old ones no longer work.');
    const after = new Browser(env);
    await firstStep(after);
    expect((await after.post('/signin/second-step', { code: codes[2]! })).status).toBe(422);
    expect((await after.post('/signin/second-step', { code: fresh[0]! })).headers.get('location')).toBe('/account');
    expect(await actions('two_step.codes_renewed')).toHaveLength(1);
    codes = fresh;
  });

  it('lets unsaved new codes expire, so a session left open can’t read them later', async () => {
    expect((await kavya.post('/account/two-step/check', { do: 'codes', code: codes[1]! })).headers.get('location')).toBe('/account/two-step/codes');
    env.clock.advance(16 * 60_000);
    expect((await kavya.get('/account/two-step/codes')).headers.get('location')).toBe('/account/two-step');
    expect((await kavya.get('/account/two-step/codes.txt')).status).toBe(404);
    expect((await kavya.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step');
    expect(await actions('two_step.codes_renewed')).toHaveLength(1);
  });
});

describe('“Secure my account”', () => {
  it('keeps two-step sign-in on, so an inbox alone can’t undo it, and A03 says so', async () => {
    const secure = /\/account\/secure\/[^\s)]+/.exec(env.mailer.lastTo(EMAIL, 'A19')!.text)![0];
    const done = await new Browser(env).post(secure, {});
    expect(done.status).toBe(200);
    const html = await done.text();
    expect(html).toContain('We removed 1 passkey.');
    expect(html).toContain('Two-step sign-in stays on. If someone else turned it on, sign in and choose <a href="/signin/recover">Recover your account</a> at the second step.');
    expect((await env.deps.db.select().from(twoStep).where(eq(twoStep.userId, await userId())))[0]!.onAt).not.toBeNull();
    expect(await env.deps.db.select().from(backupCodes).where(eq(backupCodes.userId, await userId()))).not.toEqual([]);
    await deliver();
    const a03 = env.mailer.lastTo(EMAIL, 'A03')!.text;
    expect(a03).toContain('We also removed 1 passkey');
    expect(a03).toContain('Two-step sign-in stays on.');
    expect(await firstStep(new Browser(env))).toBe('/signin/second-step');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});
