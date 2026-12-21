/** Ways people try to break or misuse the site: odd addresses, code guessing, and locking someone else out (sections 15 and 28). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginCodes } from '../../src/modules/identity/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

/** Someone on their own network: rate limits group addresses by /24. */
let net = 1;
const visitor = () => new Browser(env, { 'cf-connecting-ip': `198.51.${net++}.7` });

const codeFor = (email: string) => /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A01', 'F01')?.text ?? '')?.[1] ?? '';
async function ask(b: Browser, email: string) {
  await b.get('/signin');
  return b.post('/signin', { email, as: 'member' });
}
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
const signedIn = (b: Browser) => b.cookies.has('nv_sid');

describe('odd addresses', () => {
  it('never redirects off the site', async () => {
    for (const path of ['//evil.example/', '///evil.example/', '//evil.example//', '/%5C/evil.example/']) {
      const res = await env.app.request(`http://localhost${path}`);
      const to = res.headers.get('location');
      if (to) expect(new URL(to, 'http://localhost').host, path).toBe('localhost');
      expect(to ?? '').not.toMatch(/^\/\//);
    }
  });

  it('refuses a NUL byte instead of failing', async () => {
    for (const path of ['/search?q=a%00b', '/products/a%00b/reviews', '/go/lnk%00x']) {
      expect((await env.app.request(`http://localhost${path}`)).status, path).toBe(400);
    }
    expect((await visitor().post('/signin', { email: 'a\0b@x.example', as: 'member' })).status).not.toBe(500);
  });
});

describe('guessing codes', () => {
  it('compares at most 5 guesses, even when they arrive together', async () => {
    const b = visitor();
    await ask(b, 'guess@ankurtextiles.example');
    const code = codeFor('guess@ankurtextiles.example');
    await Promise.all(Array.from({ length: 12 }, () => b.post('/signin/code', { code: wrong(code) })));
    const rows = await env.deps.db.select().from(loginCodes);
    expect(Math.max(...rows.map((r) => r.attempts))).toBe(5);
    await b.post('/signin/code', { code });
    expect(signedIn(b)).toBe(false);
  });

  it('still takes the right code on the fifth try', async () => {
    const b = visitor();
    await ask(b, 'fifth@ankurtextiles.example');
    const code = codeFor('fifth@ankurtextiles.example');
    for (let i = 0; i < 4; i++) await b.post('/signin/code', { code: wrong(code) });
    await b.post('/signin/code', { code });
    expect(signedIn(b)).toBe(true);
  });
});

describe('a stranger who knows your email', () => {
  const email = 'target@ankurtextiles.example';

  it('can’t cancel your code, use up your codes or pause your sign-in', async () => {
    const owner = visitor();
    await ask(owner, email);
    const mine = codeFor(email);

    const stranger = visitor();
    for (let i = 0; i < 5; i++) expect((await ask(stranger, email)).status).toBe(303);
    expect((await ask(stranger, email)).status).toBe(429);
    for (let i = 0; i < 5; i++) await stranger.post('/signin/code', { code: wrong(codeFor(email)) });
    expect((await ask(stranger, email)).status).toBe(422);

    await owner.post('/signin/code', { code: mine });
    expect(signedIn(owner)).toBe(true);
  });

  it('pauses sign-in everywhere once many networks have guessed', async () => {
    const victim = 'many@ankurtextiles.example';
    for (let n = 0; n < 5; n++) {
      const b = visitor();
      if ((await ask(b, victim)).status !== 303) break;
      for (let i = 0; i < 5; i++) await b.post('/signin/code', { code: wrong(codeFor(victim)) });
    }
    const fresh = await ask(visitor(), victim);
    expect(fresh.status).toBe(422);
    expect(await fresh.text()).toContain('sign-in is paused for 15 minutes');
  });

  it('can’t flood your inbox', async () => {
    const inbox = 'flood@ankurtextiles.example';
    let sent = 0;
    for (let n = 0; n < 5; n++) {
      const b = visitor();
      for (let i = 0; i < 5; i++) if ((await ask(b, inbox)).status === 303) sent++;
    }
    expect(sent).toBe(15);
  });
});
