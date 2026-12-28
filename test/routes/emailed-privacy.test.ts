/** Requests emailed by a banned member (B22): confirmed only from the account's own address, a copy by a link that works once, a deletion after a second person. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { accountBans, users } from '../../src/modules/identity/tables';
import { dataExports, privacyAsks } from '../../src/modules/privacy/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { staffMembers } from '../../src/modules/staff/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
let env: TestEnv;
let support: Browser;
let lead: Browser;
/** Nobody signed in. */
let anon: Browser;
const ids: Record<string, string> = {};

const drain = () => createEventBus().drainAll(env.deps);
const mail = (who: string) => `${who}@emailedask.example`;
const askOf = async (ref: string) => (await env.deps.db.select().from(privacyAsks).where(eq(privacyAsks.ref, ref)))[0]!;
const userOf = async (who: string) => (await env.deps.db.select().from(users).where(eq(users.id, ids[who]!)))[0];
const sentTo = (who: string, kind: string) => env.mailer.sent.filter((m) => m.to === mail(who) && m.kind === kind);
const linkIn = (text: string, page: 'request' | 'copy' | 'keep') => new RegExp(`/privacy/${page}/[0-9a-f.-]+`).exec(text)?.[0] ?? '';
const setState = (who: string, state: string) => env.deps.db.update(users).set({ state }).where(eq(users.id, ids[who]!));

async function log(by: Browser, who: string, kind: string, received = ''): Promise<{ res: Response; ref: string }> {
  const res = await by.post('/privacy-requests/new', { person: ids[who]!, kind, received });
  await drain();
  return { res, ref: /PR-[0-9A-Z]{6}/.exec(res.headers.get('location') ?? '')?.[0] ?? '' };
}
/** New staff sessions, once the clock has passed the old ones. */
let shift = 0;
async function nextShift() {
  shift++;
  support = await deskBrowser(env, `gita${shift}`, `Gita Rao ${shift}`, 'support');
  lead = await deskBrowser(env, `mohan${shift}`, `Mohan Pillai ${shift}`, 'trust_lead');
}
const newestLink = (who: string) => linkIn(env.mailer.lastTo(mail(who), 'B22')!.text, 'request');

async function banned(who: string, name: string, state = 'banned') {
  await new Browser(env).signIn(mail(who), 'member', name);
  const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', mail(who))));
  ids[who] = u!.id;
  await setState(who, state);
}

beforeAll(async () => {
  env = await makeEnv();
  for (const [who, name] of [['rohan', 'Rohan Vyas'], ['isha', 'Isha Sen'], ['nikhil', 'Nikhil Jain'], ['farah', 'Farah Ali'], ['jaya', 'Jaya Nair']] as const) await banned(who, name);
  await banned('active', 'Active Person', 'active');
  support = await deskBrowser(env, 'lata', 'Lata Rao', 'support');
  lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
  anon = new Browser(env);
});
afterAll(() => env.close());

describe('logging an emailed request', () => {
  it('is for the privacy desk, and only for an account that can’t sign in', async () => {
    const moderator = await deskBrowser(env, 'omar', 'Omar Siddiqui', 'moderator');
    expect((await moderator.get(`/privacy-requests/new?person=${ids.rohan}`)).status).toBe(403);
    expect((await moderator.post('/privacy-requests/new', { person: ids.rohan!, kind: 'emailed_copy' })).status).toBe(403);
    expect((await support.post('/privacy-requests/new', { person: ids.rohan!, kind: 'emailed_copy' }, { csrf: null })).status).toBe(403);
    expect((await support.get(`/privacy-requests/new?person=${uuidv7()}`)).status).toBe(404);
    expect(await (await support.get(`/people/${ids.rohan}`)).text()).toContain(`/privacy-requests/new?person=${ids.rohan}`);
    const form = await (await support.get(`/privacy-requests/new?person=${ids.rohan}`)).text();
    expect(form).toContain('Log an emailed request');
    expect(form).not.toContain(mail('rohan'));

    const { res } = await log(support, 'active', 'emailed_copy');
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('They can sign in, so the request is theirs to make on Your data and privacy.');
    expect(sentTo('active', 'B22')).toHaveLength(0);

    const bad = await log(support, 'rohan', 'nope', '2027-01-01T10:00');
    expect(bad.res.status).toBe(422);
    const html = await bad.res.text();
    expect(html).toContain('Choose what they asked for.');
    expect(html).toContain('It can’t be in the future.');
  });

  it('gives staff one reply for everyone, so it never tells a stranger that an account exists', async () => {
    const list = await (await support.get('/privacy-requests')).text();
    expect(list).toContain('Send everyone this reply, account or not:');
    expect(list).toContain('If this address belongs to a NaiView account that can’t sign in, we’ve emailed it a link');
  });

  it('counts 15 days from when the email came, and sends the link only to the account’s own address', async () => {
    const { res, ref } = await log(support, 'rohan', 'emailed_copy', '2026-12-19T06:00');
    expect(res.headers.get('location')).toBe(`/privacy-requests/${ref}?done=logged`);
    const a = await askOf(ref);
    expect(a.dueAt.getTime() - a.arrivedAt!.getTime()).toBe(15 * DAY);
    expect(a.arrivedAt!.getTime()).toBeLessThan(env.clock.now.getTime() - DAY);
    const b22 = sentTo('rohan', 'B22');
    expect(b22).toHaveLength(1);
    expect(b22[0]!.subject).toBe('Did you ask for a copy of your NaiView data?');
    const page = await (await support.get(`/privacy-requests/${ref}?done=logged`)).text();
    expect(page).toContain('Nothing happens until they confirm.');
    // Staff see that a link went, never the link.
    expect(page).not.toContain('/privacy/request/');
    expect(await (await support.get('/privacy-requests')).text()).toContain('waiting for them to confirm');
    expect((await log(lead, 'rohan', 'emailed_copy')).res.status).toBe(422);
    expect(sentTo('rohan', 'B22')).toHaveLength(1);
  });
});

describe('a copy', () => {
  it('is made only after the link confirms it; opening the link does nothing', async () => {
    const link = newestLink('rohan');
    expect((await anon.get(`${link.slice(0, -1)}${link.endsWith('0') ? '1' : '0'}`)).status).toBe(404);
    const page = await anon.get(link);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    const html = await page.text();
    expect(html).toContain('Is this request yours?');
    expect(html).toContain('noindex');
    await drain();
    expect(await env.deps.db.select().from(dataExports)).toEqual([]);

    expect((await anon.post(link, { answer: 'yes' }, { csrf: null })).status).toBe(403);
    expect(await (await anon.post(link, { answer: 'yes' })).text()).toContain('We’re getting your copy ready');
    expect(await (await anon.post(link, { answer: 'yes' })).text()).toContain('This link has ended');
    await drain();
    expect(await env.deps.db.select().from(dataExports)).toHaveLength(1);
  });

  it('comes by a link that works once, and the file goes with the download', async () => {
    const b02 = sentTo('rohan', 'B02');
    expect(b02).toHaveLength(1);
    expect(b02[0]!.text).toContain('The link works once.');
    expect(b02[0]!.text).not.toContain('sign in');
    expect(b02[0]!.text).toContain('Wed 23 Dec 2026, 6:00 am UTC');
    const link = linkIn(b02[0]!.text, 'copy');
    const [row] = await env.deps.db.select().from(dataExports);
    const key = row!.storeKey!;
    expect(await env.files.get(key)).toBeTruthy();
    // Staff have no way to it on the desk, nor a signed-in stranger by its id.
    expect((await support.get(link)).status).toBe(404);
    const other = new Browser(env);
    await other.signIn('other@emailedask.example', 'member', 'Other Person');
    expect((await other.get(`/account/privacy/copies/${row!.id}`)).headers.get('location')).toBe('/account/privacy#download');

    for (let i = 0; i < 2; i++) expect(await (await anon.get(link)).text()).toContain('Download the ZIP file');
    const [one, two] = await Promise.all([anon.post(link, {}), anon.post(link, {})]);
    const zips = [one, two].filter((r) => r.headers.get('content-type') === 'application/zip');
    expect(zips).toHaveLength(1);
    expect(zips[0]!.headers.get('cache-control')).toBe('private, no-store');
    expect(new Uint8Array(await zips[0]!.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
    expect(await (await anon.get(link)).text()).toContain('This link has ended');
    await drain();
    expect(await env.files.get(key)).toBeFalsy();
    const actions = (await env.deps.db.select().from(auditLog).where(eq(auditLog.target, `user:${ids.rohan}`))).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['data.requested', 'data.downloaded']));
  });

  it('ends after 48 hours unused', async () => {
    await log(support, 'isha', 'emailed_copy');
    await anon.post(newestLink('isha'), { answer: 'yes' });
    await drain();
    const link = linkIn(env.mailer.lastTo(mail('isha'), 'B02')!.text, 'copy');
    env.clock.advance(49 * 3_600_000);
    expect((await anon.post(link, {})).headers.get('content-type')).toContain('text/html');
    await runHousekeeping(env.deps);
    expect((await env.deps.db.select().from(dataExports).where(eq(dataExports.userId, ids.isha!)))[0]).toMatchObject({ status: 'expired', storeKey: null });
  });
});

describe('the identity check', () => {
  it('sends at most 3 links to an address in 30 days, and a new one ends the older', async () => {
    await nextShift();
    const { ref } = await log(support, 'nikhil', 'emailed_copy');
    const first = newestLink('nikhil');
    expect((await support.post(`/privacy-requests/${ref}/resend`, {})).headers.get('location')).toBe(`/privacy-requests/${ref}?done=resent`);
    await drain();
    expect(await (await anon.post(first, { answer: 'yes' })).text()).toContain('This link has ended');
    expect((await log(lead, 'nikhil', 'emailed_delete')).res.status).toBe(303);
    const over = await support.post(`/privacy-requests/${ref}/resend`, {});
    expect(over.status).toBe(422);
    expect(await over.text()).toContain('This address already got 3 links in 30 days.');
    await drain();
    expect(sentTo('nikhil', 'B22')).toHaveLength(3);
  });

  it('lets them say it wasn’t them, which closes it', async () => {
    const b = sentTo('nikhil', 'B22').at(-1)!;
    const ref = /PR-[0-9A-Z]{6}/.exec(b.text)![0];
    expect(await (await anon.post(linkIn(b.text, 'request'), { answer: 'no' })).text()).toContain('Thanks for telling us');
    expect(await askOf(ref)).toMatchObject({ status: 'answered', outcome: 'not_me', confirmedAt: null });
    expect((await userOf('nikhil'))!.deleteAt).toBeNull();
  });

  it('ends by itself when nobody confirms, and the database refuses to call it done', async () => {
    const [open] = await env.deps.db.select().from(privacyAsks).where(eq(privacyAsks.status, 'open'));
    expect(open!.userId).toBe(ids.nikhil);
    await expect(env.deps.db.update(privacyAsks).set({ status: 'answered', outcome: 'done' }).where(eq(privacyAsks.id, open!.id))).rejects.toThrow();
    env.clock.advance(16 * DAY);
    expect(await runHousekeeping(env.deps)).toMatchObject({ privacyUnconfirmed: 1 });
    expect(await askOf(open!.ref)).toMatchObject({ status: 'answered', outcome: 'unconfirmed' });
    await drain();
    expect(sentTo('nikhil', 'B10')).toHaveLength(0);
  });

  it('doesn’t go ahead once the ban is lifted: they sign in and ask there', async () => {
    await nextShift();
    const { ref } = await log(support, 'jaya', 'emailed_copy');
    await setState('jaya', 'active');
    expect(await (await anon.post(newestLink('jaya'), { answer: 'yes' })).text()).toContain('You can sign in again');
    expect((await askOf(ref)).confirmedAt).toBeNull();
    expect((await support.post(`/privacy-requests/${ref}/close`, {})).headers.get('location')).toBe('/privacy-requests?done=closed');
  });
});

describe('a deletion', () => {
  let ref = '';
  let keep = '';

  it('needs their choice about reviews, their yes, and a second person', async () => {
    const [base] = await env.deps.db.select().from(reviews).limit(1);
    const id = uuidv7();
    await env.deps.db.insert(reviews).values({ ...base!, id, publicId: id.replace(/-/g, '').slice(-8), authorId: ids.farah!, status: 'published' });
    ref = (await log(support, 'farah', 'emailed_delete')).ref;
    expect((await lead.post(`/privacy-requests/${ref}/approve`, {})).headers.get('location')).toBe('/privacy-requests?done=gone');
    expect((await userOf('farah'))!.deleteAt).toBeNull();

    const link = newestLink('farah');
    expect((await anon.post(link, { answer: 'yes' })).status).toBe(422);
    expect(await (await anon.post(link, { answer: 'yes', keep: 'keep' })).text()).toContain('A second person on our team checks the request.');
    expect(await askOf(ref)).toMatchObject({ status: 'open', keepReviews: true });
    expect((await userOf('farah'))!.deleteAt).toBeNull();
  });

  it('can’t be approved by the person who logged it, in the page or in the database', async () => {
    expect(await (await support.get(`/privacy-requests/${ref}`)).text()).not.toContain('Approve the deletion');
    const own = await support.post(`/privacy-requests/${ref}/approve`, {});
    expect(own.status).toBe(422);
    expect(await own.text()).toContain('You logged this request, so someone else approves it.');
    const [gita] = await env.deps.db.select().from(staffMembers).where(eq(staffMembers.name, `Gita Rao ${shift}`));
    for (const answeredBy of [gita!.id, null]) {
      await expect(env.deps.db.update(privacyAsks).set({ status: 'answered', outcome: 'done', answeredBy }).where(eq(privacyAsks.ref, ref))).rejects.toThrow();
    }
    const approvals = await (await lead.get('/approvals')).text();
    expect(approvals).toContain(`href="/privacy-requests/${ref}"`);
    const admin = await deskBrowser(env, 'arjun', 'Arjun Das', 'admin');
    expect(await (await admin.get('/approvals')).text()).not.toContain(ref);
    expect((await admin.post(`/privacy-requests/${ref}/approve`, {})).status).toBe(403);
  });

  it('gives the usual 30 days, with a link to keep the account that needs no sign-in', async () => {
    expect((await lead.post(`/privacy-requests/${ref}/approve`, {})).headers.get('location')).toBe('/privacy-requests?done=approved');
    await drain();
    const u = (await userOf('farah'))!;
    expect(u.deleteAt!.getTime()).toBe(env.clock.now.getTime() + 30 * DAY);
    expect(u.deleteKeepReviews).toBe(true);
    const b03 = env.mailer.lastTo(mail('farah'), 'B03')!;
    expect(b03.text).not.toContain('/account/');
    keep = linkIn(b03.text, 'keep');
    const ban = `/account/ban/${ids.farah}.${await env.deps.keys.sign('account-ban', ids.farah!)}`;
    expect(await (await anon.get(ban)).text()).toContain(`href="${keep}"`);

    expect(await (await anon.get(keep)).text()).toContain('Keep your account?');
    expect((await userOf('farah'))!.deleteAt).not.toBeNull();
    expect((await anon.get(`${keep.slice(0, -4)}0000`)).status).toBe(404);
    expect(await (await anon.post(keep, {})).text()).toContain('Your account is kept');
    expect((await userOf('farah'))!.deleteAt).toBeNull();
    await drain();
    expect(env.mailer.lastTo(mail('farah'), 'B05')!.text).toContain('write to privacy@naiview.com');
  });

  it('is turned down with an answer they get word for word', async () => {
    env.clock.advance(60_000);
    const again = (await log(support, 'farah', 'emailed_delete')).ref;
    await anon.post(newestLink('farah'), { answer: 'yes', keep: 'delete' });
    expect((await lead.post(`/privacy-requests/${again}/answer`, { answer: 'no' })).status).toBe(422);
    const answer = 'A court order asks us to keep this account until March. We’ll write again then.';
    expect((await lead.post(`/privacy-requests/${again}/answer`, { answer })).headers.get('location')).toBe('/privacy-requests?done=sent');
    await drain();
    const b10 = env.mailer.lastTo(mail('farah'), 'B10')!;
    expect(b10.text).toContain(answer);
    expect(b10.text).not.toContain('on your privacy page');
  });

  it('an old keep link can’t cancel a newer deletion; an open ban appeal holds the erasure back', async () => {
    env.clock.advance(60_000);
    const third = (await log(support, 'farah', 'emailed_delete')).ref;
    await anon.post(newestLink('farah'), { answer: 'yes', keep: 'delete' });
    await lead.post(`/privacy-requests/${third}/approve`, {});
    await drain();
    expect(await (await anon.post(keep, {})).text()).toContain('This link has ended');
    expect((await userOf('farah'))!.deleteAt).not.toBeNull();

    const [a, b, c] = [uuidv7(), uuidv7(), uuidv7()];
    const now = env.clock.now;
    await env.deps.db.insert(accountBans).values({ id: uuidv7(), publicId: 'farahban', userId: ids.farah!, reason: 'ring', note: 'Six reviews from one device.', state: 'banned', askedBy: a, askedAt: now, decidedBy: b, decidedAt: now, appealBody: 'Not me', appealedAt: now, appealDueAt: now });
    env.clock.advance(28 * DAY);
    await runHousekeeping(env.deps);
    await drain();
    expect(linkIn(env.mailer.lastTo(mail('farah'), 'B04')!.text, 'keep')).toBeTruthy();
    env.clock.advance(3 * DAY);
    expect(await runHousekeeping(env.deps)).toMatchObject({ erased: 0 });
    await env.deps.db.update(accountBans).set({ appealOutcome: 'kept', appealAnswer: 'The ban stands.', appealDecidedBy: c, appealDecidedAt: now }).where(eq(accountBans.userId, ids.farah!));
    expect(await runHousekeeping(env.deps)).toMatchObject({ erased: 1 });
    expect(await userOf('farah')).toBeUndefined();
    expect(await env.deps.db.select().from(privacyAsks).where(eq(privacyAsks.userId, ids.farah!))).toEqual([]);
  });
});
