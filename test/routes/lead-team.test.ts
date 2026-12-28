/**
 * Requests shared out in a team: rules pick who gets a new one, owners and admins give them out, whoever has one keeps a
 * follow-up date and a private note, and leaving the team hands open ones back.
 */
import { and, eq, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { eraseLeadsOf, leadsExport, returnLeadsOf } from '../../src/modules/commerce';
import { leadRulePeople, leadRules, leads } from '../../src/modules/commerce/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const OWNER = 'riya@patangcrm.example';
const BASE = '/business/listings/patang-crm/leads';
let env: TestEnv;
let riya: Browser;
let dev: Browser;
let tara: Browser;
let vendorId: string;
let listingId: string;
let people = 0;
const ids: Record<string, string> = {};

const deliver = () => createEventBus().drainAll(env.deps);
const idOf = async (name: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.displayName, name)))[0]!.id;

async function teammate(email: string, name: string, role: string) {
  const b = new Browser(env);
  await b.signIn(email, 'business', name);
  ids[name] = await idOf(name);
  await env.deps.db
    .insert(vendorMembers)
    .values({ vendorId, userId: ids[name], role, status: 'active' })
    .onConflictDoUpdate({ target: [vendorMembers.vendorId, vendorMembers.userId], set: { role, status: 'active' } });
  return b;
}

/** A new buyer sends a request; the row it made comes back. */
async function ask(more: Record<string, string> = {}, slug = 'patang-crm') {
  const n = ++people;
  const b = new Browser(env);
  const email = `asker${n}@askers${n}.example`;
  await b.signIn(email, 'member', `Asker ${n}`);
  const res = await b.post(`/products/${slug}/demo`, { kind: 'demo', company: `Shop ${n}`, message: 'Show me the inbox.', consent: 'yes', ...more });
  if (res.status !== 303) return { res, b, email, row: undefined as never };
  const publicId = new URL(res.headers.get('location')!, 'http://x').searchParams.get('sent')!;
  return { res, b, email, row: await rowOf(publicId) };
}
const rowOf = async (publicId: string) => (await env.deps.db.select().from(leads).where(eq(leads.publicId, publicId)))[0]!;
const give = (b: Browser, publicId: string, to: string) => b.post(`${BASE}/${publicId}/assign`, { to });
const actions = async (action: string) => (await env.deps.db.select().from(auditLog).where(eq(auditLog.action, action))).length;

beforeAll(async () => {
  env = await makeEnv();
  const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
  vendorId = l!.vendorId!;
  listingId = l!.id;
  await env.deps.db.update(listings).set({ attributes: { ...l!.attributes, languages: ['English', 'Hindi'] } }).where(eq(listings.id, listingId));
  riya = new Browser(env);
  await riya.signIn(OWNER, 'business', 'Riya Kapoor');
  ids.Riya = await idOf('Riya Kapoor');
  dev = await teammate('dev@patangcrm.example', 'Dev Mehta', 'editor');
  tara = await teammate('tara@patangcrm.example', 'Tara Sen', 'editor');
});
afterAll(() => env.close());

describe('giving a request to a teammate', () => {
  let publicId: string;

  it('asks the buyer for company size and language, and takes only what is on the list', async () => {
    const page = await (await (await ask({ consent: '' })).b.get('/products/patang-crm/demo')).text();
    expect(page).toContain('Company size');
    expect(page).toContain('Language for the call');
    const wrong = await ask({ size: '7', language: 'Klingon' });
    expect(wrong.res.status).toBe(422);
    const { row } = await ask({ size: '11-50', language: 'Hindi' });
    publicId = row.publicId;
    expect(row.assignedTo).toBeNull();
    const seen = await (await riya.get(`${BASE}/${publicId}`)).text();
    expect(seen).toContain('11-50 people');
    expect(seen).toContain('Hindi');
  });

  it('is hidden from an editor until it is theirs, and only owners and admins give it', async () => {
    expect((await dev.get(`${BASE}/${publicId}`)).status).toBe(404);
    expect((await give(dev, publicId, ids['Dev Mehta']!)).status).toBe(404);
    env.mailer.sent.length = 0;
    expect((await give(riya, publicId, ids['Dev Mehta']!)).status).toBe(303);
    expect((await rowOf(publicId)).assignedTo).toBe(ids['Dev Mehta']);
    await deliver();
    const mail = env.mailer.lastTo('dev@patangcrm.example', 'H18');
    expect(mail?.subject).toBe('Yours to answer: product demo of Patang CRM');
    expect(mail?.text).toContain(`${BASE}/${publicId}`);
    const page = await (await dev.get(`${BASE}/${publicId}`)).text();
    expect(page).toContain('mailto:asker');
    expect(page).not.toContain('Who has it');
    expect((await tara.get(`${BASE}/${publicId}`)).status).toBe(404);
    expect(await (await dev.get(BASE)).text()).toContain(publicId);
    expect(await (await tara.get(BASE)).text()).not.toContain(publicId);
  });

  it('takes only an active owner, admin or editor of this business', async () => {
    const arvind = new Browser(env);
    await arvind.signIn('arvind@meghdoot.example', 'business');
    const [other] = await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, 'meghdoot-crm'));
    const [outsider] = await env.deps.db.select({ id: vendorMembers.userId }).from(vendorMembers).where(eq(vendorMembers.vendorId, other!.v!));
    const asha = await teammate('asha@patangcrm.example', 'Asha Pillai', 'analyst');
    for (const to of [outsider!.id, ids['Asha Pillai']!, 'not-a-person']) expect((await give(riya, publicId, to)).status).toBe(404);
    expect((await give(arvind, publicId, outsider!.id)).status).toBe(404);
    expect((await asha.get('/business/my-day')).status).toBe(404);
    expect((await rowOf(publicId)).assignedTo).toBe(ids['Dev Mehta']);
  });

  it('keeps a follow-up date and an encrypted private note, and says who can read the note', async () => {
    const page = await (await dev.get(`${BASE}/${publicId}`)).text();
    expect(page).toContain('it goes in the copy of their data they can download');
    for (const followUp of ['2026-12-20', '2026-02-30', '2028-01-01', 'soon']) expect((await dev.post(`${BASE}/${publicId}/plan`, { followUp, note: 'Kept text' })).status).toBe(422);
    const long = await dev.post(`${BASE}/${publicId}/plan`, { followUp: '', note: 'x'.repeat(1001) });
    expect(long.status).toBe(422);
    expect((await tara.post(`${BASE}/${publicId}/plan`, { followUp: '', note: 'Mine now' })).status).toBe(404);
    expect((await dev.post(`${BASE}/${publicId}/plan`, { followUp: '2026-12-23', note: 'Wants two offices on one plan.' })).status).toBe(303);
    const row = await rowOf(publicId);
    expect(row.followUpOn).toBe('2026-12-23');
    expect(row.noteEnc).not.toContain('offices');
    expect(await (await dev.get(`${BASE}/${publicId}`)).text()).toContain('Wants two offices on one plan.');
    const log = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'lead.planned'));
    expect(JSON.stringify(log)).not.toContain('offices');
  });

  it('lists it in My day: later, then due, then late', async () => {
    const section = async (b: Browser, id: string) => (await (await b.get('/business/my-day')).text()).split(`aria-labelledby="${id}"`)[1]!.split('</section>')[0]!;
    expect(await section(dev, 'later')).toContain(publicId);
    expect(await section(dev, 'due')).not.toContain(publicId);
    env.clock.advance(2 * DAY);
    expect(await section(dev, 'due')).toContain('Today');
    env.clock.advance(DAY);
    expect(await section(dev, 'due')).toContain('1 day late');
    // The date stays valid after it passes, so the note can still change.
    expect((await dev.post(`${BASE}/${publicId}/plan`, { followUp: '2026-12-23', note: 'Called twice.' })).status).toBe(303);
    // Someone else's list doesn't have it, and owners see what nobody has.
    expect(await (await tara.get('/business/my-day')).text()).not.toContain(publicId);
    expect(await (await tara.get('/business/my-day')).text()).not.toContain('Nobody has these');
    const { row } = await ask();
    expect(await section(riya, 'free')).toContain(row.publicId);
    expect(await section(riya, 'free')).not.toContain(publicId);
    expect(await (await riya.get('/business')).text()).toContain('href="/business/my-day"');
  });

  it('puts the note in the buyer’s download, and wipes it when they withdraw', async () => {
    const buyerId = (await rowOf(publicId)).buyerId!;
    expect((await leadsExport(env.deps, buyerId))[0]).toMatchObject({ businessNote: 'Called twice.', followUpOn: '2026-12-23', details: { size: '11-50', language: 'Hindi' } });
    await env.deps.db.transaction((tx) => eraseLeadsOf(tx, buyerId, env.clock.now));
    expect(await rowOf(publicId)).toMatchObject({ detailsEnc: null, noteEnc: null, followUpOn: null, buyerId: null });
    expect((await dev.post(`${BASE}/${publicId}/plan`, { followUp: '', note: 'Back again' })).status).toBe(404);

    const { b, row } = await ask();
    await riya.post(`${BASE}/${row.publicId}/plan`, { followUp: '2026-12-30', note: 'Private words' });
    await b.post(`/account/requests/${row.publicId}/withdraw`, {});
    expect(await rowOf(row.publicId)).toMatchObject({ status: 'withdrawn', noteEnc: null, followUpOn: null });
    // The database refuses a note on a request whose details are gone.
    await expect(env.deps.db.update(leads).set({ noteEnc: 'x' }).where(eq(leads.id, row.id))).rejects.toThrow();
  });

  it('drops the follow-up when the request is closed', async () => {
    const { row } = await ask();
    await riya.post(`${BASE}/${row.publicId}/plan`, { followUp: '2026-12-30', note: 'Signed.' });
    await riya.post(`${BASE}/${row.publicId}/status`, { status: 'won' });
    expect((await rowOf(row.publicId)).followUpOn).toBeNull();
    expect(await (await riya.get(`${BASE}/${row.publicId}`)).text()).not.toContain('Follow up on');
  });
});

describe('rules for new requests', () => {
  const RULES = `${BASE}/rules`;
  const rules = () => env.deps.db.select().from(leadRules).where(eq(leadRules.vendorId, vendorId)).orderBy(leadRules.position);

  it('are for owners and admins, and need someone from the team', async () => {
    for (const b of [dev, tara]) expect((await b.get(RULES)).status).toBe(404);
    expect((await dev.post(RULES, { who: ids['Dev Mehta']! })).status).toBe(404);
    expect((await riya.get(RULES)).status).toBe(200);
    expect((await riya.post(RULES, { size: '11-50' })).status).toBe(422);
    expect((await riya.post(RULES, { size: '7', who: ids['Dev Mehta']! })).status).toBe(422);
    expect((await riya.post(RULES, { who: ids['Asha Pillai']! })).status).toBe(422);
    expect(await rules()).toEqual([]);
  });

  it('the first match wins, and Try it says who without using a turn', async () => {
    await riya.post(RULES, { language: 'Hindi', who: ids['Tara Sen']! });
    await riya.post(RULES, { size: '11-50', who: ids['Dev Mehta']! });
    const tryIt = async (q: string) => (await (await riya.get(`${RULES}?try=1&${q}`)).text()).replace(/&#39;/g, '’');
    expect(await tryIt('size=11-50&language=Hindi')).toContain('Rule 1 gives it to Tara Sen.');
    expect(await tryIt('size=11-50')).toContain('Rule 2 gives it to Dev Mehta.');
    expect(await tryIt('size=1000%2B')).toContain('No rule matches.');
    expect((await env.deps.db.select().from(leadRulePeople)).every((p) => p.lastTurn === 0)).toBe(true);

    await riya.post(`${RULES}/${(await rules())[1]!.id}/up`, {});
    expect(await tryIt('size=11-50&language=Hindi')).toContain('Rule 1 gives it to Dev Mehta.');
    env.mailer.sent.length = 0;
    const { row } = await ask({ size: '11-50', language: 'Hindi' });
    expect(row.assignedTo).toBe(ids['Dev Mehta']);
    await deliver();
    expect(env.mailer.lastTo('dev@patangcrm.example', 'H18')).toBeTruthy();
    expect(env.mailer.lastTo('dev@patangcrm.example', 'H01')).toBeFalsy();
    expect(env.mailer.lastTo(OWNER, 'H01')).toBeTruthy();
    expect((await ask({ size: '1000+' })).row.assignedTo).toBeNull();
  });

  it('another business can’t touch them', async () => {
    const arvind = new Browser(env);
    await arvind.signIn('arvind@meghdoot.example', 'business');
    const id = (await rules())[0]!.id;
    expect((await arvind.get(RULES)).status).toBe(404);
    expect((await arvind.post(`/business/listings/meghdoot-crm/leads/rules/${id}/remove`, {})).status).toBe(404);
    expect((await riya.post(`${RULES}/nope/remove`, {})).status).toBe(404);
    expect((await rules()).length).toBe(2);
  });

  it('a group takes turns, and someone who left is passed over', async () => {
    for (const x of await rules()) await riya.post(`${RULES}/${x.id}/remove`, {});
    expect(await rules()).toEqual([]);
    expect(await env.deps.db.select().from(leadRulePeople)).toEqual([]);
    await riya.post(RULES, { product: listingId, who: ids['Dev Mehta']! });
    const [rule] = await rules();
    await env.deps.db.insert(leadRulePeople).values({ ruleId: rule!.id, userId: ids['Tara Sen']!, position: 1 });
    const got = [];
    for (let i = 0; i < 4; i++) got.push((await ask()).row.assignedTo);
    expect(got).toEqual([ids['Dev Mehta'], ids['Tara Sen'], ids['Dev Mehta'], ids['Tara Sen']]);
    expect(await (await riya.get(RULES)).text()).toContain('Takes turns: Dev Mehta, Tara Sen');
  });
});

describe('leaving the team', () => {
  it('hands back what they had open, and ends their place in the rules', async () => {
    const mine = and(eq(leads.assignedTo, ids['Dev Mehta']!), eq(leads.vendorId, vendorId));
    const [closed] = await env.deps.db.select().from(leads).where(and(mine, isNotNull(leads.detailsEnc)));
    await dev.post(`${BASE}/${closed!.publicId}/status`, { status: 'lost' });
    const before = (await env.deps.db.select().from(leads).where(mine)).length;
    expect(before).toBeGreaterThan(1);
    const n = await actions('lead.handed_back');
    expect((await riya.post(`/business/team/${vendorId}/people/${ids['Dev Mehta']}/remove`, { confirm: 'yes' })).status).toBeLessThan(400);
    const [m] = await env.deps.db.select().from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, ids['Dev Mehta']!)));
    expect(m!.status).toBe('removed');
    // At once: no access and no new requests.
    expect((await dev.get('/business/my-day')).status).toBe(404);
    expect((await ask()).row.assignedTo).toBe(ids['Tara Sen']);
    await deliver();
    expect((await env.deps.db.select().from(leads).where(mine)).map((r) => r.status)).toEqual(['lost']);
    expect(await actions('lead.handed_back')).toBe(n + before - 1);
    expect(await env.deps.db.select().from(leadRulePeople).where(eq(leadRulePeople.userId, ids['Dev Mehta']!))).toEqual([]);
  });

  it('so does a role that sees no contact details, and an erased account', async () => {
    const tarasLeads = () => env.deps.db.select().from(leads).where(eq(leads.assignedTo, ids['Tara Sen']!));
    expect((await tarasLeads()).length).toBeGreaterThan(0);
    await riya.post(`/business/team/${vendorId}/people/${ids['Tara Sen']}/role`, { role: 'analyst' });
    await deliver();
    expect(await tarasLeads()).toEqual([]);
    expect(await (await riya.get(`${BASE}/rules`)).text()).toContain('Nobody left on it, so it is skipped.');
    const { row } = await ask();
    expect(row.assignedTo).toBeNull();
    await give(riya, row.publicId, ids.Riya!);
    await env.deps.db.transaction((tx) => returnLeadsOf(tx, ids.Riya!, env.clock.now));
    expect((await rowOf(row.publicId)).assignedTo).toBeNull();
  });

  it('a year later the note goes with the details', async () => {
    const { row } = await ask();
    await riya.post(`${BASE}/${row.publicId}/plan`, { followUp: '', note: 'Old note' });
    env.clock.advance(366 * DAY);
    await runHousekeeping(env.deps);
    expect(await rowOf(row.publicId)).toMatchObject({ detailsEnc: null, noteEnc: null });
  });
});
