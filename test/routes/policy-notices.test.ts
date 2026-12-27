/** Policy notices (B16, B17, B21): announced on the desk, approved by a second person, emailed in batches, shown on the pages. */
import { and, count, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CRONS, createEventBus, runScheduled } from '../../src/app';
import { users } from '../../src/modules/identity/tables';
import { NOTICE, sendNotices, sweepNotices } from '../../src/modules/notices';
import { announcements, followers } from '../../src/modules/notices/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog, outbox } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const PAGE = '/trust/subprocessors';
const CHANGES = 'Backups are kept for 14 days, down from 30.\nScam reports are kept for 6 months, down from a year.';
const SUB = { company: 'Mailrelay Systems', purpose: 'Sends NaiView’s emails', data: 'Email addresses and what each email says', region: 'India' };

let env: TestEnv;
let vikram: Browser;
let ana: Browser;
let mod: Browser;

const done = (res: Response) => new URL(res.headers.get('location')!, 'http://x').searchParams.get('done');
const refOf = (res: Response) => new URL(res.headers.get('location')!, 'http://x').hash.slice(1);
const rowOf = async (ref: string) => (await env.deps.db.select().from(announcements).where(eq(announcements.ref, ref)))[0]!;
const drain = async () => {
  while ((await createEventBus().drainAll(env.deps)) > 0);
};
const linkIn = (text: string, path: string) => new URL(new RegExp(`https?://[^\\s)>]+${path}[^\\s)>]*`).exec(text)![0]).pathname;

async function announcePolicy(b: Browser, over: Record<string, string> = {}): Promise<string> {
  const res = await b.post('/policy-notices/policy', { doc: 'privacy', changes: CHANGES, policy_date: '2027-01-25', ...over });
  expect(res.status, await res.clone().text()).toBe(303);
  expect(done(res)).toBe('announced');
  return refOf(res);
}

beforeAll(async () => {
  env = await makeEnv();
  vikram = await deskBrowser(env, 'vikram', 'Vikram Rao', 'trust_lead');
  ana = await deskBrowser(env, 'ana', 'Ana Roy', 'admin');
  mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
});
afterAll(() => env.close());

describe('policy notices on the desk', () => {
  it('is for trust leads and admins, under Legal and policy', async () => {
    expect((await mod.get('/policy-notices')).status).toBe(403);
    const html = await (await vikram.get('/policy-notices')).text();
    expect(html).toContain('Nothing announced yet.');
    expect(html).toContain('href="/policy-notices"');
    expect(html).toContain('20 Jan 2027 or later, 30 days from approval.');
  });

  it('needs a date at least 30 days away, and a few short lines', async () => {
    const soon = await vikram.post('/policy-notices/policy', { doc: 'privacy', changes: CHANGES, policy_date: '2027-01-19' });
    expect(soon.status).toBe(422);
    expect(await soon.text()).toContain('Pick 20 Jan 2027 or later, so everyone gets 30 days’ notice.');
    const long = await vikram.post('/policy-notices/policy', { doc: 'terms', changes: 'a\nb\nc\nd\ne\nf', policy_date: '2027-02-01' });
    expect(await long.text()).toContain('Keep it to 5 lines.');
    const sub = await vikram.post('/policy-notices/subprocessor', { ...SUB, company: '', sub_date: 'soon' });
    const text = await sub.text();
    expect(text).toContain('Enter the company’s name.');
    expect(text).toContain('Enter the date it takes effect.');
    expect(await env.deps.db.select().from(announcements)).toHaveLength(0);
  });

  it('waits for a second person: never the one who announced it, not even straight in the database', async () => {
    const ref = await announcePolicy(vikram);
    expect(ref).toMatch(/^PN-[0-9A-Z]{6}$/);
    expect(await rowOf(ref)).toMatchObject({ kind: 'privacy', status: 'waiting', effectiveOn: '2027-01-25', changes: CHANGES.split('\n') });
    expect(done(await vikram.post(`/policy-notices/${ref}/approve`, {}))).toBe('same');
    expect((await rowOf(ref)).status).toBe('waiting');
    // Nothing shows or goes out while it waits.
    expect(await (await new Browser(env).get('/privacy')).text()).not.toContain('This notice changes on');
    const mine = await (await vikram.get('/policy-notices')).text();
    expect(mine).not.toContain(`Approve ${ref}`);
    expect(mine).toContain(`aria-label="Withdraw ${ref}"`);

    const row = await rowOf(ref);
    await expect(env.deps.db.update(announcements).set({ status: 'approved', decidedBy: row.createdBy }).where(eq(announcements.id, row.id))).rejects.toThrow();

    // Approvals: the other person sees it, the one who asked doesn't count it.
    const list = await (await ana.get('/approvals')).text();
    expect(list).toContain('Policy notice');
    expect(list).toContain('Changes to the privacy notice on 25 Jan 2027');
    expect(list).toContain(`href="/policy-notices#${ref}"`);
    expect(list).toContain('Announcing a change to the terms, the privacy notice or the subprocessors');

    const purged = env.edge.purged.length;
    const res = await ana.post(`/policy-notices/${ref}/approve`, {});
    expect(done(res)).toBe('approved');
    expect(await rowOf(ref)).toMatchObject({ status: 'approved', sentAt: null });
    await drain();
    expect(env.edge.purged.slice(purged)).toContainEqual(['policies']);
    const actions = (await env.deps.db.select({ a: auditLog.action }).from(auditLog).where(eq(auditLog.target, `notice:${ref}`))).map((r) => r.a);
    expect(actions).toEqual(['notices.announced', 'notices.approved']);

    const page = await (await new Browser(env).get('/privacy')).text();
    expect(page).toContain('This notice changes on 25 Jan 2027');
    expect(page).toContain('Scam reports are kept for 6 months, down from a year.');
    expect(await (await new Browser(env).get('/terms')).text()).not.toContain('These terms change on');
    expect(done(await vikram.post(`/policy-notices/${ref}/withdraw`, {}))).toBe('gone');
  });

  it('refuses an approval once the date is under 30 days away, and either person can withdraw', async () => {
    const ref = await announcePolicy(vikram, { doc: 'terms', policy_date: '2027-01-20' });
    // As if it waited a day: the first allowed date is now one day short of 30 days' notice.
    await env.deps.db.update(announcements).set({ effectiveOn: '2027-01-19' }).where(eq(announcements.ref, ref));
    expect(done(await ana.post(`/policy-notices/${ref}/approve`, {}))).toBe('late');
    expect(await (await ana.get('/policy-notices?done=late')).text()).toContain('Withdraw it and announce it again with a later date.');
    expect(done(await ana.post(`/policy-notices/${ref}/withdraw`, {}))).toBe('withdrawn');
    expect(await rowOf(ref)).toMatchObject({ status: 'withdrawn', sentAt: null, sent: 0 });
  });
});

describe('sending B16', () => {
  it('goes to every active member account once, a batch at a time, and never to others', async () => {
    const extra = NOTICE.batch + 30;
    const rows = await Promise.all(
      Array.from({ length: extra }, async (_, i) => {
        const email = `reader${i}@example.com`;
        return { id: uuidv7(), emailHash: await env.deps.keys.hash('email', email), emailEnc: await env.deps.keys.encrypt(email), emailDomain: 'example.com', state: 'active', displayName: `Reader ${i}` };
      }),
    );
    await env.deps.db.insert(users).values(rows);
    await env.deps.db.insert(users).values([
      { id: uuidv7(), emailHash: await env.deps.keys.hash('email', 'gone@example.com'), emailEnc: await env.deps.keys.encrypt('gone@example.com'), emailDomain: 'example.com', state: 'suspended' },
      { id: uuidv7(), emailHash: await env.deps.keys.hash('email', 'half@example.com'), emailEnc: await env.deps.keys.encrypt('half@example.com'), emailDomain: 'example.com', state: 'pending_details' },
    ]);
    const [{ n }] = (await env.deps.db.select({ n: count() }).from(users).where(and(eq(users.state, 'active'), eq(users.kind, 'member')))) as [{ n: number }];
    const active = Number(n);
    const [ref] = (await env.deps.db.select({ ref: announcements.ref }).from(announcements).where(eq(announcements.status, 'approved'))).map((r) => r.ref);

    const first = await sendNotices(env.deps);
    expect(first.policyEmails).toBe(NOTICE.batch);
    expect((await rowOf(ref!)).sentAt).toBeNull();
    const second = await sendNotices(env.deps);
    expect(second.policyEmails).toBe(active - NOTICE.batch);
    expect((await rowOf(ref!)).sentAt).not.toBeNull();
    expect((await sendNotices(env.deps)).policyEmails).toBe(0);
    const queued = await env.deps.db.select({ p: outbox.payload }).from(outbox).where(eq(outbox.topic, 'notices.policy_due'));
    expect(new Set(queued.map((q) => (q.p as { to: string }).to)).size).toBe(active);
    expect(queued).toHaveLength(active);

    const before = env.mailer.sent.length;
    await drain();
    const b16 = env.mailer.sent.slice(before).filter((m) => m.kind === 'B16');
    expect(b16).toHaveLength(active);
    expect(new Set(b16.map((m) => m.to)).size).toBe(active);
    expect(b16.some((m) => m.to === 'gone@example.com' || m.to === 'half@example.com')).toBe(false);
    const one = env.mailer.lastTo('reader7@example.com', 'B16')!;
    expect(one.subject).toBe('Changes to our privacy notice on 25 Jan 2027');
    expect(one.text).toContain('Hi Reader, from 25 Jan 2027, these changes apply:');
    expect(one.text).toContain('Backups are kept for 14 days, down from 30.');
    expect(one.text).toContain('/privacy#changes');
    expect(one.text).toContain('/account/privacy#delete');
    expect((await rowOf(ref!)).sent).toBe(active);
    const desk = await (await vikram.get('/policy-notices')).text();
    expect(desk).toContain(`Emailed ${active.toLocaleString('en-US')} people`);
  });

  it('stops showing on the page once the change is in effect', async () => {
    env.clock.advance(35 * DAY);
    try {
      expect(await (await new Browser(env).get('/privacy')).text()).not.toContain('This notice changes on');
    } finally {
      env.clock.advance(-35 * DAY);
    }
  });
});

describe('following subprocessors (B21, B17)', () => {
  const follow = (b: Browser, email: string) => b.post(`${PAGE}/follow`, { email });

  it('is a public page with the current list, how to object, and a sign-up', async () => {
    const res = await new Browser(env).get(PAGE);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Amazon Web Services (Amazon SES)');
    expect(html).toContain('id="object"');
    expect(html).toContain('href="/trust/grievance"');
    expect(html).toContain('href="/account/privacy#ask"');
    expect(html).toContain(`action="${PAGE}/follow"`);
    expect(html).not.toContain('>Coming<');
    expect(html).toContain('<meta name="robots" content="index, follow"');
  });

  it('confirms an address by a link sent to it, and keeps it encrypted', async () => {
    const b = new Browser(env);
    const res = await follow(b, 'Asha@Example.com');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${PAGE}?asked=1#follow`);
    expect(await (await b.get(`${PAGE}?asked=1`)).text()).toContain('If that address doesn’t get these emails yet, a link to confirm it is on its way.');
    const mail = env.mailer.lastTo('asha@example.com', 'B21')!;
    expect(mail.subject).toBe('Confirm your NaiView subprocessor emails');
    expect(mail.unsubscribeUrl).toBeUndefined();
    const [row] = await env.deps.db.select().from(followers);
    expect(row!.emailEnc).not.toContain('asha');
    expect(row!.confirmedAt).toBeNull();

    const link = linkIn(mail.text, `${PAGE}/confirm/`);
    const ask = await b.get(link);
    expect(ask.status).toBe(200);
    expect(await ask.text()).toContain('Get subprocessor emails?');
    // Opening the link alone confirms nothing; a mail scanner can't sign anyone up.
    expect((await env.deps.db.select().from(followers))[0]!.confirmedAt).toBeNull();
    const ok = await b.post(link, {});
    expect(await ok.text()).toContain('You’re on the list');
    expect((await env.deps.db.select().from(followers))[0]!.confirmedAt).not.toBeNull();
    expect((await b.get(link)).status).toBe(410);
    expect((await b.post(link, {})).status).toBe(410);
  });

  it('answers the same for a new, waiting or confirmed address, and sends a confirmed one nothing', async () => {
    const before = env.mailer.sent.filter((m) => m.kind === 'B21').length;
    const confirmed = await follow(new Browser(env), 'asha@example.com');
    const fresh = await follow(new Browser(env), 'ravi@example.com');
    expect([confirmed.status, fresh.status]).toEqual([303, 303]);
    expect(confirmed.headers.get('location')).toBe(fresh.headers.get('location'));
    expect(await confirmed.text()).toBe(await fresh.text());
    const b21 = env.mailer.sent.filter((m) => m.kind === 'B21').slice(before);
    expect(b21.map((m) => m.to)).toEqual(['ravi@example.com']);

    // Asking again sends a new link; the old one stops working.
    const oldLink = linkIn(b21[0]!.text, `${PAGE}/confirm/`);
    await follow(new Browser(env), 'ravi@example.com');
    const newLink = linkIn(env.mailer.lastTo('ravi@example.com', 'B21')!.text, `${PAGE}/confirm/`);
    expect(newLink).not.toBe(oldLink);
    expect((await new Browser(env).get(oldLink)).status).toBe(410);
    expect((await new Browser(env).get(newLink)).status).toBe(200);
  });

  it('takes 3 links a day to one address and 5 sign-ups an hour from one connection', async () => {
    const count = () => env.mailer.sent.filter((m) => m.kind === 'B21' && m.to === 'flood@example.com').length;
    for (let i = 0; i < NOTICE.perAddressDay + 2; i++) expect((await follow(new Browser(env), 'flood@example.com')).status).toBe(303);
    expect(count()).toBe(NOTICE.perAddressDay);

    const one = new Browser(env);
    for (let i = 0; i < NOTICE.perIpHour; i++) expect((await follow(one, `ip${i}@example.com`)).status).toBe(303);
    const refused = await follow(one, 'ip-last@example.com');
    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain('Too many sign-ups from this connection.');
    expect(env.mailer.lastTo('ip-last@example.com', 'B21')).toBeUndefined();
    const bad = await follow(new Browser(env), 'not an email');
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Enter an email address, like name@example.com.');
  });

  it('emails a new subprocessor to confirmed followers only, lists it, and stops in one click', async () => {
    const res = await vikram.post('/policy-notices/subprocessor', { ...SUB, sub_date: '2027-01-27' });
    expect(done(res)).toBe('announced');
    const ref = refOf(res);
    expect(await (await new Browser(env).get(PAGE)).text()).not.toContain('Mailrelay Systems');
    expect(done(await ana.post(`/policy-notices/${ref}/approve`, {}))).toBe('approved');

    const page = await (await new Browser(env).get(PAGE)).text();
    expect(page).toContain('>Coming<');
    expect(page).toContain('Mailrelay Systems');
    expect(page).toContain('27 Jan 2027');

    // The outbox's own 5-minute run queues the batch and sends it.
    const before = env.mailer.sent.length;
    await runScheduled(env.deps, CRONS.deliver);
    const b17 = env.mailer.sent.slice(before).filter((m) => m.kind === 'B17');
    expect(b17.map((m) => m.to)).toEqual(['asha@example.com']);
    expect(b17[0]!.subject).toBe('NaiView will add a subprocessor on 27 Jan 2027');
    expect(b17[0]!.text).toContain('/trust/subprocessors#object');
    const stop = new URL(b17[0]!.unsubscribeUrl!).pathname;
    expect(stop).toMatch(/^\/trust\/subprocessors\/stop\/[0-9a-f-]{36}\.[0-9a-f]{32}$/);
    expect((await sendNotices(env.deps)).subprocessorEmails).toBe(0);

    const b = new Browser(env);
    expect(await (await b.get(stop)).text()).toContain('Stop subprocessor emails?');
    expect((await b.get(`${stop.slice(0, -1)}${stop.endsWith('0') ? '1' : '0'}`)).status).toBe(404);
    // A mail provider's one-click POST comes from elsewhere, with no form token.
    const gone = await b.post(stop, {}, { csrf: null, headers: { origin: 'https://mail.example' } });
    expect(gone.status).toBe(200);
    expect(await gone.text()).toContain('You won’t get these emails');
    expect(await env.deps.db.select().from(followers).where(eq(followers.emailHash, await env.deps.keys.hash('follow-email', 'asha@example.com')))).toHaveLength(0);
    expect((await b.post(stop, {}, { csrf: null })).status).toBe(200);
    expect(await env.deps.db.select({ a: auditLog.action }).from(auditLog).where(and(eq(auditLog.action, 'notices.follow_stopped')))).toHaveLength(1);

    // On its date it joins the list.
    env.clock.advance(40 * DAY);
    try {
      const later = await (await new Browser(env).get(PAGE)).text();
      expect(later).not.toContain('>Coming<');
      expect(later).toContain('Mailrelay Systems');
      expect(later).toContain('Since');
    } finally {
      env.clock.advance(-40 * DAY);
    }
  });

  it('deletes addresses nobody confirmed within 3 days', async () => {
    const waiting = (await env.deps.db.select().from(followers)).filter((f) => !f.confirmedAt).length;
    expect(waiting).toBeGreaterThan(0);
    expect((await sweepNotices({ ...env.deps, now: () => new Date(env.clock.now.getTime() + 2 * DAY) })).unconfirmedFollowers).toBe(0);
    expect((await sweepNotices({ ...env.deps, now: () => new Date(env.clock.now.getTime() + 3 * DAY + 60_000) })).unconfirmedFollowers).toBe(waiting);
    expect((await env.deps.db.select().from(followers)).filter((f) => !f.confirmedAt)).toHaveLength(0);
  });
});
