/** Company security (Y04): owners set domains, a second step for everyone and session limits; the team lives by them. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { checkDomains } from '../../src/modules/vendors';
import { vendorDomains, vendorMembers } from '../../src/modules/vendors/tables';
import type { LocalDns } from '../../src/platform/dns';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const MIN = 60_000;
const DAY = 86_400_000;
let env: TestEnv;
let owner: Browser;
let priya: Browser;
let PAGE: string;
let TEAM: string;
let secret: Uint8Array<ArrayBuffer>;

const deliver = () => createEventBus().drainAll(env.deps);
const code = () => hotp(secret, stepAt(env.clock.now.getTime()));
const save = (form: Record<string, string>) => owner.post(PAGE, form);
const userId = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const step = async () => {
  env.clock.advance(31_000);
  expect((await owner.post('/account/two-step/check', { do: 'recent', next: PAGE, code: await code() })).headers.get('location')).toBe(PAGE);
};

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
  PAGE = `/business/security/${l!.vendorId}`;
  TEAM = `/business/team/${l!.vendorId}`;
  await owner.post(`${TEAM}/invite`, { first_name: 'Priya', email: 'priya@patangcrm.example', role: 'editor' });
  await deliver();
  const path = /\/business\/join\/[A-Za-z0-9_-]{20}/.exec(env.mailer.lastTo('priya@patangcrm.example', 'F06')?.text ?? '')![0];
  priya = new Browser(env);
  await priya.signIn('priya@patangcrm.example', 'business', 'Priya Menon');
  expect((await priya.post(path, {})).headers.get('location')).toBe('/business?joined=1');
});
afterAll(() => env.close());

describe('who changes it', () => {
  it('the team page links to it, and teammates see the rules without a form', async () => {
    expect(await (await owner.get(TEAM)).text()).toContain(`href="${PAGE}"`);
    const page = await (await priya.get(PAGE)).text();
    expect(page).toContain('Company security');
    expect(page).toContain('Only an owner can change these: Riya Kapoor.');
    expect(page).not.toContain('Save security settings');
    expect((await priya.post(PAGE, { everyone_step: 'yes' })).status).toBe(404);
    expect((await new Browser(env).get(PAGE)).status).toBe(303);
  });

  it('the owner needs two-step sign-in on, with no 7 days of grace', async () => {
    // Before anyone has one, there is no "other person" to speak of.
    expect(await (await owner.get(PAGE)).text()).toContain('0 of 2 people use one already. They all get 7 days from their next visit to add one.');
    expect((await save({ everyone_step: 'yes' })).headers.get('location')).toBe('/account/two-step?need=business');
    await owner.post('/account/two-step/start', { method: 'app' });
    const html = await (await owner.get('/account/two-step/app')).text();
    secret = fromBase32(/<code>([A-Z2-7 ]{39})<\/code>/.exec(html)![1]!.replace(/ /g, ''));
    await owner.post('/account/two-step/app', { code: await code() });
    expect((await owner.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=on');
  });

  it('saves, emails the owners and writes the audit log', async () => {
    const page = await (await owner.get(PAGE)).text();
    expect(page).toContain('1 of 2 people use one already. The other person gets 7 days from their next visit to add one.');
    expect((await save({ everyone_step: 'yes', days: '', idle: '' })).headers.get('location')).toBe(`${PAGE}?done=saved`);
    expect((await save({ everyone_step: 'yes', days: '', idle: '' })).headers.get('location')).toBe(`${PAGE}?done=same`);
    await deliver();
    const mail = env.mailer.lastTo('riya@patangcrm.example', 'F14')!;
    expect(mail.subject).toBe('Security settings changed for Patang Labs');
    expect(mail.text).toContain('Two-step sign-in is now required for everyone');
    expect(mail.text).toContain('/business/security');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('checks the numbers', async () => {
    const res = await save({ everyone_step: 'yes', days: '45', idle: '5' });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Choose 1 to 30 days, or leave it empty.');
    expect(html).toContain('Choose 15 to 240 minutes, or leave it empty.');
  });
});

describe('a second step for everyone', () => {
  it('gives a teammate without one 7 days from their next visit, then keeps them out of business pages', async () => {
    const home = await (await priya.get('/business')).text();
    expect(home).toContain('Turn on two-step sign-in by ');
    expect(home).toContain('Patang Labs asks everyone for it. After that, the business pages wait until it’s on.');
    env.clock.advance(6 * DAY);
    expect((await priya.get(TEAM)).status).toBe(200);
    env.clock.advance(1 * DAY + MIN);
    expect((await priya.get(TEAM)).headers.get('location')).toBe('/account/two-step?need=company');
    expect((await priya.get('/business')).headers.get('location')).toBe('/account/two-step?need=company');
    const page = await (await priya.get('/account/two-step?need=company')).text();
    expect(page).toContain('Your business team asks everyone for two-step sign-in. Turn it on here to open the business pages again.');
    // The owner has it on, so nothing changes for them.
    expect((await owner.get(TEAM)).status).toBe(200);
  });
});

describe('company domains', () => {
  let record = '';
  it('turns down public email services, its own domain and things that aren’t domains', async () => {
    await step();
    for (const [domain, msg] of [
      ['gmail.com', 'gmail.com is a public email service. Add a domain your company owns.'],
      ['patangcrm.example', 'patangcrm.example is already added.'],
      ['https://patanglabs.example/x', 'Enter just the domain, like patanglabs.co.in, without https:// or a path.'],
      ['patang', '“patang” isn’t a domain. Check the spelling.'],
    ]) {
      const res = await owner.post(`${PAGE}/domains`, { domain: domain! });
      expect(res.status, domain).toBe(422);
      expect(await res.text()).toContain(msg!);
    }
  });

  it('adds one with a DNS record to prove, and proves it when the record is there', async () => {
    expect((await owner.post(`${PAGE}/domains`, { domain: 'PatangLabs.example' })).headers.get('location')).toBe(`${PAGE}?done=added`);
    const html = await (await owner.get(`${PAGE}?done=added`)).text();
    record = /naiview-verify=[0-9a-f]{20}/.exec(html)![0];
    expect(html).toContain('Waiting for DNS');
    // People at a domain still waiting can't be invited.
    expect((await owner.post(`${TEAM}/invite`, { first_name: 'Dev', email: 'dev@patanglabs.example', role: 'editor' })).status).toBe(422);
    const [d] = await env.deps.db.select().from(vendorDomains).where(eq(vendorDomains.domain, 'patanglabs.example'));
    expect((await owner.post(`${PAGE}/domains/${d!.id}/check`, {})).headers.get('location')).toBe(`${PAGE}?done=waiting`);
    (env.deps.dns as LocalDns).records.set('patanglabs.example', ['v=spf1 -all', record]);
    expect((await owner.post(`${PAGE}/domains/${d!.id}/check`, {})).headers.get('location')).toBe(`${PAGE}?done=proved`);
    expect(await (await owner.get(PAGE)).text()).toContain('DNS record · ');
  });

  it('then lets people at it be invited and ask to join', async () => {
    expect((await owner.post(`${TEAM}/invite`, { first_name: 'Dev', email: 'dev@patanglabs.example', role: 'editor' })).headers.get('location')).toBe(`${TEAM}?done=invited`);
    const kiran = new Browser(env);
    await kiran.signIn('kiran@patanglabs.example', 'business');
    expect(await (await kiran.get('/business/claim/patang-crm')).text()).toContain('Ask to join');
    await kiran.post('/business/claim/patang-crm', {});
    const [m] = await env.deps.db.select().from(vendorMembers).where(eq(vendorMembers.userId, await userId('kiran@patanglabs.example')));
    expect(m?.status).toBe('requested');
  });

  it('tells the owners when a record isn’t found for 72 hours', async () => {
    await owner.post(`${PAGE}/domains`, { domain: 'patang.example' });
    env.clock.advance(73 * 3_600_000);
    // The lookup failing says nothing either way.
    const dns = env.deps.dns;
    env.deps.dns = { txt: async () => null };
    await checkDomains(env.deps);
    env.deps.dns = dns;
    const [before] = await env.deps.db.select().from(vendorDomains).where(eq(vendorDomains.domain, 'patang.example'));
    expect(before?.state).toBe('waiting');
    await checkDomains(env.deps);
    const [after] = await env.deps.db.select().from(vendorDomains).where(eq(vendorDomains.domain, 'patang.example'));
    expect(after?.state).toBe('not_found');
    await deliver();
    const mail = env.mailer.lastTo('riya@patangcrm.example', 'F13')!;
    expect(mail.subject).toBe('We can’t find the NaiView record on patang.example');
    expect(mail.text).toContain(after!.record);
  });

  it('removes one, and someone else can’t remove the one it claimed with', async () => {
    await step();
    const [d] = await env.deps.db.select().from(vendorDomains).where(eq(vendorDomains.domain, 'patang.example'));
    expect((await owner.post(`${PAGE}/domains/${d!.id}/remove`, {})).headers.get('location')).toBe(`${PAGE}?done=removed`);
    expect((await owner.post(`${PAGE}/domains/${d!.id}/remove`, {})).status).toBe(404);
    expect(await (await owner.get(PAGE)).text()).not.toContain('patang.example<');
  });
});

describe('sessions', () => {
  it('follow the person onto the team and off it again', async () => {
    await step();
    expect((await save({ everyone_step: '', days: '', idle: '30' })).headers.get('location')).toBe(`${PAGE}?done=saved`);
    const rule = async (email: string) => (await env.deps.db.select({ idle: users.idleMinutes, days: users.sessionDays }).from(users).where(eq(users.id, await userId(email))))[0];
    expect(await rule('priya@patangcrm.example')).toEqual({ idle: 30, days: null });
    await deliver();
    const path = /\/business\/join\/[A-Za-z0-9_-]{20}/.exec(env.mailer.lastTo('dev@patanglabs.example', 'F06')?.text ?? '')![0];
    const dev = new Browser(env);
    await dev.signIn('dev@patanglabs.example', 'business', 'Dev Shah');
    expect(await rule('dev@patanglabs.example')).toEqual({ idle: null, days: null });
    expect((await dev.post(path, {})).headers.get('location')).toBe('/business?joined=1');
    expect(await rule('dev@patanglabs.example')).toEqual({ idle: 30, days: null });
    expect((await owner.post(`${TEAM}/people/${await userId('dev@patanglabs.example')}/remove`, {})).headers.get('location')).toBe(`${TEAM}?done=removed`);
    expect(await rule('dev@patanglabs.example')).toEqual({ idle: null, days: null });
  });

  it('sign the team out after the idle time, and after the days', async () => {
    // Priya last did anything days ago, so the new limit has already signed her out.
    expect((await priya.get('/account')).headers.get('location')).toContain('/signin');
    priya = new Browser(env);
    await priya.signIn('priya@patangcrm.example', 'business');
    expect((await priya.get('/account')).status).toBe(200);
    env.clock.advance(20 * MIN);
    expect((await priya.get('/account')).status).toBe(200);
    env.clock.advance(20 * MIN);
    expect((await priya.get('/account')).status).toBe(200);
    env.clock.advance(31 * MIN);
    expect((await priya.get('/account')).headers.get('location')).toContain('/signin');

    const fresh = new Browser(env);
    await fresh.signIn('priya@patangcrm.example', 'business');
    await env.deps.db.update(users).set({ idleMinutes: null, sessionDays: 1 }).where(eq(users.id, await userId('priya@patangcrm.example')));
    env.clock.advance(23 * 3_600_000);
    expect((await fresh.get('/account')).status).toBe(200);
    env.clock.advance(2 * 3_600_000);
    expect((await fresh.get('/account')).headers.get('location')).toContain('/signin');
  });
});
