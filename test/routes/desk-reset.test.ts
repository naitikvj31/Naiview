/** Send reset link from the desk (Z02): to the person's own address, with a logged reason, never a password staff see. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { users } from '../../src/modules/identity/tables';
import { auditLog } from '../../src/platform/db/tables';
import { hashPassword } from '../../src/platform/password';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const KAVYA = 'kavya@ankurtextiles.example';
const WHY = 'Case C-482130: lost access to their old phone';
let env: TestEnv;
let sana: Browser;
let kavyaId = '';
let meeraId = '';

const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;

beforeAll(async () => {
  env = await makeEnv();
  await new Browser(env).signIn(KAVYA, 'member', 'Kavya Nair');
  await new Browser(env).signIn('meera@saralsales.example', 'member', 'Meera Shah');
  kavyaId = await idOf(KAVYA);
  meeraId = await idOf('meera@saralsales.example');
  await env.deps.db.update(users).set({ passwordHash: await hashPassword('a long and careful passphrase'), passwordSetAt: env.deps.now() }).where(eq(users.id, kavyaId));
  sana = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
});
afterAll(() => env.close());

describe('send reset link (Z02)', () => {
  it('shows the button only for an account with a password', async () => {
    const html = await (await sana.get(`/people/${kavyaId}`)).text();
    expect(html).toContain('Send reset link');
    expect(html).toContain('There is no “see password” or “set password” here.');
    const none = await (await sana.get(`/people/${meeraId}`)).text();
    expect(none).toContain('They sign in with an email code, so there is no password to reset.');
    expect(none).not.toContain(`action="/people/${meeraId}/reset"`);
  });

  it('needs a reason, then sends the person’s own reset email and logs it', async () => {
    const short = await sana.post(`/people/${kavyaId}/reset`, { reason: 'lost' });
    expect(short.status).toBe(422);
    expect(env.mailer.lastTo(KAVYA, 'A06')).toBeUndefined();

    const res = await sana.post(`/people/${kavyaId}/reset`, { reason: WHY });
    expect(res.headers.get('location')).toBe(`/people/${kavyaId}?done=reset`);
    await createEventBus().drainAll(env.deps);
    const mail = env.mailer.lastTo(KAVYA, 'A06');
    const path = /\/signin\/reset\/[A-Za-z0-9_-]{43}/.exec(mail?.text ?? '')?.[0];
    expect(path).toBeTruthy();
    expect((await new Browser(env).get(path!)).status).toBe(200);
    const [row] = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'password.reset_sent_by_staff'), eq(auditLog.target, `user:${kavyaId}`)));
    expect(row?.detail).toMatchObject({ reason: WHY });
    expect(await (await sana.get(`/people/${kavyaId}?done=reset`)).text()).toContain('Reset link sent to their address. It works for 30 minutes.');
  });

  it('refuses an account with no password, a locked one, and too many links', async () => {
    expect((await sana.post(`/people/${meeraId}/reset`, { reason: WHY })).status).toBe(422);
    expect((await sana.post(`/people/${kavyaId}/reset`, { reason: WHY })).status).toBe(303);
    expect((await sana.post(`/people/${kavyaId}/reset`, { reason: WHY })).status).toBe(303);
    const over = await sana.post(`/people/${kavyaId}/reset`, { reason: WHY });
    expect(over.status).toBe(422);
    expect(await over.text()).toContain('3 links already went out this hour');
    await env.deps.db
      .update(users)
      .set({ passwordHash: await hashPassword('another careful passphrase'), state: 'suspended', lockReason: 'Several reviews came from one network.', lockedAt: env.deps.now() })
      .where(eq(users.id, meeraId));
    expect((await sana.post(`/people/${meeraId}/reset`, { reason: WHY })).status).toBe(422);
    expect(env.mailer.lastTo('meera@saralsales.example', 'A06')).toBeUndefined();
  });
});
