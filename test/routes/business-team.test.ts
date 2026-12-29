/** A business's team (S11): join requests, email invites, roles and removals, and who may do each. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { forgetTeamInvites } from '../../src/modules/vendors';
import { TEAM } from '../../src/modules/vendors/domain';
import { limitsFor } from '../../src/modules/billing/domain';
import { teamInvites, vendorMembers } from '../../src/modules/vendors/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

/** Every business's places while plans can't be bought. */
const FREE = limitsFor('free', null, new Date());

const DAY = 86_400_000;
let env: TestEnv;
let owner: Browser;
let vendorId: string;
let PAGE: string;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  vendorId = (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.v!;
  PAGE = `/business/team/${vendorId}`;
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const joinPath = (email: string) => /\/business\/join\/[A-Za-z0-9_-]{20}/.exec(env.mailer.lastTo(email, 'F06')?.text ?? '')?.[0] ?? '';
const invite = (b: Browser, email: string, role = 'editor', firstName = 'Priya') => b.post(`${PAGE}/invite`, { first_name: firstName, email, role });
const memberOf = async (email: string) => {
  const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email)));
  return (await env.deps.db.select().from(vendorMembers).where(eq(vendorMembers.vendorId, vendorId))).find((r) => r.userId === u?.id);
};

describe('the team page', () => {
  it('opens from the business home, with the owner and the places used', async () => {
    expect(await (await owner.get('/business')).text()).toContain('href="/business/team"');
    const go = await owner.get('/business/team');
    expect(go.status).toBe(303);
    expect(go.headers.get('location')).toBe(PAGE);
    const res = await owner.get(PAGE);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    expect(html).toContain('Riya Kapoor');
    expect(html).toContain('riya@');
    expect(html).toContain(`1 of ${FREE.seats} places used`);
    expect(html).toContain('Invite a teammate');
    expect(html).toContain('What each role can do');
  });

  it('keeps other businesses and strangers out', async () => {
    const rival = new Browser(env);
    await rival.signIn('arvind@meghdoot.example', 'business');
    expect((await rival.get(PAGE)).status).toBe(404);
    expect((await rival.post(`${PAGE}/invite`, { first_name: 'X', email: 'x@patangcrm.example', role: 'admin' })).status).toBe(404);
    expect((await new Browser(env).get(PAGE)).status).toBe(303);
    expect((await owner.get('/business/team/not-a-uuid')).status).toBe(404);
  });
});

describe('join requests', () => {
  it('lets the owner choose a role for someone who asked, and that person then sees the listings', async () => {
    const kiran = new Browser(env);
    await kiran.signIn('kiran@patangcrm.example', 'business', 'Kiran Rao');
    expect((await kiran.post('/business/claim/patang-crm', {})).headers.get('location')).toBe('/business');
    expect(await (await kiran.get('/business')).text()).toContain('Waiting for the owner to approve');

    expect(await (await owner.get('/business')).text()).toContain('1 person is asking to join Patang Labs');
    const html = await (await owner.get(PAGE)).text();
    expect(html).toContain('Asking to join (1)');
    expect(html).toContain('Kiran Rao');
    const kiranId = (await memberOf('kiran@patangcrm.example'))!.userId;
    expect((await owner.post(`${PAGE}/requests/${kiranId}/approve`, { role: 'owner' })).status).toBe(422);
    const ok = await owner.post(`${PAGE}/requests/${kiranId}/approve`, { role: 'analyst' });
    expect(ok.headers.get('location')).toBe(`${PAGE}?done=approved`);
    expect(await memberOf('kiran@patangcrm.example')).toMatchObject({ status: 'active', role: 'analyst' });
    expect(await (await kiran.get('/business')).text()).toContain('Open dashboard');

    // An analyst sees the team but can't change it.
    const view = await (await kiran.get(PAGE)).text();
    expect(view).toContain('Only the owner and admins can add or remove people.');
    expect(view).not.toContain(`action="${PAGE}/invite"`);
    expect((await invite(kiran, 'someone@patangcrm.example')).status).toBe(404);
  });
});

describe('email invites', () => {
  it('checks the address and role, and sends one invite per person', async () => {
    const bad = await owner.post(`${PAGE}/invite`, { first_name: 'P1', email: 'priya@gmail.com', role: 'boss' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Use letters only in the first name');
    expect(html).toContain('Use a work email at patangcrm.example.');
    expect(html).toContain('Choose a role.');
    expect((await invite(owner, 'priya@elsewhere.example')).status).toBe(422);
    const self = await invite(owner, 'riya@patangcrm.example');
    expect(self.status).toBe(422);
    expect(await self.text()).toContain('This person is already on your team.');

    const res = await invite(owner, 'Priya@PatangCRM.example');
    expect(res.headers.get('location')).toBe(`${PAGE}?done=invited`);
    await deliver();
    const mail = env.mailer.lastTo('priya@patangcrm.example', 'F06')!;
    expect(mail.subject).toBe('Riya Kapoor invited you to Patang Labs on NaiView');
    expect(mail.text).toContain('Hi Priya, Riya Kapoor wants you on the Patang Labs team on NaiView, as Editor.');
    expect(await (await owner.get(PAGE)).text()).toContain('Invites waiting (1)');
    const again = await invite(owner, 'priya@patangcrm.example');
    expect(again.status).toBe(422);
    expect(await again.text()).toContain('already has an invite that works until');
  });

  it('works once, only for the invited address, after a press of the button', async () => {
    const path = joinPath('priya@patangcrm.example');
    const outside = await new Browser(env).get(path);
    expect(outside.status).toBe(200);
    const page = await outside.text();
    expect(page).toContain('Sign in with p****@patangcrm.example to accept.');
    expect(page).toContain(`/signin?as=business&amp;next=${encodeURIComponent(path)}`);

    const kiran = new Browser(env);
    await kiran.signIn('kiran@patangcrm.example', 'business');
    expect(await (await kiran.get(path)).text()).toContain('This invite is for p****@patangcrm.example.');
    expect((await kiran.post(path, {})).status).toBe(403);

    const priya = new Browser(env);
    await priya.signIn('priya@patangcrm.example', 'business', 'Priya Menon');
    expect(await (await priya.get(path)).text()).toContain('Join Patang Labs</button>');
    const joined = await priya.post(path, {});
    expect(joined.headers.get('location')).toBe('/business?joined=1');
    expect(await (await priya.get('/business?joined=1')).text()).toContain('You’re on the team now.');
    expect(await memberOf('priya@patangcrm.example')).toMatchObject({ status: 'active', role: 'editor' });
    await deliver();
    const told = env.mailer.lastTo('riya@patangcrm.example', 'F08')!;
    expect(told.subject).toBe('Priya Menon joined Patang Labs on NaiView');
    expect(told.text).toContain('accepted the invite from Riya Kapoor and joined Patang Labs as Editor');

    const used = await priya.get(path);
    expect(used.status).toBe(410);
    expect(await used.text()).toContain('This invite was already used.');
  });

  it('stops working when cancelled or after 7 days, and a new invite replaces one that ran out', async () => {
    expect((await invite(owner, 'dev@patangcrm.example', 'billing', 'Dev')).status).toBe(303);
    await deliver();
    const first = joinPath('dev@patangcrm.example');
    const [row] = await env.deps.db.select().from(teamInvites).where(eq(teamInvites.emailHash, await env.deps.keys.hash('email', 'dev@patangcrm.example')));
    expect((await owner.post(`${PAGE}/invites/${row!.id}/cancel`, {})).headers.get('location')).toBe(`${PAGE}?done=cancelled`);
    const cancelled = await new Browser(env).get(first);
    expect(cancelled.status).toBe(410);
    expect(await cancelled.text()).toContain('Patang Labs cancelled this invite.');

    expect((await invite(owner, 'dev@patangcrm.example', 'billing', 'Dev')).status).toBe(303);
    await deliver();
    const second = joinPath('dev@patangcrm.example');
    env.clock.advance(TEAM.inviteDays * DAY + 60_000);
    const expired = await new Browser(env).get(second);
    expect(expired.status).toBe(410);
    expect(await expired.text()).toContain('This invite ended on');
    await owner.signIn('riya@patangcrm.example', 'business');
    expect((await invite(owner, 'dev@patangcrm.example', 'billing', 'Dev')).status).toBe(303);
  });

  it('answers wrong links with a 404, then slows the network down', async () => {
    const guesser = new Browser(env);
    for (let i = 0; i < 10; i++) expect((await guesser.get(`/business/join/${'A'.repeat(19)}${i}`)).status).toBe(404);
    expect((await guesser.get(`/business/join/${'B'.repeat(20)}`)).status).toBe(429);
  });
});

describe('roles and removals', () => {
  it('changes a role with an email, and an admin can then run the team but never touch the owner or themself', async () => {
    const priyaId = (await memberOf('priya@patangcrm.example'))!.userId;
    const riyaId = (await memberOf('riya@patangcrm.example'))!.userId;
    expect(await (await owner.get(`${PAGE}/people/${priyaId}`)).text()).toContain('Remove Priya Menon');
    expect((await owner.post(`${PAGE}/people/${priyaId}/role`, { role: 'admin' })).headers.get('location')).toBe(`${PAGE}?done=role`);
    await deliver();
    expect(env.mailer.lastTo('priya@patangcrm.example', 'F10')!.subject).toBe('You’re now Admin at Patang Labs');

    const priya = new Browser(env);
    await priya.signIn('priya@patangcrm.example', 'business');
    expect(await (await priya.get(PAGE)).text()).toContain(`action="${PAGE}/invite"`);
    expect(await (await priya.get(`${PAGE}/people/${riyaId}`)).text()).toContain('The owner’s place can’t be changed here.');
    expect((await priya.post(`${PAGE}/people/${riyaId}/role`, { role: 'editor' })).status).toBe(404);
    expect((await priya.post(`${PAGE}/people/${riyaId}/remove`, {})).status).toBe(404);
    expect((await priya.post(`${PAGE}/people/${priyaId}/role`, { role: 'editor' })).status).toBe(404);
    expect((await owner.post(`${PAGE}/people/${priyaId}/role`, { role: 'owner' })).status).toBe(422);
  });

  it('removes someone at once with an email; they may ask again, and the owner decides again', async () => {
    const kiran = new Browser(env);
    await kiran.signIn('kiran@patangcrm.example', 'business');
    const kiranId = (await memberOf('kiran@patangcrm.example'))!.userId;
    expect((await owner.post(`${PAGE}/people/${kiranId}/remove`, {})).headers.get('location')).toBe(`${PAGE}?done=removed`);
    await deliver();
    expect(env.mailer.lastTo('kiran@patangcrm.example', 'F09')!.text).toContain('Riya Kapoor removed you from the Patang Labs team');
    expect((await kiran.get('/business/listings/patang-crm')).status).toBe(404);
    expect(await (await kiran.get('/business')).text()).not.toContain('Patang CRM');

    expect((await kiran.post('/business/claim/patang-crm', {})).headers.get('location')).toBe('/business');
    expect(await memberOf('kiran@patangcrm.example')).toMatchObject({ status: 'requested', role: 'editor' });
    expect((await owner.post(`${PAGE}/requests/${kiranId}/decline`, {})).headers.get('location')).toBe(`${PAGE}?done=declined`);
    expect(await memberOf('kiran@patangcrm.example')).toMatchObject({ status: 'removed' });
  });

  it('stops at the team’s places, counting open invites', async () => {
    const rows = await env.deps.db.select().from(vendorMembers).where(eq(vendorMembers.vendorId, vendorId));
    const open = await env.deps.db.select().from(teamInvites).where(eq(teamInvites.vendorId, vendorId));
    const taken = rows.filter((m) => m.status === 'active').length + open.filter((i) => !i.usedAt && !i.cancelledAt && i.expiresAt > env.clock.now).length;
    for (let i = taken; i < FREE.seats; i++) await env.deps.db.insert(vendorMembers).values({ vendorId, userId: randomUUID(), role: 'analyst', status: 'active' });
    const full = await invite(owner, 'late@patangcrm.example', 'editor', 'Late');
    expect(full.status).toBe(422);
    expect(await full.text()).toContain(`Your team has ${FREE.seats} places, and all are taken or invited.`);
  });
});

describe('what is kept', () => {
  it('forgets an erased person’s invites at once, and ended invites after 30 days', async () => {
    const hash = await env.deps.keys.hash('email', 'dev@patangcrm.example');
    expect(await forgetTeamInvites(env.deps.db, hash)).toBeGreaterThan(0);
    expect(await env.deps.db.select().from(teamInvites).where(eq(teamInvites.emailHash, hash))).toEqual([]);
    env.clock.advance((TEAM.keepEndedDays + 1) * DAY);
    await runHousekeeping(env.deps);
    expect(await env.deps.db.select().from(teamInvites)).toEqual([]);
  });
});
