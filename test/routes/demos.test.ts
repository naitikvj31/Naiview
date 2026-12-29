/**
 * Demos at a set time (B04, S08, V01, V04): a business's hours, a host's own link, a buyer booking a free time, both
 * sides moving or cancelling it, reminders, and what happened. Nothing is charged.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, CRONS, runScheduled } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { eraseLeadsOf, returnLeadsOf } from '../../src/modules/commerce';
import { demoSlots, demos, leads } from '../../src/modules/commerce/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { Browser, failFirst, makeEnv, type TestEnv } from '../helpers';

const LINK = 'https://meet.google.com/abc-defg-hij';
const HOURS = '/business/listings/patang-crm/leads/hours';
const BOOK = '/products/patang-crm/demo';
const DAY = 86_400_000;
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
const setClock = (iso: string) => {
  env.clock.now = new Date(iso);
};
const idOf = async (name: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.displayName, name)))[0]!.id;
const week = (from: string, to: string) => Object.fromEntries(Array.from({ length: 7 }, (_, i) => [[`from-${i}`, i < 5 ? from : ''], [`to-${i}`, i < 5 ? to : '']]).flat());
const demoOf = async (publicId: string) => (await env.deps.db.select().from(demos).where(eq(demos.publicId, publicId)))[0]!;
const idFrom = (res: Response) => /\/account\/demos\/([0-9a-z]+)\?done=booked$/.exec(res.headers.get('location') ?? '')?.[1] ?? '';
const actions = async (action: string) => (await env.deps.db.select().from(auditLog).where(eq(auditLog.action, action))).length;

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

async function buyer() {
  const n = ++people;
  const b = new Browser(env);
  const email = `buyer${n}@northwind${n}.example`;
  await b.signIn(email, 'member', `Kavya Nair${n}`);
  return { b, email };
}
const book = (b: Browser, at: string, more: Record<string, string> = {}) => b.post(BOOK, { at, kind: 'demo', company: 'Northwind Traders', message: 'Show me the GST inbox.', consent: 'yes', ...more });

/** A buyer with a demo at that time. */
async function booked(at: string) {
  const who = await buyer();
  const res = await book(who.b, at);
  expect(res.status).toBe(303);
  return { ...who, id: idFrom(res) };
}

beforeAll(async () => {
  env = await makeEnv(); // Monday 21 Dec 2026, 6:00 UTC: 11:30 am in India
  const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
  vendorId = l!.vendorId!;
  riya = new Browser(env);
  await riya.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  ids.Riya = await idOf('Riya Kapoor');
  dev = await teammate('dev@patangcrm.example', 'Dev Mehta', 'editor');
  tara = await teammate('tara@patangcrm.example', 'Tara Sen', 'editor');
});
afterAll(() => env.close());

describe('demo times', () => {
  it('keeps the request form while a listing has no hours, or nobody to host', async () => {
    const { b } = await buyer();
    expect(await (await b.get(BOOK)).text()).toContain('Send request');
    expect((await tara.get(HOURS)).status).toBe(404);
    const saved = await riya.post(HOURS, { zone: 'Asia/Kolkata', ...week('10:00', '13:00'), minutes: '30', notice: '2' });
    expect(saved.headers.get('location')).toBe(`${HOURS}?done=saved`);
    expect(await actions('demo_hours.saved')).toBe(1);
    const page = await (await b.get(BOOK)).text();
    expect(page).toContain('Send request');
    expect(page).not.toContain('?at=');
    const wrong = await riya.post(HOURS, { zone: 'Asia/Kolkata', ...week('10:00', '09:00'), minutes: '25', notice: '2' });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('Monday: end after you start.');
  });

  it('takes a host’s own meeting link only when it is safe to send buyers to', async () => {
    const bad = await dev.post('/business/my-day/link', { vendor: vendorId, link: 'http://meet.google.com/abc-defg-hij' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Use a secure link that starts with https://');
    expect((await dev.post('/business/my-day/link', { vendor: '00000000-0000-0000-0000-000000000000', link: LINK })).status).toBe(404);
    expect((await dev.post('/business/my-day/link', { vendor: vendorId, link: LINK })).headers.get('location')).toBe('/business/my-day/link?done=saved');
    // Only its owner sees it again.
    expect(await (await dev.get('/business/my-day/link')).text()).toContain(LINK);
    expect(await (await riya.get(HOURS)).text()).not.toContain(LINK);
    expect(await actions('demo_link.saved')).toBe(1);
  });

  let first: Awaited<ReturnType<typeof booked>>;

  it('shows free times in the buyer’s own zone, and books one with the host the rules pick', async () => {
    const { b, email } = await buyer();
    const page = await (await b.get(BOOK)).text();
    expect(page).toContain('?at=2026-12-22T04:30Z'); // Tuesday, 10 am in India: nothing today is 2 hours away
    expect(page).not.toContain('?at=2026-12-21');
    const ny = await (await b.get(`${BOOK}?tz=America/New_York`)).text();
    expect(ny).toContain('Mon 21 Dec');
    expect(ny).toContain('11:30 pm');
    const form = await (await b.get(`${BOOK}?at=2026-12-22T04:30Z`)).text();
    expect(form).toContain('name="at" value="2026-12-22T04:30Z"');
    expect(form).toContain('Confirm booking');
    expect((await book(b, '2026-12-22T04:30Z', { consent: '' })).status).toBe(422);
    const res = await book(b, '2026-12-22T04:30Z');
    first = { b, email, id: idFrom(res) };
    expect(first.id).not.toBe('');
    const d = await demoOf(first.id);
    expect(d).toMatchObject({ hostId: ids['Dev Mehta'], status: 'booked', startsAt: new Date('2026-12-22T04:30:00Z'), endsAt: new Date('2026-12-22T05:00:00Z') });
    const [lead] = await env.deps.db.select().from(leads).where(eq(leads.id, d.leadId));
    expect(lead).toMatchObject({ kind: 'demo', status: 'contacted', assignedTo: ids['Dev Mehta'], passAt: null });

    await deliver();
    expect(mails(email, 'H04')).toHaveLength(1);
    const h05 = mails('dev@patangcrm.example', 'H05');
    expect(h05).toHaveLength(1);
    expect(h05[0]!.text).toContain('Show me the GST inbox.');
    expect(h05[0]!.text).toContain('/calendar.ics');
    for (const kind of ['H01', 'H03', 'H18']) expect(env.mailer.sent.filter((m) => m.kind === kind)).toHaveLength(0);
    for (const m of env.mailer.sent) expect(m.text).not.toContain(LINK);
    const mine = await (await b.get(`/account/demos/${first.id}?done=booked`)).text();
    expect(mine).toContain('Booked. We emailed you both');
    expect(mine).not.toContain(LINK);
    // One open request a business: the demo page says so instead of a second booking.
    expect(await (await b.get(BOOK)).text()).toContain(`/account/demos/${first.id}`);
  });

  let taken: Awaited<ReturnType<typeof booked>>;

  it('gives a time two buyers press at once to only one, and the database refuses a double booking too', async () => {
    const [x, y] = [await buyer(), await buyer()];
    const both = await Promise.all([book(x.b, '2026-12-22T05:00Z'), book(y.b, '2026-12-22T05:00Z')]);
    expect(both.map((r) => r.status).sort()).toEqual([303, 422]);
    const lost = both.find((r) => r.status === 422)!;
    expect(await lost.text()).toContain('Someone just took that time.');
    const won = both.findIndex((r) => r.status === 303);
    taken = { ...[x, y][won]!, id: idFrom(both[won]!) };
    expect(await env.deps.db.select().from(demos).where(and(eq(demos.startsAt, new Date('2026-12-22T05:00:00Z')), eq(demos.status, 'booked')))).toHaveLength(1);

    const a = await demoOf(first.id);
    // The second quarter hour of the 5:00 demo, and a time that isn't on a quarter.
    await expect(env.deps.db.insert(demoSlots).values({ hostId: a.hostId!, at: new Date('2026-12-22T05:15:00Z'), demoId: a.id })).rejects.toThrow();
    await expect(env.deps.db.insert(demoSlots).values({ hostId: a.hostId!, at: new Date('2026-12-22T09:07:00Z'), demoId: a.id })).rejects.toThrow();
    expect(await (await x.b.get(BOOK)).text()).not.toContain('?at=2026-12-22T05:00Z');
  });

  it('moves a demo for either side to a free time of the same host, and tells both', async () => {
    const before = env.mailer.sent.length;
    const moved = await first.b.post(`/account/demos/${first.id}/move`, { at: '2026-12-22T06:00Z' });
    expect(moved.headers.get('location')).toBe(`/account/demos/${first.id}?done=moved`);
    expect(await demoOf(first.id)).toMatchObject({ startsAt: new Date('2026-12-22T06:00:00Z'), version: 1 });
    expect(await (await taken.b.get(`/account/demos/${taken.id}/move`)).text()).toContain('?at=2026-12-22T04:30Z');
    const clash = await first.b.post(`/account/demos/${first.id}/move`, { at: '2026-12-22T05:00Z' });
    expect(clash.status).toBe(409);
    expect(await clash.text()).toContain('That time is taken.');
    await deliver();
    const h08 = env.mailer.sent.slice(before).filter((m) => m.kind === 'H08');
    expect(h08.map((m) => m.to).sort()).toEqual(['dev@patangcrm.example', first.email].sort());
    expect(h08.find((m) => m.to === first.email)!.text).toContain('Hi Kavya, you moved your Patang CRM demo.');

    expect((await dev.post(`/business/demos/${first.id}/move`, { at: '2026-12-22T04:30Z' })).status).toBe(303);
    const ics = await first.b.get(`/account/demos/${first.id}/calendar.ics`);
    expect(ics.headers.get('content-type')).toContain('text/calendar');
    const file = await ics.text();
    expect(file).toContain('DTSTART:20261222T043000Z');
    expect(file).toContain('SEQUENCE:2');
    expect(file).not.toContain(LINK);
  });

  it('keeps each demo to its two sides and the business’s owners and admins', async () => {
    const other = await buyer();
    for (const p of ['', '/join', '/calendar.ics', '/move']) expect((await other.b.get(`/account/demos/${first.id}${p}`)).status).toBe(404);
    expect((await other.b.post(`/account/demos/${first.id}/cancel`, { note: '' })).status).toBe(404);
    expect((await tara.get(`/business/demos/${first.id}`)).status).toBe(404);
    expect((await tara.post(`/business/demos/${first.id}/cancel`, { note: '' })).status).toBe(404);
    const owner = await (await riya.get(`/business/demos/${first.id}`)).text();
    expect(owner).toContain('Show me the GST inbox.');
    expect(owner).toContain('Only Dev Mehta and the buyer can join.');
    const early = await first.b.get(`/account/demos/${first.id}/join`);
    expect(early.status).toBe(409);
    expect(await early.text()).toMatch(/If it should be open, ask [^<]+ to check the meeting link\./);
  });

  it('cancels for either side, with a note that goes only in the email, and the buyer can book again', async () => {
    const before = env.mailer.sent.length;
    expect((await dev.post(`/business/demos/${taken.id}/cancel`, { note: 'I am unwell today, sorry.' })).headers.get('location')).toBe(`/business/demos/${taken.id}?done=cancelled`);
    expect(await demoOf(taken.id)).toMatchObject({ status: 'cancelled', cancelledBy: 'business' });
    expect(await env.deps.db.select().from(demoSlots).where(eq(demoSlots.demoId, (await demoOf(taken.id)).id))).toHaveLength(0);
    await deliver();
    const h09 = env.mailer.sent.slice(before).filter((m) => m.kind === 'H09');
    expect(h09.map((m) => m.to).sort()).toEqual(['dev@patangcrm.example', taken.email].sort());
    expect(h09.find((m) => m.to === taken.email)!.text).toContain('I am unwell today, sorry.');
    expect(JSON.stringify(await env.deps.db.select().from(demos))).not.toContain('unwell');

    const page = await (await taken.b.get(`/account/demos/${taken.id}`)).text();
    expect(page).toContain('Book another time');
    const again = await taken.b.post(`/account/demos/${taken.id}/move`, { at: '2026-12-23T04:30Z' });
    expect(again.headers.get('location')).toBe(`/account/demos/${taken.id}?done=booked`);
    await deliver();
    expect(mails(taken.email, 'H04')).toHaveLength(2);
    expect((await taken.b.post(`/account/demos/${taken.id}/cancel`, { note: '' })).status).toBe(303);
    expect((await taken.b.post(`/account/demos/${taken.id}/cancel`, { note: '' })).status).toBe(200); // already cancelled: the page says how it stands
  });

  it('sends each email once, even when the mail service fails the first time', async () => {
    const h05 = mails('dev@patangcrm.example', 'H05').length;
    const late = await booked('2026-12-22T05:30Z');
    await createEventBus().drainAll(failFirst(env.deps, 'H04'));
    await deliver();
    expect(mails(late.email, 'H04')).toHaveLength(1);
    expect(mails('dev@patangcrm.example', 'H05')).toHaveLength(h05 + 1);
  });

  it('keeps to each host’s daily limit', async () => {
    const limits = '/business/listings/patang-crm/leads/team/limits';
    const wrong = await riya.post(limits, [['who', ids['Dev Mehta']!], [`demos-${ids['Dev Mehta']}`, '30'], [`requests-${ids['Dev Mehta']}`, '']]);
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('Demos a day: a number from 0 to 20.');
    expect((await tara.post(limits, [['who', ids['Dev Mehta']!], [`demos-${ids['Dev Mehta']}`, '2']])).status).toBe(404);
    expect((await riya.post(limits, [['who', ids['Dev Mehta']!], [`demos-${ids['Dev Mehta']}`, '2'], [`requests-${ids['Dev Mehta']}`, '']])).status).toBe(303);
    const page = await (await (await buyer()).b.get(BOOK)).text();
    expect(page).not.toContain('?at=2026-12-22T'); // Dev has 2 on Tuesday
    expect(page).toContain('?at=2026-12-23T04:30Z');
    expect((await riya.post(limits, [['who', ids['Dev Mehta']!], [`demos-${ids['Dev Mehta']}`, '4'], [`requests-${ids['Dev Mehta']}`, '']])).status).toBe(303);
  });

  it('reminds both a day and an hour before, opens the call only around its time, then asks the buyer', async () => {
    const soon = await booked('2026-12-24T04:30Z'); // Thursday, 10 am in India
    await deliver();
    setClock('2026-12-23T05:00:00Z');
    await tick();
    await tick();
    expect(mails(soon.email, 'H06')).toHaveLength(1);
    expect(mails('dev@patangcrm.example', 'H06').length).toBeGreaterThanOrEqual(1);
    setClock('2026-12-24T03:45:00Z');
    await tick();
    expect(mails(soon.email, 'H07')).toHaveLength(1);
    expect((await soon.b.get(`/account/demos/${soon.id}/join`)).headers.get('location')).toBe(LINK);
    expect((await dev.get(`/business/demos/${soon.id}/join`)).headers.get('location')).toBe(LINK);
    const notHost = await riya.get(`/business/demos/${soon.id}/join`);
    expect(notHost.status).toBe(409);
    expect(await notHost.text()).toContain('Only Dev Mehta and the buyer can join.');
    expect((await dev.post(`/business/demos/${soon.id}/outcome`, { outcome: 'held' })).status).toBe(404); // not started yet

    const day = await (await dev.get('/business/my-day')).text();
    expect(day).toContain('Show me the GST inbox.');

    setClock('2026-12-24T07:05:00Z');
    await tick();
    expect(mails(soon.email, 'H19')).toHaveLength(1);
    expect((await soon.b.post(`/account/demos/${soon.id}/happened`, { happened: 'maybe' })).status).toBe(404);
    expect((await dev.post(`/business/demos/${soon.id}/outcome`, { outcome: 'held' })).headers.get('location')).toBe(`/business/demos/${soon.id}?done=said`);
    expect((await soon.b.post(`/account/demos/${soon.id}/happened`, { happened: 'yes' })).headers.get('location')).toBe(`/account/demos/${soon.id}?done=said`);
    expect(await (await soon.b.get(`/account/demos/${soon.id}`)).text()).toContain('Held');
    expect((await soon.b.get(`/account/demos/${soon.id}/join`)).status).toBe(409);
  });

  it('counts a demo nobody disputed as held after 7 days, and one the buyer says didn’t happen as not held', async () => {
    expect(await (await dev.get('/business/my-day')).text()).toContain(`/business/demos/${first.id}`); // to mark, late
    expect((await dev.post(`/business/demos/${first.id}/outcome`, { outcome: 'held' })).status).toBe(303);
    expect(await (await dev.get('/business/my-day')).text()).not.toContain(`/business/demos/${first.id}`);
    setClock(new Date(new Date('2026-12-22T05:00:00Z').getTime() + 7 * DAY + 60_000).toISOString());
    expect(await (await first.b.get(`/account/demos/${first.id}`)).text()).toContain('Held');
    expect((await dev.post(`/business/demos/${first.id}/outcome`, { outcome: 'no_show' })).status).toBe(404); // the week is over
  });

  it('lists a listing’s demos as upcoming, past and cancelled: all of them for owners, their own for a host', async () => {
    const past = await (await riya.get('/business/listings/patang-crm/demos?tab=past')).text();
    expect(past).toContain(`/business/demos/${first.id}`);
    expect(past).toContain('It happened');
    expect(past).toContain('Not marked yet');
    expect(past).toContain('Edit availability');
    expect(await (await riya.get('/business/listings/patang-crm/demos?tab=cancelled')).text()).toContain(`/business/demos/${taken.id}`);
    const host = await (await tara.get('/business/listings/patang-crm/demos?tab=past')).text();
    expect(host).toContain('You see the demos you host.');
    expect(host).not.toContain(`/business/demos/${first.id}`);
    expect(host).not.toContain('Edit availability');
    const stranger = new Browser(env);
    await stranger.signIn('arvind@meghdoot.example', 'business', 'Arvind Menon');
    expect((await stranger.get('/business/listings/patang-crm/demos')).status).toBe(404);
  });

  it('gives a booked demo to someone else only if they take demos and are free then', async () => {
    setClock('2027-01-04T06:00:00Z'); // Monday
    const mine = await booked('2027-01-05T05:00Z');
    const lead = (await env.deps.db.select().from(leads).where(eq(leads.id, (await demoOf(mine.id)).leadId)))[0]!;
    const assign = (to: string) => riya.post(`/business/listings/patang-crm/leads/${lead.publicId}/assign`, { to });
    const busy = await assign(ids['Tara Sen']!);
    expect(busy.status).toBe(422);
    expect(await busy.text()).toContain('This request has a demo booked.');
    expect((await tara.post('/business/my-day/link', { vendor: vendorId, link: 'https://zoom.us/j/5550001111' })).status).toBe(303);
    expect((await assign(ids['Tara Sen']!)).status).toBe(303);
    expect(await demoOf(mine.id)).toMatchObject({ status: 'booked', hostId: ids['Tara Sen'] });
    await deliver();
    expect(mails('tara@patangcrm.example', 'H05')).toHaveLength(1);
    expect((await assign(ids['Dev Mehta']!)).status).toBe(303);
  });

  it('cancels a demo to come when the buyer withdraws, hands others over when a host leaves, and erases the buyer', async () => {
    const leadOf = async (id: string) => (await env.deps.db.select().from(leads).where(eq(leads.id, (await demoOf(id)).leadId)))[0]!;
    const one = await booked('2027-01-05T04:30Z');
    const two = await booked('2027-01-05T06:00Z');
    expect((await riya.post(`/business/listings/patang-crm/leads/${(await leadOf(two.id)).publicId}/assign`, { to: ids['Dev Mehta']! })).status).toBe(303);
    await deliver();
    const before = env.mailer.sent.length;
    const host = (await demoOf(one.id)).hostId === ids['Tara Sen'] ? 'tara@patangcrm.example' : 'dev@patangcrm.example';
    expect((await one.b.post(`/account/requests/${(await leadOf(one.id)).publicId}/withdraw`, {})).status).toBe(303);
    expect(await demoOf(one.id)).toMatchObject({ status: 'cancelled', cancelledBy: 'buyer' });
    await deliver();
    expect(env.mailer.sent.slice(before).filter((m) => m.kind === 'H09').map((m) => m.to)).toEqual([host]);

    const h05 = mails('tara@patangcrm.example', 'H05').length;
    await env.deps.db.transaction((tx) => returnLeadsOf(tx, ids['Dev Mehta']!, env.deps.now()));
    expect(await demoOf(two.id)).toMatchObject({ status: 'booked', hostId: ids['Tara Sen'] });
    expect((await leadOf(two.id)).assignedTo).toBe(ids['Tara Sen']);
    await deliver();
    expect(mails('tara@patangcrm.example', 'H05')).toHaveLength(h05 + 2); // this one, and the one given back to Dev before

    const buyerId = (await demoOf(two.id)).buyerId!;
    await env.deps.db.transaction((tx) => eraseLeadsOf(tx, buyerId, env.deps.now()));
    expect(await demoOf(two.id)).toMatchObject({ status: 'cancelled', buyerId: null });
  });

  it('goes back to the request form when the business stops demo times', async () => {
    expect((await riya.post(`${HOURS}/stop`, {})).headers.get('location')).toBe(`${HOURS}?done=stopped`);
    expect(await (await (await buyer()).b.get(BOOK)).text()).toContain('Send request');
  });
});
