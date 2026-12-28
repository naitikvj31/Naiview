/** Each email writes its dates in its recipient's own time zone, never in that of whoever set it off. */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CRONS, runHousekeeping, runScheduled } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { removeAccess } from '../../src/modules/staff';
import { staffMembers } from '../../src/modules/staff/tables';
import { emit } from '../../src/platform/store';
import { emailDate, sendEmail } from '../../src/views/email/send';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
/** 8:30 pm UTC on 24 December: already the 25th in India and New Zealand, still the 24th in New York. */
const LATE = new Date('2026-12-24T20:30:00Z');
const DELHI = 'reader-one@example.com';
const YORK = 'reader-two@example.com';
const NOWHERE = 'reader-three@example.com';

let env: TestEnv;
let sender: Browser;

const userOf = async (email: string) => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!;
const zoneOf = async (email: string) => (await userOf(email)).timeZone;
/** Changes with every write to the row, even one that sets the same value. */
const rowVersion = async (email: string) => {
  const res = await env.deps.db.select({ v: sql<string>`xmin::text` }).from(users).where(eq(users.id, (await userOf(email)).id));
  return res[0]!.v;
};
const joined = async (email: string, zone?: string, headers: Record<string, string> = {}): Promise<Browser> => {
  const b = new Browser(env, headers);
  if (zone) b.cookies.set('nv_tz', encodeURIComponent(zone));
  await b.signIn(email);
  return b;
};

beforeAll(async () => {
  env = await makeEnv();
  await joined(DELHI, 'Asia/Kolkata');
  await joined(YORK, 'America/New_York');
  await joined(NOWHERE);
  sender = new Browser(env);
  sender.cookies.set('nv_tz', 'Pacific%2FAuckland');
  await sender.signIn('riya@patangcrm.example', 'business');
});
afterAll(() => env.close());
beforeEach(() => {
  env.clock.now = LATE;
});

describe('the zone we keep', () => {
  it('is stored at sign-in, and written again only when it changes', async () => {
    expect(await zoneOf(DELHI)).toBe('Asia/Kolkata');
    const b = await joined('mover@example.com', 'Asia/Kolkata');
    const before = await rowVersion('mover@example.com');
    await b.get('/account');
    await b.get('/account/privacy');
    expect(await rowVersion('mover@example.com')).toBe(before);
    b.cookies.set('nv_tz', 'Europe%2FBerlin');
    await b.get('/account');
    expect(await zoneOf('mover@example.com')).toBe('Europe/Berlin');
  });

  it('takes a guess from the country only to fill a gap, and never a made-up name', async () => {
    const b = await joined('guess@example.com', undefined, { 'cf-ipcountry': 'IN' });
    expect(await zoneOf('guess@example.com')).toBe('Asia/Kolkata');
    await b.get('/account', { 'cf-ipcountry': 'JP' });
    expect(await zoneOf('guess@example.com')).toBe('Asia/Kolkata');
    b.cookies.set('nv_tz', 'Mars%2FOlympus');
    await b.get('/account');
    expect(await zoneOf('guess@example.com')).toBe('Asia/Kolkata');
    // A country with several zones tells us nothing, so nothing is kept.
    await joined('unsure@example.com', undefined, { 'cf-ipcountry': 'US' });
    expect(await zoneOf('unsure@example.com')).toBeNull();
  });

  it('warns about a new browser in the owner’s zone, not in the new browser’s', async () => {
    env.mailer.sent.length = 0;
    await joined(YORK, 'Pacific/Auckland');
    expect(env.mailer.lastTo(YORK, 'A02')!.text).toContain('24 Dec 2026');
    const b = await joined(YORK, 'America/New_York');
    await b.get('/account');
    expect(await zoneOf(YORK)).toBe('America/New_York');
  });

  it('goes on the desk’s own people too, and goes when they leave', async () => {
    const admin = await deskBrowser(env, 'zoneadmin', 'Asmita Pal', 'admin');
    const b = await deskBrowser(env, 'zoned', 'Zubin Roy', 'trust_lead');
    b.cookies.set('nv_tz', 'Europe%2FLondon');
    await b.get('/');
    const row = async (name: string) => (await env.deps.db.select().from(staffMembers).where(eq(staffMembers.name, name)))[0]!;
    expect((await row('Zubin Roy')).timeZone).toBe('Europe/London');
    env.mailer.sent.length = 0;
    const send = (user: string) => sendEmail(env.deps, `${user}@naiview.com`, 'K14', { firstName: user, caseId: 'GR-1', about: 'A review', due: emailDate(LATE) });
    await send('zoned');
    await send('zoneadmin');
    expect(env.mailer.lastTo('zoned@naiview.com')!.text).toContain('24 Dec 2026');
    // No zone yet: the team's.
    expect(env.mailer.lastTo('zoneadmin@naiview.com')!.text).toContain('25 Dec 2026');
    await admin.get('/');
    expect((await removeAccess(env.deps, (await row('Asmita Pal')).id, (await row('Zubin Roy')).id)).ok).toBe(true);
    expect((await row('Zubin Roy')).timeZone).toBeNull();
  });
});

describe('one event, several readers', () => {
  it('gives each their own day, when a third person’s request delivers it', async () => {
    env.mailer.sent.length = 0;
    const [l] = await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm'));
    const [a, b] = [await userOf(DELHI), await userOf(YORK)];
    await emit(env.deps.db, 'team.handover_done', { vendorId: l!.v, from: a.id, to: b.id, at: LATE.toISOString() }, LATE);
    await sender.post('/account/shortlist/add', { slug: 'patang-crm' });
    expect(env.mailer.lastTo(DELHI, 'F12')!.text).toContain('25 Dec 2026');
    expect(env.mailer.lastTo(YORK, 'F12')!.text).toContain('24 Dec 2026');
    expect(env.mailer.lastTo(YORK, 'F12')!.text).not.toContain('25 Dec 2026');
  });

  it('gives a customer without an account UTC by name, not the business’s day', async () => {
    env.mailer.sent.length = 0;
    const res = await sender.post('/business/listings/patang-crm/invites', { first_name: 'Asha', email: 'customer@shop.example', days: '30', consent: 'yes' });
    expect(res.status).toBe(303);
    // Thirty days on, it is the 23rd in UTC and already the 24th where the business is.
    const mail = env.mailer.lastTo('customer@shop.example', 'E01')!;
    expect(mail.text).toMatch(/23 Jan 2027 \(UTC\)/);
    expect(mail.text).not.toContain('24 Jan 2027');
  });

  it('falls back to UTC by name for an account with no zone, or one this server can’t read', async () => {
    env.mailer.sent.length = 0;
    const send = (to: string) => sendEmail(env.deps, to, 'B04', { firstName: 'Asha', date: emailDate(LATE), keepPath: '/account/delete/cancel' });
    await send(NOWHERE);
    expect(env.mailer.lastTo(NOWHERE)!.text).toContain('24 Dec 2026 (UTC)');
    await env.deps.db.update(users).set({ timeZone: 'Not/A_Zone' }).where(eq(users.id, (await userOf(NOWHERE)).id));
    await send(NOWHERE);
    expect(env.mailer.lastTo(NOWHERE)!.text).toContain('24 Dec 2026 (UTC)');
  });
});

describe('emails nobody’s request sends', () => {
  it('uses the recipient’s zone when a cron sends it', async () => {
    env.mailer.sent.length = 0;
    const deleteAt = new Date(LATE.getTime() + 2 * DAY);
    for (const email of [DELHI, YORK]) await env.deps.db.update(users).set({ deleteAt, deleteKeepReviews: true }).where(eq(users.id, (await userOf(email)).id));
    await runHousekeeping(env.deps);
    await runScheduled(env.deps, CRONS.deliver);
    expect(env.mailer.lastTo(DELHI, 'B04')!.text).toContain('27 Dec 2026');
    expect(env.mailer.lastTo(YORK, 'B04')!.text).toContain('26 Dec 2026');
  });
});
