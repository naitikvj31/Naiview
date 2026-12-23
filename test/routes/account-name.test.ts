/** Changing your name and how it shows on reviews (K05), with the same rules as at sign-up. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../../src/modules/identity/tables';
import { auditLog } from '../../src/platform/db/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const EMAIL = 'tara@lotusretail.example';
let env: TestEnv;
let b: Browser;

const me = async () => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', EMAIL))))[0]!;

beforeAll(async () => {
  env = await makeEnv();
  b = new Browser(env);
  await b.signIn(EMAIL, 'member', 'Tara Bose');
});
afterAll(() => env.close());

describe('changing your name', () => {
  it('is linked from the account page and starts from the current name', async () => {
    expect(await (await b.get('/account')).text()).toContain('href="/account/name"');
    const html = await (await b.get('/account/name')).text();
    expect(html).toContain('value="Tara Bose"');
    expect(html).toContain('Reviews you already sent keep the name they went out with.');
  });

  it('checks the name as at sign-up, and records only that it changed', async () => {
    const bad = await b.post('/account/name', { name: 'X', display: 'full' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Your name needs at least 2 letters.');
    const res = await b.post('/account/name', { name: '  Tara   Bose Sen ', display: 'full' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/account');
    expect(await (await b.get('/account')).text()).toContain('Saved. New reviews use this name; reviews you already sent keep theirs.');
    const u = await me();
    expect(u.displayName).toBe('Tara Bose Sen');
    expect(u.displayStyle).toBe('full');
    const [log] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'account.name_changed'));
    expect(log!.detail).toEqual({ nameChanged: true, style: 'full' });
    expect(JSON.stringify(log)).not.toContain('Sen');
    await b.post('/account/name', { name: 'Tara Bose Sen', display: 'full' });
    expect(await (await b.get('/account')).text()).toContain('Nothing changed.');
  });

  it('allows 5 changes a day', async () => {
    for (const style of ['initials', 'first_initial', 'initials', 'full']) expect((await b.post('/account/name', { name: 'Tara Bose Sen', display: style })).status).toBe(303);
    const over = await b.post('/account/name', { name: 'Tara Sen', display: 'full' });
    expect(over.status).toBe(429);
    expect(await over.text()).toContain('You can change your name 5 times a day.');
  });
});
