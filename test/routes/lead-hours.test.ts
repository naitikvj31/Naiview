/**
 * Lead rules with working hours (V02): a request nobody takes passes to the next person of its rule after 15 working
 * minutes, the buyer hears when a closed business answers again, each person has a daily limit, and a rule can change.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, CRONS, runScheduled } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { leadRulePeople, leadRules, leads } from '../../src/modules/commerce/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const BASE = '/business/listings/patang-crm/leads';
const MIN = 60_000;
let env: TestEnv;
let riya: Browser;
let dev: Browser;
let tara: Browser;
let vendorId: string;
let people = 0;
const ids: Record<string, string> = {};

const deliver = () => createEventBus().drainAll(env.deps);
const tick = () => runScheduled(env.deps, CRONS.deliver);
const mails = (to: string, kind: string) => env.mailer.sent.filter((m) => m.to === to && m.kind === kind);
const idOf = async (name: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.displayName, name)))[0]!.id;
const week = (from: string, to: string) => Object.fromEntries(Array.from({ length: 7 }, (_, i) => [[`from-${i}`, i < 5 ? from : ''], [`to-${i}`, i < 5 ? to : '']]).flat());
const rowOf = async (publicId: string) => (await env.deps.db.select().from(leads).where(eq(leads.publicId, publicId)))[0]!;
const rules = () => env.deps.db.select().from(leadRules).where(eq(leadRules.vendorId, vendorId)).orderBy(leadRules.position);

async function teammate(email: string, name: string) {
  const b = new Browser(env);
  await b.signIn(email, 'business', name);
  ids[name] = await idOf(name);
  await env.deps.db.insert(vendorMembers).values({ vendorId, userId: ids[name], role: 'editor', status: 'active' }).onConflictDoUpdate({ target: [vendorMembers.vendorId, vendorMembers.userId], set: { role: 'editor', status: 'active' } });
  return b;
}

/** A new buyer asks for prices; the request it made comes back. */
async function ask(more: Record<string, string> = {}) {
  const n = ++people;
  const b = new Browser(env);
  const email = `asker${n}@askers${n}.example`;
  await b.signIn(email, 'member', `Asker ${n}`);
  const res = await b.post('/products/patang-crm/demo', { kind: 'pricing', company: `Shop ${n}`, message: 'What does it cost for 6 people?', consent: 'yes', ...more });
  expect(res.status).toBe(303);
  return { email, row: await rowOf(new URL(res.headers.get('location')!, 'http://x').searchParams.get('sent')!) };
}

beforeAll(async () => {
  env = await makeEnv(); // Monday 21 Dec 2026, 11:30 am in India
  const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
  vendorId = l!.vendorId!;
  riya = new Browser(env);
  await riya.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  dev = await teammate('dev@patangcrm.example', 'Dev Mehta');
  tara = await teammate('tara@patangcrm.example', 'Tara Sen');
  expect((await riya.post(`${BASE}/rules`, [['who', ids['Dev Mehta']!], ['who', ids['Tara Sen']!]])).status).toBe(303);
});
afterAll(() => env.close());

describe('working hours', () => {
  it('are for owners and admins, and need a time zone from the list', async () => {
    expect((await dev.get(`${BASE}/team`)).status).toBe(404);
    expect((await dev.post(`${BASE}/team`, { zone: 'Asia/Kolkata', ...week('09:30', '17:30'), passOn: 'yes' })).status).toBe(404);
    const wrong = await riya.post(`${BASE}/team`, { zone: 'Mars/Base', ...week('09:30', '17:30'), passOn: 'yes' });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('Choose a time zone from the list.');
    expect((await riya.post(`${BASE}/team`, { zone: 'Asia/Kolkata', ...week('09:30', '17:30'), passOn: 'yes' })).headers.get('location')).toBe(`${BASE}/team?done=hours`);
    expect((await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'lead_hours.saved'))).length).toBe(1);
    const day = await (await dev.get('/business/my-day')).text();
    expect(day).toContain('Reply to a new request within 1 hour, Monday to Friday, 09:30 to 17:30 (India time).');
    expect(day).toContain('One you don’t take within 15 working minutes goes to the next person.');
  });

  it('pass a request nobody takes to the next person of its rule after 15 minutes, then to nobody', async () => {
    const { row } = await ask();
    const first = row.assignedTo!;
    const second = first === ids['Dev Mehta'] ? ids['Tara Sen']! : ids['Dev Mehta']!;
    expect(row.passAt).toEqual(new Date(env.clock.now.getTime() + 15 * MIN));
    await deliver();
    const firstEmail = first === ids['Dev Mehta'] ? 'dev@patangcrm.example' : 'tara@patangcrm.example';
    expect(mails(firstEmail, 'H18')[0]!.text).toContain('press I’ve got this by');

    env.clock.advance(10 * MIN);
    await tick();
    expect((await rowOf(row.publicId)).assignedTo).toBe(first);
    env.clock.advance(6 * MIN);
    await tick();
    const passed = await rowOf(row.publicId);
    expect(passed).toMatchObject({ assignedTo: second, passedBy: [first] });
    const secondEmail = first === ids['Dev Mehta'] ? 'tara@patangcrm.example' : 'dev@patangcrm.example';
    expect(mails(secondEmail, 'H18')).toHaveLength(1);
    env.clock.advance(16 * MIN);
    await tick();
    expect(await rowOf(row.publicId)).toMatchObject({ assignedTo: null, passAt: null });
    expect((await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'lead.passed_on'))).length).toBe(2);
  });

  it('stop passing on once the person says I’ve got this, or answers', async () => {
    const { row } = await ask();
    const holder = row.assignedTo === ids['Dev Mehta'] ? dev : tara;
    const other = holder === dev ? tara : dev;
    expect((await other.post(`${BASE}/${row.publicId}/accept`, {})).status).toBe(404);
    expect((await holder.post(`${BASE}/${row.publicId}/accept`, {})).headers.get('location')).toBe(`${BASE}/${row.publicId}?saved=yours`);
    env.clock.advance(20 * MIN);
    await tick();
    expect(await rowOf(row.publicId)).toMatchObject({ assignedTo: row.assignedTo, passAt: null });
  });

  it('tell the buyer when a closed business answers again, and count the 15 minutes from opening', async () => {
    env.clock.now = new Date('2026-12-25T13:00:00Z'); // Friday, 6:30 pm in India
    const { email, row } = await ask();
    expect(row.passAt).toEqual(new Date('2026-12-28T04:15:00Z')); // Monday, 9:45 am in India
    await deliver();
    expect(mails(email, 'H03')[0]!.text).toContain('They’re closed now, and answer again from Mon 28 Dec 2026, 4:00 am UTC.');
  });
});

describe('daily limits', () => {
  it('skip someone who has had as many requests today as they may get', async () => {
    env.clock.now = new Date('2026-12-28T05:00:00Z'); // Monday, 10:30 am in India
    const limits = `${BASE}/team/limits`;
    const caps = (devCap: string) => [['who', ids['Dev Mehta']!], [`demos-${ids['Dev Mehta']}`, '4'], [`requests-${ids['Dev Mehta']}`, devCap], ['who', ids['Tara Sen']!], [`demos-${ids['Tara Sen']}`, '4'], [`requests-${ids['Tara Sen']}`, '']] as [string, string][];
    const wrong = await riya.post(limits, caps('0'));
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('Requests a day: a number from 1 to 100, or empty for no limit.');
    expect((await riya.post(limits, caps('1'))).status).toBe(303);
    const got = [];
    for (let i = 0; i < 4; i++) got.push((await ask()).row.assignedTo);
    expect(got.filter((x) => x === ids['Dev Mehta'])).toHaveLength(1);
    expect(got.filter((x) => x === ids['Tara Sen'])).toHaveLength(3);
    const tryIt = await (await riya.get(`${BASE}/rules?try=1`)).text();
    expect(tryIt).toContain('Tara Sen');
  });
});

describe('editing a rule', () => {
  it('changes it where it stands, for owners and admins only', async () => {
    const [rule] = await rules();
    expect((await tara.post(`${BASE}/rules/${rule!.id}`, { size: '201-1000', who: ids['Tara Sen']! })).status).toBe(404);
    expect((await riya.post(`${BASE}/rules/00000000-0000-0000-0000-000000000000`, { size: '201-1000', who: ids['Tara Sen']! })).status).toBe(404);
    expect((await riya.post(`${BASE}/rules/${rule!.id}`, { size: '201-1000' })).status).toBe(422);
    const page = await (await riya.get(`${BASE}/rules?edit=${rule!.id}`)).text();
    expect(page).toContain(`action="${BASE}/rules/${rule!.id}"`);
    expect((await riya.post(`${BASE}/rules/${rule!.id}`, { size: '201-1000', who: ids['Tara Sen']! })).headers.get('location')).toBe(`${BASE}/rules?done=changed`);
    const [after] = await rules();
    expect(after).toMatchObject({ id: rule!.id, position: rule!.position, size: '201-1000' });
    expect((await env.deps.db.select().from(leadRulePeople).where(eq(leadRulePeople.ruleId, rule!.id))).map((p) => p.userId)).toEqual([ids['Tara Sen']]);
    expect((await ask({ size: '201-1000' })).row.assignedTo).toBe(ids['Tara Sen']);
    expect((await ask({ size: '11-50' })).row.assignedTo).toBeNull();
  });
});
