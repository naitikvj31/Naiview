/** The staff desk's own site: host routing, Cloudflare Access, onboarding with two passkeys, sign-in and roles (sections 6, 15 and 35; A01, J07). */
import { isNull } from 'drizzle-orm';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inviteMember } from '../../src/modules/staff';
import { staffMembers, staffPasskeys, staffSessions } from '../../src/modules/staff/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, DESK, makeEnv, ORIGIN, type TestEnv } from '../helpers';
import { SoftPasskey } from '../passkey';

const MIN = 60_000;

async function useAccount(b: Browser, email: string, next = '/') {
  return b.post('/signin/account', { email, next });
}

async function addPasskey(b: Browser, link: string, key: SoftPasskey, tweak: (o: never) => unknown = (o) => o) {
  const res = await b.postJson(`${link}/passkey/options`, {});
  expect(res.status).toBe(200);
  const { options } = (await res.json()) as { options: never };
  return b.postJson(`${link}/passkey`, { response: key.create(tweak(options) as never) });
}

async function passkeySignIn(b: Browser, key: SoftPasskey, next = '/', origin?: string) {
  const res = await b.postJson('/signin/passkey/options', {});
  if (res.status !== 200) return res;
  const { options } = (await res.json()) as { options: never };
  return b.postJson('/signin/passkey', { response: key.get(options, origin), next });
}

const json = async (res: Response) => (await res.json()) as { next?: string; error?: string };

describe('two sites, one Worker', () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await makeEnv();
  });
  afterAll(() => env.close());

  it('serves the desk only on its own host, never indexed', async () => {
    const desk = new Browser(env, {}, DESK);
    const page = await desk.get('/signin');
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const html = await page.text();
    expect(html).toContain('Sign in to the Trust desk');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow"');

    const robots = await desk.get('/robots.txt');
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n');
    expect((await desk.get('/products/saral-sales')).status).toBe(404);

    // The public site is untouched: its sign-in is the member one, and it has no desk pages.
    const site = new Browser(env);
    expect(await (await site.get('/signin')).text()).not.toContain('Trust desk');
    expect((await site.get('/onboarding/x')).status).toBe(404);
    expect((await site.get('/')).headers.get('x-robots-tag')).toBeNull();
  });

  it('never gives a team address a member account', async () => {
    const site = new Browser(env);
    for (const as of ['member', 'business']) {
      const res = await site.post('/signin', { email: 'Meera@NaiView.com', as });
      expect(res.status).toBe(422);
      expect(await res.text()).toContain('NaiView team addresses can’t have a member account');
    }
    expect(env.mailer.lastTo('meera@naiview.com', 'A01', 'F01')).toBeUndefined();
  });

  it('refuses a desk form posted from the public site', async () => {
    const desk = new Browser(env, {}, DESK);
    await desk.get('/signin');
    const res = await desk.post('/signin/account', { email: 'meera@naiview.com' }, { headers: { origin: ORIGIN } });
    expect(res.status).toBe(403);
  });
});

describe('staff onboarding and sign-in', () => {
  let env: TestEnv;
  let link: string;
  const meera = new SoftPasskey(DESK);
  const meeraBackup = new SoftPasskey(DESK);
  let b: Browser;

  beforeAll(async () => {
    env = await makeEnv();
    const invite = await inviteMember(env.deps, { email: 'Meera@NaiView.com', name: 'Meera Iyer', roles: ['moderator', 'senior_moderator'], invitedBy: null });
    link = new URL(invite.url).pathname;
    expect(invite.url.startsWith(`${DESK}/onboarding/`)).toBe(true);
    b = new Browser(env, {}, DESK);
  });
  afterAll(() => env.close());

  it('invites only company addresses', async () => {
    await expect(inviteMember(env.deps, { email: 'meera@gmail.com', name: 'Meera', roles: ['moderator'], invitedBy: null })).rejects.toThrow(/@naiview.com/);
    await expect(inviteMember(env.deps, { email: 'x@naiview.com.evil.example', name: 'X', roles: ['moderator'], invitedBy: null })).rejects.toThrow();
  });

  it('refuses personal and lookalike addresses on the account step', async () => {
    for (const email of ['meera@gmail.com', 'meera@evilnaiview.com', 'meera@naiview.com.evil.example']) {
      const res = await useAccount(new Browser(env, {}, DESK), email);
      expect(res.status).toBe(400);
      expect(await res.text()).toContain('Use your @naiview.com account. Personal addresses are refused.');
    }
  });

  it('ignores a company-account cookie it did not sign', async () => {
    const forged = new Browser(env, {}, DESK);
    forged.cookies.set('nv_desk_dev_id', 'meera@naiview.com|AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(await (await forged.get('/signin')).text()).toContain('Sign in to the Trust desk');
  });

  it('tells someone without an account to ask for an invitation', async () => {
    const other = new Browser(env, {}, DESK);
    await useAccount(other, 'ravi@naiview.com');
    expect(await (await other.get('/signin')).text()).toContain('There’s no staff account for ravi@naiview.com');
  });

  it('asks for the company account first, then sends the person back to the invitation', async () => {
    const page = await b.get(link);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(`name="next" value="${link}"`);
    const res = await useAccount(b, 'meera@naiview.com', link);
    expect(res.headers.get('location')).toBe(link);
  });

  it('shows the invitation only to the invited account', async () => {
    const other = new Browser(env, {}, DESK);
    await useAccount(other, 'ravi@naiview.com', link);
    const res = await other.get(link);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('This invitation is for someone else');
    expect((await other.postJson(`${link}/passkey/options`, {})).status).toBe(403);

    const page = await b.get(link);
    const html = await page.text();
    expect(html).toContain('Welcome, Meera Iyer');
    expect(html).toContain('Moderator, Senior moderator');
    expect(html).toContain('Add a passkey');
    expect(html).toContain('Staff accounts need two.');
  });

  it('refuses a passkey without a fingerprint or PIN, or made for another site', async () => {
    const lazy = await addPasskey(b, link, new SoftPasskey(DESK, { verified: false }));
    expect(lazy.status).toBe(400);
    const phished = new SoftPasskey(ORIGIN);
    const wrong = await addPasskey(b, link, phished);
    expect(wrong.status).toBe(400);
    expect((await json(wrong)).error).toMatch(/could not be checked/);
  });

  it('uses each challenge once', async () => {
    const res = await b.postJson(`${link}/passkey/options`, {});
    const { options } = (await res.json()) as { options: never };
    const challenge = b.cookies.get('nv_desk_ch')!;
    expect((await b.postJson(`${link}/passkey`, { response: new SoftPasskey(DESK).create(options) })).status).toBe(200);
    // The browser drops the challenge cookie; someone replaying it gets nothing.
    expect(b.cookies.has('nv_desk_ch')).toBe(false);
    b.cookies.set('nv_desk_ch', challenge);
    const again = await b.postJson(`${link}/passkey`, { response: new SoftPasskey(DESK).create(options) });
    expect(again.status).toBe(400);
    expect((await json(again)).error).toBe('That took too long. Try again.');
    // Leave the account as it was: no passkeys yet.
    await env.deps.db.delete(staffPasskeys);
  });

  it('activates the account after the second passkey and closes the link', async () => {
    const one = await addPasskey(b, link, meera);
    expect(one.status).toBe(200);
    expect((await json(one)).next).toBe(link);
    const page = await (await b.get(link)).text();
    expect(page).toContain('Passkey 1, added');
    expect(page).toContain('Add your second passkey');
    expect(page).toContain('1 more to go');

    // The same device can't count twice, even if the browser's own check is skipped.
    const twice = await addPasskey(b, link, meera, (o: { excludeCredentials?: unknown[] }) => ({ ...o, excludeCredentials: [] }) as never);
    expect(twice.status).toBe(400);
    expect((await json(twice)).error).toBe('That passkey is already set up. Use another device.');

    const two = await addPasskey(b, link, meeraBackup);
    expect((await json(two)).next).toBe('/signin?welcome=1');
    const [m] = await env.deps.db.select().from(staffMembers);
    expect(m!.state).toBe('active');

    const gone = await b.get(link);
    expect(gone.status).toBe(404);
    expect(await gone.text()).toContain('This invitation link has been used or has expired');
    expect(await (await b.get('/signin?welcome=1')).text()).toContain('Your two passkeys are saved.');
  });

  it('sends people without a session to sign in', async () => {
    const res = await b.get('/');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/signin?next=%2F');
  });

  it('refuses a passkey that is not on the account, or answers for another site', async () => {
    const stranger = await passkeySignIn(b, new SoftPasskey(DESK));
    expect((await json(stranger)).error).toBe('That passkey isn’t on this account.');
    const phished = await passkeySignIn(b, meera, '/', ORIGIN);
    expect(phished.status).toBe(400);
    expect(b.cookies.has('nv_desk')).toBe(false);
  });

  it('signs in with either passkey, then asks for a role', async () => {
    const res = await passkeySignIn(b, meeraBackup, '/reviews');
    expect(res.status).toBe(200);
    expect((await json(res)).next).toBe('/signin/role?next=%2Freviews');
    expect(b.cookies.get('nv_desk')).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const home = await b.get('/');
    expect(home.headers.get('location')).toBe('/signin/role?next=%2F');

    const page = await (await b.get('/signin/role')).text();
    expect(page).toContain('Pick a role for this session');
    expect(page).toContain('value="senior_moderator"');
    expect(page).not.toContain('value="admin"');

    const notHers = await b.post('/signin/role', { role: 'admin', next: '/' });
    expect(notHers.status).toBe(400);
    expect(await notHers.text()).toContain('Pick one of your roles.');

    const picked = await b.post('/signin/role', { role: 'senior_moderator', next: '/' });
    expect(picked.headers.get('location')).toBe('/');
    expect((await b.get('/')).headers.get('location')).toBe('/reviews');
  });

  it('ends the session when the company account changes', async () => {
    const sid = b.cookies.get('nv_desk')!;
    const other = new Browser(env, {}, DESK);
    await useAccount(other, 'ravi@naiview.com');
    other.cookies.set('nv_desk', sid);
    expect((await other.get('/')).headers.get('location')).toBe('/signin?next=%2F');
    // Ended for good, even for Meera.
    expect((await b.get('/')).headers.get('location')).toBe('/signin?next=%2F');
  });

  it('ends the session after 30 idle minutes', async () => {
    await passkeySignIn(b, meera);
    await b.post('/signin/role', { role: 'moderator', next: '/' });
    env.clock.advance(29 * MIN);
    expect((await b.get('/')).headers.get('location')).toBe('/reviews');
    env.clock.advance(31 * MIN);
    expect((await b.get('/')).headers.get('location')).toBe('/signin?next=%2F');
  });

  it('signs out', async () => {
    await passkeySignIn(b, meera);
    await b.post('/signin/role', { role: 'moderator', next: '/' });
    expect((await b.get('/')).headers.get('location')).toBe('/reviews');
    const out = await b.post('/signout', {});
    expect(out.headers.get('location')).toBe('/signin');
    expect(await env.deps.db.select().from(staffSessions).where(isNull(staffSessions.revokedAt))).toHaveLength(0);
  });

  it('pauses passkey sign-in after 10 tries in 15 minutes', async () => {
    for (let i = 0; i < 9; i++) await passkeySignIn(b, new SoftPasskey(DESK));
    const blocked = await passkeySignIn(b, meera);
    expect((await json(blocked)).error).toBe('Too many tries. Wait 15 minutes, then try again.');
    env.clock.advance(16 * MIN);
    expect((await passkeySignIn(b, meera)).status).toBe(200);
  });

  it('records every step in the audit trail', async () => {
    const actions = (await env.deps.db.select().from(auditLog)).map((r) => r.action).filter((a) => a.startsWith('staff.'));
    expect(actions).toEqual(expect.arrayContaining(['staff.invited', 'staff.passkey_added', 'staff.signed_in', 'staff.role_picked']));
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('closes an unused invitation after 5 days', async () => {
    const invite = await inviteMember(env.deps, { email: 'arjun@naiview.com', name: 'Arjun Rao', roles: ['support'], invitedBy: null });
    const path = new URL(invite.url).pathname;
    const arjun = new Browser(env, {}, DESK);
    await useAccount(arjun, 'arjun@naiview.com', path);
    expect((await arjun.get(path)).status).toBe(200);
    env.clock.advance(5 * 1440 * MIN + MIN);
    expect((await arjun.get(path)).status).toBe(404);
  });
});

describe('production, behind Cloudflare Access', () => {
  const TEAM = 'naiview-test.cloudflareaccess.com';
  const AUD = 'a'.repeat(64);
  let env: TestEnv;
  let sign: (claims: Record<string, unknown>, opts?: { aud?: string; iss?: string; exp?: string; foreign?: boolean }) => Promise<string>;

  beforeAll(async () => {
    env = await makeEnv({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD });
    const real = await generateKeyPair('RS256');
    const foreign = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(real.publicKey)), kid: 'k1', alg: 'RS256' };
    Object.assign(env.deps, { accessKeys: createLocalJWKSet({ keys: [jwk] }) });
    sign = (claims, o = {}) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(o.iss ?? `https://${TEAM}`)
        .setAudience(o.aud ?? AUD)
        .setIssuedAt()
        .setExpirationTime(o.exp ?? '1h')
        .sign(o.foreign ? foreign.privateKey : real.privateKey);
  });
  afterAll(() => env.close());

  it('turns away every request Access did not sign', async () => {
    const cases = [
      undefined,
      await sign({ email: 'meera@naiview.com' }, { foreign: true }),
      await sign({ email: 'meera@naiview.com' }, { aud: 'b'.repeat(64) }),
      await sign({ email: 'meera@naiview.com' }, { iss: 'https://evil.cloudflareaccess.com' }),
      await sign({ email: 'meera@naiview.com' }, { exp: '-1m' }),
    ];
    for (const token of cases) {
      const res = await new Browser(env, token ? { 'cf-access-jwt-assertion': token } : {}, DESK).get('/signin');
      expect(res.status).toBe(403);
      expect(await res.text()).toBe('This desk opens only through Cloudflare Access.');
    }
    // The public site doesn't go through Access.
    expect((await new Browser(env).get('/')).status).toBe(200);
  });

  it('takes the company account from Access and has no stand-in step', async () => {
    const token = await sign({ email: 'Ravi@NaiView.com' });
    const ravi = new Browser(env, { 'cf-access-jwt-assertion': token }, DESK);
    const html = await (await ravi.get('/signin')).text();
    expect(html).toContain('There’s no staff account for ravi@naiview.com');
    expect(html).not.toContain('Use another account');
    expect((await ravi.post('/signin/account', { email: 'meera@naiview.com' })).status).toBe(404);
  });
});
