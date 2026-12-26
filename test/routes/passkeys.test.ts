/** Member passkeys (P05): add one after an email code, sign in with it, remove it, and lose them all on "Secure my account". */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { accountExport } from '../../src/modules/identity';
import { verifyAuditChain } from '../../src/platform/store';
import { passkeys, users } from '../../src/modules/identity/tables';
import { Browser, makeEnv, ORIGIN, type TestEnv } from '../helpers';
import { SoftPasskey } from '../passkey';

const EMAIL = 'meera@kirantraders.example';
let env: TestEnv;
let meera: Browser;
const phone = new SoftPasskey(ORIGIN);

beforeAll(async () => {
  env = await makeEnv();
  meera = new Browser(env);
  await meera.signIn(EMAIL, 'member', 'Meera Iyer');
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const json = async (res: Response) => (await res.json()) as { next?: string; error?: string; options?: never };
const user = async () => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', EMAIL))))[0]!;
const cookiesOf = (b: Browser) => [...b.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
const keysOf = async () => env.deps.db.select().from(passkeys).where(eq(passkeys.userId, (await user()).id));

/** Up to the email code: returns the confirm page's path. */
async function startAdding(b: Browser, key: SoftPasskey, tweak: (o: Record<string, unknown>) => unknown = (o) => o) {
  const res = await b.postJson('/account/passkeys/options', {});
  expect(res.status).toBe(200);
  const { options } = await json(res);
  return b.postJson('/account/passkeys', { response: key.create(tweak(options as never) as never) });
}

async function addPasskey(b: Browser, key: SoftPasskey) {
  const to = (await json(await startAdding(b, key))).next!;
  const code = /\b(\d{6})\b/.exec(env.mailer.lastTo(EMAIL, 'A23')!.text)![1]!;
  return b.post(to, { code });
}

async function signInWith(b: Browser, key: SoftPasskey, opts: { next?: string; origin?: string } = {}) {
  const { options } = await json(await b.postJson('/signin/passkey/options', {}));
  return b.postJson('/signin/passkey', { response: key.get(options as never, opts.origin), next: opts.next ?? '/account' });
}

describe('adding a passkey', () => {
  it('shows on the account page with its own token, never cached', async () => {
    const page = await meera.get('/account');
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    const html = await page.text();
    expect(html).toContain('id="passkeys"');
    expect(html).toContain('None. A passkey lets you sign in with your fingerprint, face or screen lock');
    expect(html).toContain('data-passkey="register" data-options="/account/passkeys/options" data-verify="/account/passkeys"');
    expect(html).toMatch(/data-csrf="[A-Za-z0-9_-]{43}"/);
    expect(html).toContain('/assets/passkey.js?v=');
  });

  it('offers only a passkey that checks the person, for this site', async () => {
    const { options } = await json(await meera.postJson('/account/passkeys/options', {}));
    const o = options as unknown as { rp: { id: string }; authenticatorSelection: { residentKey: string; userVerification: string }; attestation: string };
    expect(o.rp.id).toBe('localhost');
    expect(o.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
    expect(o.attestation).toBe('none');
  });

  it('refuses a passkey without a fingerprint, face or PIN check, or made for another site', async () => {
    const noCheck = await startAdding(meera, new SoftPasskey(ORIGIN, { verified: false }));
    expect(noCheck.status).toBe(400);
    expect((await json(noCheck)).error).toBe('That passkey could not be checked. Try again.');
    const elsewhere = await startAdding(meera, new SoftPasskey('http://evil.example'));
    expect(elsewhere.status).toBe(400);
    expect(await keysOf()).toEqual([]);
  });

  it('waits for an email code, then saves it and emails A15', async () => {
    const res = await startAdding(meera, phone);
    expect(res.status).toBe(200);
    const to = (await json(res)).next!;
    expect(to).toMatch(/^\/account\/passkeys\/confirm\/[0-9a-f-]{36}$/);
    expect(await keysOf()).toEqual([]);
    const mail = env.mailer.lastTo(EMAIL, 'A23')!;
    expect(mail.subject).toMatch(/^\d{6} is your code to add a passkey$/);
    const page = await (await meera.get(to)).text();
    expect(page).toContain('Add a passkey');
    expect(page).toContain('Made on Chrome on Mac.');
    expect((await meera.post(to, { code: '000000' })).status).toBe(422);
    expect(await keysOf()).toEqual([]);

    const done = await meera.post(to, { code: /\b(\d{6})\b/.exec(mail.text)![1]! });
    expect(done.headers.get('location')).toBe('/account#passkeys');
    const account = await (await meera.get('/account')).text();
    expect(account).toContain('Passkey added. Sign in with it or with an email code.');
    expect(account).toContain('Chrome on Mac');
    expect(account).toContain('Not yet');
    const [row] = await keysOf();
    expect(row!.credentialId).toBe(phone.credentialId);
    expect(row!.publicKey).not.toBe('');
    await deliver();
    const told = env.mailer.lastTo(EMAIL, 'A15')!;
    expect(told.subject).toBe('A passkey was added to your NaiView account');
    expect(told.text).toContain('Chrome on Mac');
    expect(told.text).toMatch(/\/account\/secure\//);
  });

  it('won’t take the same passkey twice', async () => {
    const res = await startAdding(meera, phone, (o) => ({ ...o, excludeCredentials: [] }));
    expect(res.status).toBe(400);
    expect((await json(res)).error).toBe('That passkey is already set up. Use another device.');
  });

  it('needs a signed-in person, the right site and a token', async () => {
    const stranger = new Browser(env);
    const res = await stranger.postJson('/account/passkeys/options', {});
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/signin/);
    const forged = await env.app.request(`${ORIGIN}/account/passkeys/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: cookiesOf(meera) },
      body: '{}',
    });
    expect(forged.status).toBe(403);
    const crossSite = await env.app.request(`${ORIGIN}/account/passkeys/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://evil.example', 'x-csrf-token': meera.cookies.get('nv_csrf')!, cookie: cookiesOf(meera) },
      body: '{}',
    });
    expect(crossSite.status).toBe(403);
  });
});

describe('signing in with a passkey', () => {
  it('has its own page, linked from code and password sign-in', async () => {
    const b = new Browser(env);
    expect(await (await b.get('/signin')).text()).toContain('href="/signin/passkey?as=member"');
    expect(await (await b.get('/signin/password')).text()).toContain('href="/signin/passkey?as=member"');
    const page = await b.get('/signin/passkey?next=%2Fproducts');
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    const html = await page.text();
    expect(html).toContain('Sign in with a passkey');
    expect(html).toContain('data-passkey="signin" data-options="/signin/passkey/options" data-verify="/signin/passkey"');
    expect(html).toContain('noindex');
    expect(html).toContain('/assets/passkey.js?v=');
    // Only the pages with a passkey button pay for its script.
    for (const path of ['/signin', '/signin/password', '/', '/products/patang-crm/reviews']) expect(await (await b.get(path)).text(), path).not.toContain('passkey.js');
  });

  it('lets the device pick the passkey, then signs in and goes on', async () => {
    const b = new Browser(env);
    const { options } = await json(await b.postJson('/signin/passkey/options', {}));
    expect((options as unknown as { allowCredentials?: unknown[] }).allowCredentials ?? []).toEqual([]);
    const res = await b.postJson('/signin/passkey', { response: phone.get(options as never), next: '/account/reviews' });
    expect(res.status).toBe(200);
    expect((await json(res)).next).toBe('/account/reviews');
    const account = await b.get('/account');
    expect(account.status).toBe(200);
    expect(await account.text()).toContain('Signed in with a passkey');
    const [row] = await keysOf();
    expect(row!.lastUsedAt).not.toBeNull();
    expect(await (await meera.get('/account')).text()).not.toContain('Not yet');
  });

  it('never sends someone to another site', async () => {
    const res = await signInWith(new Browser(env), phone, { next: 'https://evil.example/' });
    expect((await json(res)).next).toBe('/account');
  });

  it('refuses another site’s answer, a used challenge and an unknown passkey', async () => {
    const b = new Browser(env);
    const wrongSite = await signInWith(b, phone, { origin: 'http://evil.example' });
    expect(wrongSite.status).toBe(400);
    expect((await json(wrongSite)).error).toBe('That passkey could not be checked. Try again.');

    const { options } = await json(await b.postJson('/signin/passkey/options', {}));
    const answer = phone.get(options as never);
    const used = b.cookies.get('nv_pk')!;
    expect(used).toMatch(/^[0-9a-f-]{36}$/);
    expect((await b.postJson('/signin/passkey', { response: answer })).status).toBe(200);
    const again = new Browser(env);
    again.cookies.set('nv_pk', used);
    const replay = await again.postJson('/signin/passkey', { response: answer });
    expect(replay.status).toBe(400);

    const unknown = await signInWith(new Browser(env), new SoftPasskey(ORIGIN));
    expect(unknown.status).toBe(400);
    expect((await json(unknown)).error).toContain('That passkey isn’t on a NaiView account.');
  });

  it('refuses without the challenge cookie', async () => {
    const b = new Browser(env);
    const { options } = await json(await b.postJson('/signin/passkey/options', {}));
    b.cookies.delete('nv_pk');
    const res = await b.postJson('/signin/passkey', { response: phone.get(options as never) });
    expect(res.status).toBe(400);
    expect((await json(res)).error).toBe('That took too long. Try again.');
  });
});

describe('removing passkeys', () => {
  it('removes one, emails A16, and it no longer signs in', async () => {
    const laptop = new SoftPasskey(ORIGIN);
    expect((await addPasskey(meera, laptop)).headers.get('location')).toBe('/account#passkeys');
    expect(await keysOf()).toHaveLength(2);
    const row = (await keysOf()).find((k) => k.credentialId === laptop.credentialId)!;
    const other = new Browser(env);
    await other.signIn('arjun@saralbooks.example', 'member', 'Arjun Rao');
    await other.post(`/account/passkeys/${row.id}/remove`, {});
    expect(await keysOf()).toHaveLength(2);

    const done = await meera.post(`/account/passkeys/${row.id}/remove`, {});
    expect(done.headers.get('location')).toBe('/account#passkeys');
    expect(await (await meera.get('/account')).text()).toContain('Passkey removed.');
    expect(await keysOf()).toHaveLength(1);
    await deliver();
    expect(env.mailer.lastTo(EMAIL, 'A16')!.subject).toBe('A passkey was removed from your NaiView account');
    expect((await signInWith(new Browser(env), laptop)).status).toBe(400);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('are in the data download, without the key itself', async () => {
    const data = (await accountExport(env.deps, (await user()).id))!;
    expect(data.passkeys).toEqual([{ madeOn: 'Chrome on Mac', added: expect.any(String), lastUsed: expect.any(String) }]);
    expect(JSON.stringify(data)).not.toContain(phone.credentialId);
  });

  it('“Secure my account” removes the password and every passkey', async () => {
    const secure = /\/account\/secure\/[^\s)]+/.exec(env.mailer.lastTo(EMAIL, 'A16')!.text)![0];
    const done = await new Browser(env).post(secure, {});
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('1 passkey');
    expect(await keysOf()).toEqual([]);
    expect((await user()).passwordHash).toBeNull();
    const told = env.mailer.lastTo(EMAIL, 'A03')!;
    expect(told.text).toContain('We also removed 1 passkey, in case someone else added them.');
    expect((await signInWith(new Browser(env), phone)).status).toBe(400);
  });
});
