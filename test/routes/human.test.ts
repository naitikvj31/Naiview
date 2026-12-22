/** Sign-in asks "are you a person" only under pressure (section 15), and everyone else never sees it. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rateLimits } from '../../src/platform/db/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
const checked: { token: string; ip: string }[] = [];
beforeAll(async () => {
  env = await makeEnv();
  env.deps.human = {
    siteKey: '1x00000000000000000000AA',
    async verify(token, ip) {
      checked.push({ token, ip });
      return token === 'passed';
    },
  };
});
afterAll(() => env.close());

let n = 0;
const ask = (b: Browser, extra: Record<string, string> = {}) => b.post('/signin', { email: `person${n++}@kirantraders.example`, as: 'member', ...extra });
const csp = (res: Response) => res.headers.get('content-security-policy') ?? '';

describe('the person check on sign-in', () => {
  it('stays out of the way for the first 5 tries from a network', async () => {
    const b = new Browser(env);
    for (let i = 0; i < 5; i++) {
      const res = await ask(b);
      expect(res.status).toBe(303);
      expect(csp(res)).not.toContain('challenges.cloudflare.com');
    }
    expect(csp(await b.get('/signin'))).not.toContain('challenges.cloudflare.com');
    expect(checked).toHaveLength(0);
  });

  it('asks on the 6th, sends nothing until it passes, and lets Cloudflare in only on that page', async () => {
    const b = new Browser(env);
    for (let i = 0; i < 5; i++) await ask(b);
    const before = env.mailer.sent.length;

    const asked = await ask(b);
    expect(asked.status).toBe(422);
    const html = await asked.text();
    expect(html).toContain('so we check you’re a person first');
    expect(html).toContain('data-sitekey="1x00000000000000000000AA"');
    expect(html).toContain('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async="" defer="">');
    expect(html).not.toContain('The check didn’t pass');
    expect(csp(asked)).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(csp(asked)).toContain('frame-src https://challenges.cloudflare.com');

    const failed = await ask(b, { 'cf-turnstile-response': 'made-up' });
    expect(failed.status).toBe(422);
    expect(await failed.text()).toContain('The check didn’t pass. Try it again, then send.');
    expect(checked.at(-1)).toEqual({ token: 'made-up', ip: b.ip });
    expect(env.mailer.sent.length).toBe(before);

    const passed = await ask(b, { 'cf-turnstile-response': 'passed' });
    expect(passed.status).toBe(303);
    expect(passed.headers.get('location')).toBe('/signin/code');
    expect(env.mailer.sent.length).toBe(before + 1);
  });

  it('checks the email first, so a typo is not met with a puzzle', async () => {
    const b = new Browser(env);
    for (let i = 0; i < 6; i++) await ask(b);
    const res = await b.post('/signin', { email: 'not-an-email', as: 'member' });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Check the email address');
    expect(html).not.toContain('cf-turnstile');
  });

  it('asks everyone when the whole site is flooded, then lets go when it calms', async () => {
    const now = env.clock.now.getTime();
    await env.deps.db
      .insert(rateLimits)
      .values({ key: 'human:signin:all', windowStart: new Date(Math.floor(now / 600_000) * 600_000), count: 300 })
      .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count: 300 } });
    const fresh = new Browser(env);
    const res = await ask(fresh);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('cf-turnstile');

    env.clock.advance(61 * 60_000);
    expect((await ask(fresh)).status).toBe(303);
  });

  it('is off without keys, whatever the counts', async () => {
    const human = env.deps.human;
    env.deps.human = undefined;
    try {
      const b = new Browser(env);
      for (let i = 0; i < 8; i++) expect((await ask(b)).status).toBe(303);
    } finally {
      env.deps.human = human;
    }
  });
});
