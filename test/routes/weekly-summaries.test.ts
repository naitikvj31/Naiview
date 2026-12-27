/** G03: from 9:00 each Monday in the business's zone, each product's week to the teammates who asked for it, once. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const OWNER = 'riya@patangcrm.example';
const ADMIN = 'asha@patangcrm.example';
const EDITOR = 'kunal@patangcrm.example';
const ANALYST = 'neel@patangcrm.example';
const DAY = 86_400_000;

let env: TestEnv;
let owner: Browser;
let editor: Browser;
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const g03 = (email: string) => env.mailer.sent.filter((m) => m.kind === 'G03' && m.to === email);
const weekly = async () => {
  const n = (await runHousekeeping(env.deps)).weeklySummaries;
  await createEventBus().drainAll(env.deps);
  return n;
};

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn(OWNER, 'business', 'Riya Kapoor');
  editor = new Browser(env);
  await editor.signIn(EDITOR, 'business', 'Kunal Shah');
  for (const [email, name] of [[ADMIN, 'Asha Menon'], [ANALYST, 'Neel Iyer']] as const) await new Browser(env).signIn(email, 'business', name);
  const [l] = await env.deps.db.select({ vendorId: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm'));
  await env.deps.db.insert(vendorMembers).values([
    { vendorId: l!.vendorId!, userId: await idOf(ADMIN), role: 'admin', status: 'active' },
    { vendorId: l!.vendorId!, userId: await idOf(EDITOR), role: 'editor', status: 'active' },
    { vendorId: l!.vendorId!, userId: await idOf(ANALYST), role: 'analyst', status: 'active' },
  ]);
  // Turned on, but an analyst can't reply, so it doesn't go to them.
  await env.deps.db.update(users).set({ weeklyEmails: true }).where(eq(users.id, await idOf(ANALYST)));
});
afterAll(() => env.close());

describe('the weekly summary', () => {
  it('is off until turned on in the account', async () => {
    const page = await (await owner.get('/account')).text();
    expect(page).toContain('Email me a summary of my business’s products each Monday');
    expect(page).not.toMatch(/id="f-weekly"[^>]*checked/);
    for (const b of [owner, editor]) expect((await b.post('/account/emails', { replies: 'yes', reviews: 'yes', weekly: 'yes' })).status).toBe(303);
    expect(await (await owner.get('/account')).text()).toMatch(/id="f-weekly"[^>]*checked/);
  });

  it('goes on Monday after 9:00 India time with the week before, to those who asked and can reply, once', async () => {
    // The test clock starts on Monday 21 Dec, 11:30 India time.
    expect(await weekly()).toBeGreaterThan(0);
    const [mail] = g03(OWNER);
    expect(mail!.subject).toMatch(/^Patang CRM this week: \d+ new reviews?$/);
    expect(mail!.text).toContain('PATANG CRM, 14–20 DEC');
    expect(mail!.text).toMatch(/New reviews: \d+\nAverage rating: \d\.\d \(was \d\.\d\)\nWaiting for a reply: \d+/);
    expect(mail!.text).toContain('/business/listings/patang-crm/reviews');
    expect(mail!.text).toContain('/emails/stop/');
    expect(g03(EDITOR)).toHaveLength(1);
    expect(g03(ADMIN)).toHaveLength(0);
    expect(g03(ANALYST)).toHaveLength(0);
    expect(await weekly()).toBe(0);
    expect(g03(OWNER)).toHaveLength(1);
  });

  it('waits for 9:00 the next Monday, and stops for one person with its link', async () => {
    env.clock.advance(7 * DAY - 3 * 3_600_000);
    expect(await weekly()).toBe(0);
    const stop = /(\/emails\/stop\/[^\s)]+)/.exec(g03(OWNER)[0]!.text)![1]!;
    const ask = await (await new Browser(env).get(stop)).text();
    expect(ask).toContain('Stop weekly summaries?');
    expect(await (await new Browser(env).post(stop, {}, { csrf: null })).text()).toContain('We won’t send you weekly summaries.');
    env.clock.advance(3 * 3_600_000);
    expect(await weekly()).toBeGreaterThan(0);
    expect(g03(OWNER)).toHaveLength(1);
    expect(g03(EDITOR)).toHaveLength(2);
    expect(g03(EDITOR)[1]!.text).toContain('PATANG CRM, 21–27 DEC');
  });
});
