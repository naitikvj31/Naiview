/** Security checkup on the account page (P05): only facts we hold, and the next thing to do. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../../src/modules/identity/tables';
import { hashPassword } from '../../src/platform/password';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const KAVYA = 'kavya@ankurtextiles.example';
let env: TestEnv;
let kavya: Browser;

beforeAll(async () => {
  env = await makeEnv();
  kavya = new Browser(env);
  await kavya.signIn(KAVYA, 'member', 'Kavya Nair');
});
afterAll(() => env.close());

const checkup = async (b: Browser) => {
  const html = await (await b.get('/account')).text();
  return /<section[^>]*aria-label="Security checkup"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
};

describe('security checkup (P05)', () => {
  it('says what protects the account, and suggests a passkey', async () => {
    const card = await checkup(kavya);
    expect(card).toContain('Your email is confirmed.');
    expect(card).toContain('No passkey yet. <a href="#passkeys">Add one</a>');
    expect(card).toContain('No password, so there is none to steal.');
    expect(card).toContain('Signed in on this device only.');
    expect(card).toContain('To do: ');
  });

  it('notices a password and a second device', async () => {
    await env.deps.db.update(users).set({ passwordHash: await hashPassword('a long and careful passphrase'), passwordSetAt: env.deps.now() }).where(eq(users.emailHash, await env.deps.keys.hash('email', KAVYA)));
    const phone = new Browser(env);
    await phone.signIn(KAVYA, 'member');
    const card = await checkup(kavya);
    expect(card).toContain('Password set on ');
    expect(card).toContain('Signed in on 2 devices. <a href="#devices">Check they’re all yours</a>.');
  });
});
