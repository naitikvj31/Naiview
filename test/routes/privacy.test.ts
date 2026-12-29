/**
 * Screens Y01 and Y02 (sections 58 and 59): a copy of your data and deleting your account, each behind a fresh code.
 * Who can reach what, the code's limits, the twice-in-30-days rule, the 30 days to change your mind, and the erasure.
 */
import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listingStats } from '../../src/modules/discovery/tables';
import { confirmations, sessions, users } from '../../src/modules/identity/tables';
import { reviewLinks } from '../../src/modules/invites/tables';
import { type LedgerEntry, replayLedger } from '../../src/modules/privacy';
import { dataExports } from '../../src/modules/privacy/tables';
import { helpfulVotes, reviews } from '../../src/modules/reviews/tables';
import { shortlistItems } from '../../src/modules/shortlists/tables';
import { auditLog, outbox } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
let env: TestEnv;

beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const userOf = async (email: string) => {
  const hash = await env.deps.keys.hash('email', email);
  return (await env.deps.db.select().from(users).where(eq(users.emailHash, hash)))[0];
};
const liveOf = (id: string) => env.deps.db.select().from(reviews).where(and(eq(reviews.authorId, id), eq(reviews.status, 'published')));
const codeIn = (email: string) => /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A23')?.text ?? '')![1]!;
const confirmPath = (res: Response) => {
  const to = res.headers.get('location') ?? '';
  expect(to).toMatch(/^\/account\/privacy\/confirm\/[0-9a-f-]{36}$/);
  return to;
};
const housekeeping = async () => {
  const counts = await runHousekeeping(env.deps);
  await createEventBus().drainAll(env.deps);
  return counts;
};

/** The files in a stored (uncompressed) ZIP, by name. */
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Map<string, Uint8Array>();
  let at = 0;
  while (v.getUint32(at, true) === 0x04034b50) {
    const size = v.getUint32(at + 18, true);
    const nameLen = v.getUint16(at + 26, true);
    const extra = v.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLen));
    const start = at + 30 + nameLen + extra;
    out.set(name, bytes.subarray(start, start + size));
    at = start + size;
  }
  return out;
}
const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

describe('your data and privacy page', () => {
  it('asks a signed-out visitor to sign in, and shows a member what we keep and their choices', async () => {
    const anon = await new Browser(env).get('/account/privacy');
    expect(anon.status).toBe(303);
    expect(anon.headers.get('location')).toMatch(/^\/signin\?as=member&next=%2Faccount%2Fprivacy/);

    const email = env.sample.reviewerEmails[0]!;
    const b = new Browser(env);
    await b.signIn(email);
    const res = await b.get('/account/privacy');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    for (const s of ['What we keep', 'Download your data', 'Delete your account', 'Type DELETE to confirm', 'in India, the Data Protection Board', 'Ask us about your data']) expect(html).toContain(s);
    const live = (await liveOf((await userOf(email))!.id)).length;
    expect(live).toBeGreaterThan(0);
    expect(html).toContain(live === 1 ? 'Your published review' : `Your ${live} published reviews`);
    // The account page and the footer lead here.
    const account = await (await b.get('/account')).text();
    expect(account).toContain('href="/account/privacy"');
    expect(account).toContain('id="devices"');
  });

  it('tells the only owner of a business to hand it over first, and starts nothing', async () => {
    const owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
    const html = await (await owner.get('/account/privacy')).text();
    expect(html).toContain('You’re the only owner of');
    expect(html).not.toContain('Type DELETE to confirm');
    const sent = env.mailer.sent.length;
    const res = await owner.post('/account/privacy/delete', { keep: 'keep', word: 'DELETE' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/account/privacy#delete');
    expect(env.mailer.sent.length).toBe(sent);
  });
});

describe('download your data', () => {
  const email = () => env.sample.reviewerEmails[1]!;
  let b: Browser;
  let copyPath = '';

  beforeAll(async () => {
    b = new Browser(env);
    await b.signIn(email());
  });

  it('needs at least one part, and a fresh code that names the download', async () => {
    const none = await b.post('/account/privacy/download', {});
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('Choose at least one part to download.');

    const res = await b.post('/account/privacy/download', [['part', 'account'], ['part', 'reviews'], ['part', 'signins'], ['part', 'nonsense']]);
    const path = confirmPath(res);
    const mail = env.mailer.lastTo(email(), 'A23')!;
    expect(mail.subject).toMatch(/^\d{6} is your code to download your data$/);
    const page = await (await b.get(path)).text();
    expect(page).toContain('Download your data');
    expect(page).toContain('A ZIP file of your account, reviews and sign-in history.');

    // Another browser signed in as the same person can't use this confirmation: it belongs to the session that asked.
    const other = new Browser(env);
    await other.signIn(email());
    const elsewhere = await other.post(path, { code: codeIn(email()) });
    expect(elsewhere.status).toBe(303);
    expect(elsewhere.headers.get('location')).toBe('/account/privacy');

    const wrong = await b.post(path, { code: codeIn(email()) === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('That code isn’t right. 4 tries left.');

    const ok = await b.post(path, { code: codeIn(email()) });
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toBe('/account/privacy?done=copy#download');
    // Building the copy and emailing it are two events; both run after this one request.
    expect(env.mailer.lastTo(email(), 'B02')).toBeTruthy();
    // The code works once.
    const again = await b.post(path, { code: codeIn(email()) });
    expect(again.headers.get('location')).toBe('/account/privacy');
  });

  it('builds an encrypted ZIP, emails the link, and serves it only to its owner', async () => {
    const me = (await userOf(email()))!;
    const [row] = await env.deps.db.select().from(dataExports).where(eq(dataExports.userId, me.id));
    expect(row).toMatchObject({ status: 'ready', parts: ['account', 'reviews', 'signins'] });
    expect(row!.expiresAt!.getTime() - row!.readyAt!.getTime()).toBe(7 * DAY);
    const stored = env.files.kept.get(row!.storeKey!)!;
    expect(text(stored.subarray(0, 2))).not.toBe('PK');

    const mail = env.mailer.lastTo(email(), 'B02')!;
    copyPath = `/account/privacy/copies/${row!.id}`;
    expect(mail.text).toContain(copyPath);

    const res = await b.get(copyPath);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="naiview-data-\d{4}-\d{2}-\d{2}\.zip"$/);
    const files = unzip(new Uint8Array(await res.arrayBuffer()));
    expect([...files.keys()]).toEqual(['README.txt', 'account.json', 'locks-and-bans.json', 'review-invites.json', 'automations.json', 'refunds.json', 'shortlist.json', 'requests.json', 'company-interest.json', 'demo-hosting.json', 'suggestions-hidden.json', 'listing-fixes.json', 'support-cases.json', 'nominee.json', 'privacy-requests.json', 'ownership-claims.json', 'sales-contacts.json', 'news-emails.json', 'reviews.json', 'legal-cases.json', 'badges.json', 'review-reminders.json', 'review-drafts.json', 'following.json', 'questions.json', 'sign-ins.json']);
    expect(JSON.parse(text(files.get('badges.json')))).toEqual([]);
    expect(JSON.parse(text(files.get('shortlist.json')))).toEqual([]);
    expect(JSON.parse(text(files.get('requests.json')))).toEqual([]);
    expect(JSON.parse(text(files.get('company-interest.json')))).toEqual({ shareMyCompanysInterest: false, visits: [] });
    expect(JSON.parse(text(files.get('demo-hosting.json')))).toEqual([]);
    expect(JSON.parse(text(files.get('suggestions-hidden.json')))).toEqual([]);
    expect(JSON.parse(text(files.get('listing-fixes.json')))).toEqual([]);
    expect(JSON.parse(text(files.get('support-cases.json')))).toEqual([]);
    expect(JSON.parse(text(files.get('news-emails.json')))).toEqual([]);
    expect(JSON.parse(text(files.get('review-invites.json')))).toEqual({ invitesStoppedAt: null, invites: [] });
    expect(JSON.parse(text(files.get('account.json'))).email).toBe(email());
    expect(JSON.parse(text(files.get('account.json')))).toHaveProperty('timeZone', null);
    // The README promised notifications in account.json, and passkeys and lock appeals were left out of every file.
    expect(JSON.parse(text(files.get('account.json'))).notifications).toEqual(expect.any(Array));
    expect(JSON.parse(text(files.get('sign-ins.json'))).passkeys).toEqual([]);
    expect(JSON.parse(text(files.get('locks-and-bans.json')))).toEqual({ lockAppeals: [], bans: [] });
    const mine = JSON.parse(text(files.get('reviews.json'))) as Record<string, unknown>[];
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0]).toHaveProperty('likes');
    // Our check results stay out.
    expect(text(files.get('reviews.json'))).not.toMatch(/riskScore|reasonCodes|trustWeight|ipPrefix|deviceHash/);
    const history = JSON.parse(text(files.get('sign-ins.json'))).history.map((h: { what: string }) => h.what);
    expect(history).toEqual(expect.arrayContaining(['Signed in', 'Confirmed it was them with a code', 'Asked for a copy of their data']));

    const stranger = new Browser(env);
    await stranger.signIn(env.sample.reviewerEmails[2]!);
    const theirs = await stranger.get(copyPath);
    expect(theirs.status).toBe(303);
    expect(theirs.headers.get('location')).toBe('/account/privacy#download');
  });

  it('allows two copies in 30 days, then says when the next can be asked for', async () => {
    const second = confirmPath(await b.post('/account/privacy/download', [['part', 'reports']]));
    expect((await b.post(second, { code: codeIn(email()) })).status).toBe(303);
    const page = await (await b.get('/account/privacy')).text();
    expect(page).toContain('You’ve asked twice in 30 days. You can ask again on');
    const third = await b.post('/account/privacy/download', [['part', 'account']]);
    expect(third.status).toBe(429);
    expect(await third.text()).toContain('You can ask again on');
  });

  it('ends the link after 7 days and deletes the file', async () => {
    env.clock.advance(7 * DAY + 60_000);
    const res = await b.get(copyPath);
    expect(res.status).toBe(303);
    const before = env.files.kept.size;
    const counts = await housekeeping();
    expect(counts.copiesEnded).toBe(2);
    expect(env.files.kept.size).toBe(before - 2);
    expect(await (await b.get('/account/privacy')).text()).toContain('The link ended on');
  });
});

describe('the code', () => {
  it('stops after 5 wrong tries until a new one is sent, and the old one then fails', async () => {
    const email = env.sample.reviewerEmails[3]!;
    const b = new Browser(env);
    await b.signIn(email);
    const path = confirmPath(await b.post('/account/privacy/download', [['part', 'account']]));
    const first = codeIn(email);
    const bad = first === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect((await b.post(path, { code: bad })).status).toBe(422);
    const fifth = await b.post(path, { code: bad });
    expect(fifth.status).toBe(410);
    expect(await fifth.text()).toContain('That was the 5th wrong code');
    expect((await b.post(path, { code: first })).status).toBe(410);

    env.clock.advance(31_000);
    const resent = await b.post(`${path}/resend`, {});
    expect(resent.status).toBe(200);
    expect(await resent.text()).toContain('New code sent to');
    const second = codeIn(email);
    if (second !== first) expect((await b.post(path, { code: first })).status).toBe(422);
    expect((await b.post(path, { code: second })).headers.get('location')).toBe('/account/privacy?done=copy#download');
  });
});

describe('deleting an account', () => {
  const keeper = () => env.sample.reviewerEmails[4]!;
  const leaver = () => env.sample.reviewerEmails[5]!;
  let k: Browser;
  let l: Browser;

  const askToDelete = async (b: Browser, email: string, keep: 'keep' | 'delete') => {
    const res = await b.post('/account/privacy/delete', { keep, word: 'delete ' });
    const path = confirmPath(res);
    expect(env.mailer.lastTo(email, 'A23')!.subject).toMatch(/is your code to delete your account$/);
    const done = await b.post(path, { code: codeIn(email) });
    expect(done.headers.get('location')).toBe('/account/privacy?done=delete');
  };

  beforeAll(async () => {
    k = new Browser(env);
    await k.signIn(keeper());
    l = new Browser(env);
    await l.signIn(leaver());
  });

  it('asks for DELETE, then a code, then waits 30 days with a way back', async () => {
    const res = await k.post('/account/privacy/delete', { keep: 'keep', word: 'remove' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Type DELETE to confirm.');

    await askToDelete(k, keeper(), 'keep');
    const me = (await userOf(keeper()))!;
    expect(me.deleteAt!.getTime()).toBe(env.clock.now.getTime() + 30 * DAY);
    expect(me.deleteKeepReviews).toBe(true);
    const b03 = env.mailer.lastTo(keeper(), 'B03')!;
    expect(b03.text).toContain('under the name “Former member”');
    expect(b03.text).toContain('/account/delete/cancel');
    expect(await (await k.get('/account')).text()).toContain('Your account will be deleted on');
    expect(await (await k.get('/account/privacy')).text()).not.toContain('Type DELETE to confirm');

    const ask = await k.get('/account/delete/cancel');
    expect(await ask.text()).toContain('Keep your account?');
    const kept = await k.post('/account/delete/cancel', {});
    expect(kept.headers.get('location')).toBe('/account/privacy?done=kept');
    expect((await userOf(keeper()))!.deleteAt).toBeNull();
    expect(env.mailer.lastTo(keeper(), 'B05')).toBeTruthy();
  });

  it('reminds once 3 days before, then erases: kept reviews lose the name, deleted ones leave the counts', async () => {
    await askToDelete(k, keeper(), 'keep');
    await askToDelete(l, leaver(), 'delete');
    const kId = (await userOf(keeper()))!.id;
    const lId = (await userOf(leaver()))!.id;
    const kLive = (await liveOf(kId)).map((r) => r.id);
    const lLive = await liveOf(lId);
    expect(kLive.length).toBeGreaterThan(0);
    expect(lLive.length).toBeGreaterThan(0);
    const listingId = lLive[0]!.listingId;
    const [statsBefore] = await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, listingId));
    const business = new Browser(env);
    await business.signIn('riya@patangcrm.example', 'business');
    const sent = await business.post('/business/listings/patang-crm/invites', { first_name: 'Asha', email: keeper(), days: '30', consent: 'yes' });
    expect(sent.status).toBe(303);
    const keeperHash = await env.deps.keys.hash('email', keeper());
    const [invite] = await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.emailHash, keeperHash));
    // The keeper votes on someone else's review and on the leaver's; both votes go with the account.
    const [other] = await env.deps.db.select().from(reviews).where(and(eq(reviews.status, 'published'), notInArray(reviews.authorId, [kId, lId]))).limit(1);
    expect((await k.post(`/reviews/${other!.publicId}/helpful`, { vote: 'yes' })).status).toBe(303);
    expect((await k.post(`/reviews/${lLive[0]!.publicId}/helpful`, { vote: 'yes' })).status).toBe(303);
    expect((await k.post('/account/shortlist/add', { slug: 'patang-crm' })).status).toBe(303);

    env.clock.advance(27 * DAY + 3_600_000);
    expect((await housekeeping()).deletionReminders).toBe(2);
    expect((await housekeeping()).deletionReminders).toBe(0);
    expect(env.mailer.lastTo(keeper(), 'B04')).toBeTruthy();

    env.clock.advance(3 * DAY);
    env.edge.purged.length = 0;
    expect((await housekeeping()).erased).toBe(2);

    expect(await userOf(keeper())).toBeUndefined();
    expect(await userOf(leaver())).toBeUndefined();
    expect(await env.deps.db.select().from(sessions).where(inArray(sessions.userId, [kId, lId]))).toEqual([]);
    expect(await env.deps.db.select().from(confirmations).where(inArray(confirmations.userId, [kId, lId]))).toEqual([]);

    const kept = await env.deps.db.select().from(reviews).where(inArray(reviews.id, kLive));
    expect(kept.map((r) => [r.status, r.displayName, r.ipPrefixHash, r.deviceHash])).toEqual(kLive.map(() => ['published', 'Former member', null, null]));
    expect(await env.deps.db.select().from(reviews).where(eq(reviews.authorId, lId))).toEqual([]);
    expect(await env.deps.db.select().from(helpfulVotes).where(eq(helpfulVotes.voterId, kId))).toEqual([]);
    expect(await env.deps.db.select().from(shortlistItems).where(eq(shortlistItems.userId, kId))).toEqual([]);
    expect(await env.deps.db.select().from(helpfulVotes).where(eq(helpfulVotes.reviewId, lLive[0]!.id))).toEqual([]);
    const [otherAfter] = await env.deps.db.select().from(reviews).where(eq(reviews.id, other!.id));
    expect(otherAfter!.helpfulCount).toBe(other!.helpfulCount);
    const [statsAfter] = await env.deps.db.select().from(listingStats).where(eq(listingStats.listingId, listingId));
    expect(statsAfter!.reviewCount).toBe(statsBefore!.reviewCount - lLive.filter((r) => r.listingId === listingId).length);
    expect(env.edge.purged.flat()).toContain(`l-${listingId}`);
    // An invite to the old address closes, and the business's copy of the name and email goes now.
    const [gone] = await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.id, invite!.id));
    expect([gone!.status, gone!.cancelledBy, gone!.emailEnc, gone!.firstNameEnc, gone!.emailHash]).toEqual(['cancelled', 'customer', null, null, null]);

    // The last email goes to the old address, which travelled encrypted.
    expect(env.mailer.lastTo(keeper(), 'B06')!.text).toContain('stay up under the name “Former member”');
    expect(env.mailer.lastTo(leaver(), 'B06')!.text).toContain('was deleted with the account');
    const events = await env.deps.db.select().from(outbox).where(eq(outbox.topic, 'privacy.erased'));
    expect(JSON.stringify(events)).not.toContain(keeper());

    // The old session is gone, and the log keeps that it happened.
    expect((await k.get('/account')).status).toBe(303);
    const erased = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'account.erased'), eq(auditLog.target, `user:${kId}`)));
    expect(erased).toHaveLength(1);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});

describe('after a restore', () => {
  it('puts back delete requests and Keep my account from the log, once each', async () => {
    const email = env.sample.reviewerEmails[6]!;
    const b = new Browser(env);
    await b.signIn(email);
    const id = (await userOf(email))!.id;
    const fromLog = () => env.logs.filter((l) => l.msg === 'privacy ledger' && l.fields?.userId === id).map((l) => l.fields as LedgerEntry);
    const setTo = (at: Date | null) => env.deps.db.update(users).set({ deleteAt: at, deleteKeepReviews: at ? false : null }).where(eq(users.id, id));

    await b.post(confirmPath(await b.post('/account/privacy/delete', { keep: 'delete', word: 'DELETE' })), { code: codeIn(email) });
    const [asked] = fromLog();
    expect(asked).toMatchObject({ event: 'delete_scheduled', userId: id, keepReviews: false });
    expect(JSON.stringify(env.logs.filter((l) => l.msg === 'privacy ledger'))).not.toContain('@');
    const at = new Date((asked as { at: string }).at);

    // Restored from before the request: it comes back with the same date and choice, and only once.
    await setTo(null);
    expect(await replayLedger(env.deps, [asked!])).toEqual({ applied: 1, already: 0, gone: 0 });
    expect((await userOf(email))!.deleteAt).toEqual(at);
    expect((await userOf(email))!.deleteKeepReviews).toBe(false);
    expect(await replayLedger(env.deps, [asked!])).toEqual({ applied: 0, already: 1, gone: 0 });

    // Restored from before Keep my account: the restore brings the delete back, and the replay takes it away again.
    await b.post('/account/delete/cancel', {});
    const kept = fromLog().at(-1)!;
    expect(kept).toEqual({ event: 'delete_cancelled', userId: id });
    await setTo(at);
    expect(await replayLedger(env.deps, [kept])).toEqual({ applied: 1, already: 0, gone: 0 });
    expect((await userOf(email))!.deleteAt).toBeNull();

    expect(await replayLedger(env.deps, [{ event: 'delete_cancelled', userId: '01900000-0000-7000-8000-000000000000' }])).toEqual({ applied: 0, already: 0, gone: 1 });
  });
});
