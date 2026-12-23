/** Changing the account's email (A09 to A12): a code to the new address, a wait, a cancel link to the old one. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { personFor, secureAccount } from '../../src/modules/identity/service';
import { emailChanges, sessions, users } from '../../src/modules/identity/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const HOUR = 3_600_000;
const OLD = 'meera@kirantraders.example';
const NEW = 'meera.iyer@brightdesk.example';
let env: TestEnv;
let meera: Browser;

beforeAll(async () => {
  env = await makeEnv();
  meera = new Browser(env);
  await meera.signIn(OLD, 'member', 'Meera Iyer');
  // A second sign-in from the same browser: no longer a new device, so the shorter wait applies.
  await meera.post('/signout', {});
  await meera.signIn(OLD);
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const byEmail = async (email: string) => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0];
const codeIn = (to: string, id: string) => /\b(\d{6})\b/.exec(env.mailer.lastTo(to, id)?.text ?? '')?.[1] ?? '';
const cancelLink = (to: string) => /\/account\/email\/cancel\/[0-9a-f-]{36}\.[0-9a-f]{32}/.exec(env.mailer.lastTo(to, 'A09')?.text ?? '')?.[0] ?? '';

/** Asks for a move and enters the new address's code. Returns where the confirm step sent the browser. */
async function ask(b: Browser, to: string): Promise<Response> {
  const sent = await b.post('/account/email', { email: to });
  expect(sent.status, await sent.clone().text()).toBe(303);
  const confirm = sent.headers.get('location')!;
  expect(confirm).toMatch(/^\/account\/email\/confirm\/[0-9a-f-]{36}$/);
  return b.post(confirm, { code: codeIn(to, 'A10') });
}

describe('asking for a new email', () => {
  it('shows on the account page, privately', async () => {
    const account = await (await meera.get('/account')).text();
    expect(account).toContain('id="email"');
    expect(account).toContain('href="/account/email"');
    const page = await meera.get('/account/email');
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    const html = await page.text();
    expect(html).toContain('Change your email');
    expect(html).toContain('The move waits 72 hours, or 96');
  });

  it('refuses an empty, broken, unchanged or team address', async () => {
    for (const [email, message] of [
      ['', 'Enter your email address.'],
      ['meera@', 'Check the email address.'],
      [OLD.toUpperCase(), 'That’s already your email.'],
      ['meera@naiview.com', 'NaiView team addresses can’t have a member account'],
    ] as const) {
      const res = await meera.post('/account/email', { email });
      expect(res.status, email).toBe(422);
      expect(await res.text(), email).toContain(message);
    }
    expect(env.mailer.lastTo('meera@naiview.com', 'A10')).toBeUndefined();
  });

  it('changes nothing until the new address’s code comes back', async () => {
    const sent = await meera.post('/account/email', { email: NEW });
    const confirm = sent.headers.get('location')!;
    const mail = env.mailer.lastTo(NEW, 'A10')!;
    expect(mail.subject).toMatch(/^\d{6} is your code to confirm this email$/);
    const page = await (await meera.get(confirm)).text();
    expect(page).toContain('Change your email');
    expect(page).toMatch(/m\*+@brightdesk\.example/);
    expect((await meera.post(confirm, { code: '000000' })).status).toBe(422);
    expect(await env.deps.db.select().from(emailChanges)).toHaveLength(0);
    expect((await byEmail(OLD))?.displayName).toBe('Meera Iyer');
  });
});

describe('the wait', () => {
  it('opens after the code, tells the old address and shows on the account page', async () => {
    const done = await ask(meera, NEW);
    expect(done.status).toBe(303);
    expect(done.headers.get('location')).toBe('/account#email');
    const [row] = await env.deps.db.select().from(emailChanges);
    expect(row!.dueAt.getTime() - row!.createdAt.getTime()).toBe(72 * HOUR);
    await deliver();
    const told = env.mailer.lastTo(OLD, 'A09')!;
    expect(told.subject).toBe('Your NaiView email is about to change');
    expect(told.text).toContain('me•••@brightdesk.example');
    expect(cancelLink(OLD)).not.toBe('');
    const account = await (await meera.get('/account')).text();
    expect(account).toContain('New address confirmed. The move waits');
    expect(account).toMatch(/Moving to m\*+@brightdesk\.example on/);
    expect(account).toContain('Cancel the move');
    expect((await personFor(env.deps, row!.userId))?.emailMove?.toDomain).toBe('brightdesk.example');
  });

  it('allows one move at a time, and nothing happens before the wait ends', async () => {
    const res = await meera.post('/account/email', { email: 'meera@another.example' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('A change is already waiting');
    env.clock.advance(71 * HOUR);
    await runHousekeeping(env.deps);
    expect(await byEmail(NEW)).toBeUndefined();
    expect((await meera.get('/account')).status).toBe(200);
  });

  it('then moves the account, signs out every device and tells both addresses', async () => {
    const before = await byEmail(OLD);
    env.clock.advance(2 * HOUR);
    const counts = await runHousekeeping(env.deps);
    expect(counts.emailsChanged).toBe(1);
    const after = await byEmail(NEW);
    expect(after?.id).toBe(before!.id);
    expect(after?.emailDomain).toBe('brightdesk.example');
    expect(await byEmail(OLD)).toBeUndefined();
    const live = (await env.deps.db.select().from(sessions).where(eq(sessions.userId, after!.id))).filter((s) => !s.revokedAt);
    expect(live).toHaveLength(0);
    expect((await meera.get('/account')).headers.get('location')).toMatch(/^\/signin/);
    await deliver();
    expect(env.mailer.lastTo(OLD, 'A11')!.subject).toBe('Your NaiView email address has changed');
    expect(env.mailer.lastTo(NEW, 'A11')!.text).toContain('security@naiview.com');
    expect(env.mailer.lastTo(OLD, 'A11')!.text).not.toContain('/account/recover');
    // The new address signs in to the same account; the cancel link has nothing left to cancel.
    await meera.signIn(NEW);
    expect(await (await meera.get('/account')).text()).toContain('Meera');
    expect((await meera.get(cancelLink(OLD))).status).toBe(410);
  });
});

describe('cancelling', () => {
  it('from the old address’s link: the move stops and every device is signed out', async () => {
    const ravi = new Browser(env);
    await ravi.signIn('ravi@sharmaco.example', 'member', 'Ravi Sharma');
    expect((await ask(ravi, 'ravi@newjob.example')).status).toBe(303);
    // A browser's first sign-in to the account waits longer.
    const open = (await env.deps.db.select().from(emailChanges)).find((r) => !r.endedAt)!;
    expect(open.dueAt.getTime() - open.createdAt.getTime()).toBe(96 * HOUR);
    await deliver();
    const link = cancelLink('ravi@sharmaco.example');
    const stranger = new Browser(env);
    const page = await stranger.get(link);
    expect(page.status).toBe(200);
    expect(await page.text()).toMatch(/r\*+@newjob\.example/);
    const done = await stranger.post(link, {});
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('Change cancelled');
    expect((await ravi.get('/account')).headers.get('location')).toMatch(/^\/signin/);
    expect((await stranger.get(link)).status).toBe(410);
    expect((await stranger.get(`${link.slice(0, -4)}0000`)).status).toBe(410);
    await deliver();
    expect(env.mailer.lastTo('ravi@sharmaco.example', 'A12')!.subject).toBe('The change to your NaiView email was cancelled');
    expect(env.mailer.lastTo('ravi@newjob.example', 'A12')).toBeTruthy();
    env.clock.advance(100 * HOUR);
    await runHousekeeping(env.deps);
    expect((await byEmail('ravi@sharmaco.example'))?.displayName).toBe('Ravi Sharma');
  });

  it('from the account page', async () => {
    const asha = new Browser(env);
    await asha.signIn('asha@patel.example', 'member', 'Asha Patel');
    await ask(asha, 'asha@elsewhere.example');
    const res = await asha.post('/account/email/cancel', {});
    expect(res.headers.get('location')).toBe('/account#email');
    expect(await (await asha.get('/account')).text()).toContain('Move cancelled.');
    expect((await env.deps.db.select().from(emailChanges)).filter((r) => !r.endedAt)).toHaveLength(0);
  });

  it('when the owner secures the account', async () => {
    const asha = new Browser(env);
    await asha.signIn('asha@patel.example');
    await ask(asha, 'asha@elsewhere.example');
    const user = (await byEmail('asha@patel.example'))!;
    await secureAccount(env.deps, user.id);
    expect((await env.deps.db.select().from(emailChanges)).filter((r) => !r.endedAt)).toHaveLength(0);
  });
});

describe('an address another account uses', () => {
  it('is refused only after its code proves it, and nothing opens', async () => {
    const kiran = new Browser(env);
    await kiran.signIn('kiran@kiranco.example', 'member', 'Kiran Rao');
    const res = await ask(kiran, 'asha@patel.example');
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('already on another NaiView account');
    expect((await env.deps.db.select().from(emailChanges)).filter((r) => !r.endedAt)).toHaveLength(0);
  });

  it('or when someone signs up with it during the wait', async () => {
    const kiran = new Browser(env);
    await kiran.signIn('kiran@kiranco.example');
    expect((await ask(kiran, 'kiran@fresh.example')).status).toBe(303);
    await new Browser(env).signIn('kiran@fresh.example', 'member', 'Someone Else');
    env.clock.advance(97 * HOUR);
    const counts = await runHousekeeping(env.deps);
    expect(counts.emailChangesDropped).toBe(1);
    expect((await byEmail('kiran@kiranco.example'))?.displayName).toBe('Kiran Rao');
    await deliver();
    expect(env.mailer.lastTo('kiran@kiranco.example', 'A12')).toBeTruthy();
  });
});
