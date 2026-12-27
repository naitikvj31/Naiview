/** Handing a business over (S11, F11, F12): the owner offers it with a code from their own inbox; only that admin can accept. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { teamHandovers, vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let riya: Browser;
let neha: Browser;
let kiran: Browser;
let vendorId: string;
let PAGE: string;
let link = '';
const ids: Record<string, string> = {};
const DAY = 86_400_000;

const deliver = () => createEventBus().drainAll(env.deps);
const linkIn = (text: string) => /\/business\/handover\/[A-Za-z0-9_-]{20}/.exec(text)![0];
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

  it('changes nothing until the owner enters the code, then sends the admin a link to accept', async () => {
    const start = await riya.post(`${PAGE}/people/${ids.neha}/owner`, {});
    expect(start.status).toBe(303);
    const confirm = start.headers.get('location')!;
    expect(confirm).toMatch(new RegExp(`^${PAGE}/handover/[0-9a-f-]{36}$`));
    expect(env.mailer.lastTo('riya@patangcrm.example', 'A23')!.subject).toMatch(/^\d{6} is your code to hand over a business page$/);
    const page = await (await riya.get(confirm)).text();
    expect(page).toContain('Make Neha Shah the owner of Patang Labs');
    expect(page).toContain('Next, Neha Shah gets a link to accept.');
    // Someone else's session can't use it.
    expect((await neha.get(confirm)).headers.get('location')).toBe(PAGE);

    const code = codeIn('riya@patangcrm.example');
    const wrong = await riya.post(confirm, { code: code === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(422);

    const ok = await riya.post(confirm, { code });
    expect(ok.headers.get('location')).toBe(`${PAGE}?done=offered`);
    expect(await roleOf('neha')).toBe('admin');
    expect(await roleOf('riya')).toBe('owner');
    const own = await (await riya.get(`${PAGE}?done=offered`)).text();
    expect(own).toContain('Offer sent. Nothing changes until they accept it, within 7 days.');
    expect(own).toContain('Neha Shah becomes the owner of Patang Labs if they accept by 28 Dec 2026.');
    expect(own).toContain('Cancel the handover');
    const hers = await (await neha.get(PAGE)).text();
    expect(hers).toContain('Riya Kapoor offered you ownership of Patang Labs.');
    expect(hers).not.toContain('Cancel the handover');
    const [log] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'vendor.handover_offered'));
    expect(log).toMatchObject({ actorId: ids.riya, target: `vendor:${vendorId}`, detail: { to: ids.neha } });
    await deliver();
    const f11 = env.mailer.lastTo('neha@patangcrm.example', 'F11')!;
    expect(f11.subject).toBe('Riya Kapoor wants to hand Patang Labs over to you');
    link = linkIn(f11.text);
    // The code is spent.
    expect((await riya.post(confirm, { code })).headers.get('location')).toBe(PAGE);
  });

  it('can be accepted only by that admin, then swaps the two places and tells both', async () => {
    const stranger = await (await kiran.get(link)).text();
    expect(stranger).toContain('This offer is for someone else on the Patang Labs team.');
    expect((await kiran.post(link, {})).status).toBe(403);
    expect((await new Browser(env).get(link)).status).toBe(200);
    const page = await neha.get(link);
    expect(page.headers.get('cache-control')).toContain('no-store');
    expect(await page.text()).toContain('Riya Kapoor wants to make you the owner of Patang Labs.');
    expect(await roleOf('neha')).toBe('admin');

    const before = env.mailer.sent.length;
    const res = await neha.post(link, {});
    expect(res.headers.get('location')).toBe(`${PAGE}?done=owner`);
    expect(await roleOf('neha')).toBe('owner');
    expect(await roleOf('riya')).toBe('admin');
    expect(await (await neha.get(`${PAGE}?done=owner`)).text()).toContain('You’re the owner now. We emailed you both.');
    const [log] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'vendor.ownership_handed_over'));
    expect(log).toMatchObject({ actorId: ids.neha, target: `vendor:${vendorId}`, detail: { from: ids.riya, to: ids.neha } });
    await deliver();
    const f12 = env.mailer.sent.slice(before).filter((m) => m.subject === 'Neha Shah now owns Patang Labs on NaiView');
    expect(f12.map((m) => m.to).sort()).toEqual(['neha@patangcrm.example', 'riya@patangcrm.example']);
    expect(f12[0]!.text).toContain('moved from Riya Kapoor to Neha Shah on 21 Dec 2026');
    expect(env.mailer.sent.slice(before).some((m) => m.subject.startsWith('You’re now Owner'))).toBe(false);
    // Used once.
    const again = await neha.get(link);
    expect(again.status).toBe(410);
    expect(await again.text()).toContain('This offer was already accepted.');
    expect((await neha.get('/business/handover/AAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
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

  it('ends when a new offer replaces it, when the owner cancels it, or when the admin’s role changes', async () => {
    const offerTo = async (who: string, email: string) => {
      const confirm = (await neha.post(`${PAGE}/people/${ids[who]}/owner`, {})).headers.get('location')!;
      expect((await neha.post(confirm, { code: codeIn('neha@patangcrm.example') })).headers.get('location')).toBe(`${PAGE}?done=offered`);
      await deliver();
      return linkIn(env.mailer.lastTo(email, 'F11')!.text);
    };
    await neha.post(`${PAGE}/people/${ids.riya}/role`, { role: 'admin' });
    const first = await offerTo('riya', 'riya@patangcrm.example');
    const second = await offerTo('riya', 'riya@patangcrm.example');
    expect(first).not.toBe(second);
    const replaced = await riya.get(first);
    expect(replaced.status).toBe(410);
    expect(await replaced.text()).toContain('This offer no longer stands.');

    expect((await riya.post(`${PAGE}/offer/cancel`, {})).status).toBe(404);
    expect((await neha.post(`${PAGE}/offer/cancel`, {})).headers.get('location')).toBe(`${PAGE}?done=stopped`);
    expect((await riya.get(second)).status).toBe(410);
    expect(await (await neha.get(PAGE)).text()).not.toContain('Handover waiting');

    const third = await offerTo('riya', 'riya@patangcrm.example');
    await neha.post(`${PAGE}/people/${ids.riya}/role`, { role: 'editor' });
    expect((await riya.get(third)).status).toBe(410);
    expect((await riya.post(third, {})).status).toBe(410);
    expect(await roleOf('neha')).toBe('owner');
  });

  it('shows an only owner how to hand over before deleting their account', async () => {
    const html = await (await neha.get('/account/privacy')).text();
    expect(html).toContain('You’re the only owner of Patang Labs on NaiView');
    expect(html).toContain('<a href="/business/team">your team page</a>');
    expect(await (await riya.get('/account/privacy')).text()).not.toContain('You’re the only owner');
  });

  it('ends after 7 days, and the row goes 30 days after that', async () => {
    await neha.post(`${PAGE}/people/${ids.riya}/role`, { role: 'admin' });
    const confirm = (await neha.post(`${PAGE}/people/${ids.riya}/owner`, {})).headers.get('location')!;
    await neha.post(confirm, { code: codeIn('neha@patangcrm.example') });
    await deliver();
    const late = linkIn(env.mailer.lastTo('riya@patangcrm.example', 'F11')!.text);
    env.clock.advance(7 * DAY + 1000);
    const page = await riya.get(late);
    expect(page.status).toBe(410);
    expect(await page.text()).toContain('This offer ended on');
    env.clock.advance(31 * DAY);
    expect((await runHousekeeping(env.deps)).teamHandovers).toBeGreaterThan(0);
    expect(await env.deps.db.select().from(teamHandovers)).toHaveLength(0);
  });
});
