/** Handing a business over (S11): only the owner, only to an admin, and only with a code from the owner's own inbox. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let riya: Browser;
let neha: Browser;
let kiran: Browser;
let vendorId: string;
let PAGE: string;
const ids: Record<string, string> = {};

const deliver = () => createEventBus().drainAll(env.deps);
const codeIn = (email: string) => /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A23')?.text ?? '')![1]!;
const roleOf = async (who: string) =>
  (await env.deps.db.select().from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, ids[who]!))))[0]?.role;
const userId = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;

beforeAll(async () => {
  env = await makeEnv();
  vendorId = (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.v!;
  PAGE = `/business/team/${vendorId}`;
  [riya, neha, kiran] = [new Browser(env), new Browser(env), new Browser(env)];
  await riya.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  await neha.signIn('neha@patangcrm.example', 'business', 'Neha Shah');
  await kiran.signIn('kiran@patangcrm.example', 'business', 'Kiran Rao');
  for (const [who, email] of [['riya', 'riya@patangcrm.example'], ['neha', 'neha@patangcrm.example'], ['kiran', 'kiran@patangcrm.example']] as const) ids[who] = await userId(email);
  await env.deps.db.insert(vendorMembers).values([
    { vendorId, userId: ids.neha!, role: 'admin', status: 'active', createdAt: env.clock.now },
    { vendorId, userId: ids.kiran!, role: 'editor', status: 'active', createdAt: env.clock.now },
  ]);
});
afterAll(() => env.close());

describe('handing the business over', () => {
  it('is offered by the owner, to an admin only', async () => {
    expect(await roleOf('riya')).toBe('owner');
    const toAdmin = await (await riya.get(`${PAGE}/people/${ids.neha}`)).text();
    expect(toAdmin).toContain('Make Neha Shah the owner');
    const toEditor = await (await riya.get(`${PAGE}/people/${ids.kiran}`)).text();
    expect(toEditor).toContain('Only an admin can become the owner. Make Kiran Rao an admin first.');
    expect(toEditor).not.toContain('the owner</button>');
    expect(await (await neha.get(`${PAGE}/people/${ids.kiran}`)).text()).not.toContain('Hand the business over');

    const editor = await riya.post(`${PAGE}/people/${ids.kiran}/owner`, {});
    expect(editor.status).toBe(422);
    expect(await editor.text()).toContain('Make them an admin first.');
    const byAdmin = await neha.post(`${PAGE}/people/${ids.kiran}/owner`, {});
    expect(byAdmin.status).toBe(422);
    expect(await byAdmin.text()).toContain('Only the owner can hand the business over.');
    expect((await riya.post(`${PAGE}/people/${ids.riya}/owner`, {})).status).toBe(404);
    expect(env.mailer.lastTo('riya@patangcrm.example', 'A23')).toBeUndefined();
  });

  it('changes nothing until the owner enters the code, then swaps the two places and tells the new owner', async () => {
    const start = await riya.post(`${PAGE}/people/${ids.neha}/owner`, {});
    expect(start.status).toBe(303);
    const confirm = start.headers.get('location')!;
    expect(confirm).toMatch(new RegExp(`^${PAGE}/handover/[0-9a-f-]{36}$`));
    expect(env.mailer.lastTo('riya@patangcrm.example', 'A23')!.subject).toMatch(/^\d{6} is your code to hand over a business page$/);
    const page = await (await riya.get(confirm)).text();
    expect(page).toContain('Make Neha Shah the owner of Patang Labs');
    expect(page).toContain('You become an admin.');
    // Someone else's session can't use it.
    expect((await neha.get(confirm)).headers.get('location')).toBe(PAGE);

    const code = codeIn('riya@patangcrm.example');
    const wrong = await riya.post(confirm, { code: code === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(422);
    expect(await roleOf('neha')).toBe('admin');

    const ok = await riya.post(confirm, { code });
    expect(ok.headers.get('location')).toBe(`${PAGE}?done=handover`);
    expect(await roleOf('neha')).toBe('owner');
    expect(await roleOf('riya')).toBe('admin');
    expect(await (await riya.get(`${PAGE}?done=handover`)).text()).toContain('Handed over. They’re the owner now and you’re an admin.');
    const [log] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'vendor.ownership_handed_over'));
    expect(log).toMatchObject({ actorId: ids.riya, target: `vendor:${vendorId}`, detail: { to: ids.neha } });
    await deliver();
    expect(env.mailer.lastTo('neha@patangcrm.example', 'F10')!.text).toContain('Owner');
    // The code is spent.
    expect((await riya.post(confirm, { code })).headers.get('location')).toBe(PAGE);
  });

  it('stops if the person stopped being an admin after the code was sent', async () => {
    const start = await neha.post(`${PAGE}/people/${ids.riya}/owner`, {});
    const confirm = start.headers.get('location')!;
    await neha.post(`${PAGE}/people/${ids.riya}/role`, { role: 'editor' });
    const res = await neha.post(confirm, { code: codeIn('neha@patangcrm.example') });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Make them an admin first.');
    expect(await roleOf('neha')).toBe('owner');
    expect(await roleOf('riya')).toBe('editor');
  });

  it('shows an only owner how to hand over before deleting their account', async () => {
    const html = await (await neha.get('/account/privacy')).text();
    expect(html).toContain('You’re the only owner of Patang Labs on NaiView');
    expect(html).toContain('<a href="/business/team">your team page</a>');
    expect(await (await riya.get('/account/privacy')).text()).not.toContain('You’re the only owner');
  });
});
