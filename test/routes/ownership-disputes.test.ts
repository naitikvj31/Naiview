/** Ownership disputes (F03-F05): a second claim with a work email opens a dispute, both sides send documents, the desk decides. */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { conflictOf, disputesExport, forgetDisputer } from '../../src/modules/vendors';
import { disputeFiles, ownershipDisputes, teamInvites, vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let riya: Browser;
let neha: Browser;
let zubin: Browser;
let kiran: Browser;
let senior: Browser;
let vendorId: string;
let ref = '';
let fileLink = '';
const ids: Record<string, string> = {};
const DAY = 86_400_000;

const REASON = 'I founded Patang Labs. The people managing this page left the company in 2025 and kept the access.';
const NOTE = 'The business sent its certificate of incorporation; the claimant showed no role there.';
const deliver = () => createEventBus().drainAll(env.deps);
const userId = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const pdf = (words = 'certificate') => new File([new TextEncoder().encode(`%PDF-1.4\n${words}\n%%EOF\n`)], 'my-company-papers.pdf', { type: 'application/pdf' });
const refIn = (location: string | null) => /CL-[0-9A-Z]{6}/.exec(location ?? '')![0];
const disputeOf = async (r: string) => (await env.deps.db.select().from(ownershipDisputes).where(eq(ownershipDisputes.ref, r)))[0]!;
const roleOf = async (who: string) => (await env.deps.db.select().from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, ids[who]!))))[0];
const upload = (b: Browser, r: string, file: File) => b.postForm(`/business/claims/${r}/files`, {}, file, 'doc');
const audited = async (action: string) => env.deps.db.select().from(auditLog).where(eq(auditLog.action, action));

beforeAll(async () => {
  env = await makeEnv();
  vendorId = (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.v!;
  [riya, neha, zubin, kiran] = [new Browser(env), new Browser(env), new Browser(env), new Browser(env)];
  await riya.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  await neha.signIn('neha@patangcrm.example', 'business', 'Neha Shah');
  await zubin.signIn('zubin@patangcrm.example', 'business', 'Zubin Qadri');
  await kiran.signIn('kiran@patangcrm.example', 'business', 'Kiran Rao');
  for (const who of ['riya', 'neha', 'zubin', 'kiran']) ids[who] = await userId(`${who}@patangcrm.example`);
  await env.deps.db.insert(vendorMembers).values({ vendorId, userId: ids.neha!, role: 'admin', status: 'active', createdAt: env.clock.now });
});
afterAll(() => env.close());

describe('opening a dispute', () => {
  it('is offered beside asking to join, to a work email at the domain only', async () => {
    const claim = await (await zubin.get('/business/claim/patang-crm')).text();
    expect(claim).toContain('Ask to join');
    expect(claim).toContain('href="/business/claim/patang-crm/dispute"');
    const form = await zubin.get('/business/claim/patang-crm/dispute');
    expect(form.status).toBe(200);
    expect(await form.text()).toContain('Why should the page be yours?');

    const outsider = new Browser(env);
    await outsider.signIn('asha@otherco.example', 'business', 'Asha Rao');
    expect((await outsider.get('/business/claim/patang-crm/dispute')).headers.get('location')).toBe('/business/claim/patang-crm');
    expect((await outsider.post('/business/claim/patang-crm/dispute', { reason: REASON })).headers.get('location')).toBe('/business/claim/patang-crm');
    expect((await riya.get('/business/claim/patang-crm/dispute')).headers.get('location')).toBe('/business/listings/patang-crm');
    expect(await env.deps.db.select().from(ownershipDisputes)).toHaveLength(0);
  });

  it('needs a reason', async () => {
    const short = await zubin.post('/business/claim/patang-crm/dispute', { reason: 'It is mine.' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Use 30 to 1,000 characters.');
  });

  it('opens one, changes nothing yet, and tells both sides', async () => {
    const res = await zubin.post('/business/claim/patang-crm/dispute', { reason: REASON });
    expect(res.status).toBe(303);
    ref = refIn(res.headers.get('location'));
    expect(res.headers.get('location')).toBe(`/business/claims/${ref}?done=opened`);
    await deliver();

    for (const email of ['riya@patangcrm.example', 'neha@patangcrm.example']) {
      expect(env.mailer.lastTo(email, 'F04')!.text).toContain(`/business/claims/${ref}`);
      expect(env.mailer.lastTo(email, 'F03')!.text).toContain(`Claim: ${ref}`);
    }
    const asked = env.mailer.lastTo('zubin@patangcrm.example', 'F03')!.text;
    expect(asked).toContain('Send by: 28 Dec 2026');
    expect(asked).toContain(`/business/claims/${ref}`);
    expect(env.mailer.lastTo('zubin@patangcrm.example', 'F04')).toBeUndefined();
    expect(env.mailer.lastTo('kiran@patangcrm.example', 'F03', 'F04')).toBeUndefined();

    expect((await roleOf('riya'))?.role).toBe('owner');
    expect(await (await riya.get('/business')).text()).toContain(`See claim ${ref}`);
    expect(await (await neha.get('/business/listings/patang-crm')).text()).toContain(`See claim ${ref}`);
    expect(await (await zubin.get('/business')).text()).toContain(`See claim ${ref}`);
    expect((await audited('vendor.dispute_opened'))[0]!.detail).toMatchObject({ ref });
  });

  it('is one at a time per business', async () => {
    const second = await kiran.get('/business/claim/patang-crm/dispute');
    expect(second.status).toBe(409);
    expect(await second.text()).toContain('Someone already disputes who owns it');
    expect((await kiran.post('/business/claim/patang-crm/dispute', { reason: REASON })).status).toBe(409);
    expect((await zubin.get('/business/claim/patang-crm/dispute')).headers.get('location')).toBe(`/business/claims/${ref}`);
    expect(await env.deps.db.select().from(ownershipDisputes)).toHaveLength(1);
  });
});

describe('the dispute page', () => {
  it('is for the claimant and the business’s owners and admins only', async () => {
    expect((await zubin.get(`/business/claims/${ref}`)).status).toBe(200);
    expect((await neha.get(`/business/claims/${ref}`)).status).toBe(200);
    expect((await kiran.get(`/business/claims/${ref}`)).status).toBe(404);
    await env.deps.db.update(vendorMembers).set({ role: 'editor' }).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, ids.neha!)));
    expect((await neha.get(`/business/claims/${ref}`)).status).toBe(404);
    await env.deps.db.update(vendorMembers).set({ role: 'admin' }).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, ids.neha!)));
    expect((await zubin.get('/business/claims/CL-000000')).status).toBe(404);
  });

  it('tells the business only the domain the claimant proved', async () => {
    const html = await (await riya.get(`/business/claims/${ref}`)).text();
    expect(html).toContain('Someone with an email at patangcrm.example says Patang CRM should be theirs.');
    expect(html).not.toContain('Zubin');
    expect(html).not.toContain('left the company');
    expect(html).toContain('enctype="multipart/form-data"');
  });

  it('takes real PDFs and pictures, encrypted, up to 5 a side', async () => {
    const fake = await upload(zubin, ref, new File(['not really a pdf'], 'papers.pdf', { type: 'application/pdf' }));
    expect(fake.status).toBe(422);
    expect(await fake.text()).toContain('We can open only PDF, JPG, PNG and WebP files.');
    const locked = await upload(zubin, ref, new File([new TextEncoder().encode('%PDF-1.7\n/Encrypt 5 0 R\n')], 'locked.pdf'));
    expect(await locked.text()).toContain('This PDF asks for a password');

    expect((await upload(zubin, ref, pdf('certificate of incorporation'))).headers.get('location')).toBe(`/business/claims/${ref}?done=added`);
    const [f] = await env.deps.db.select().from(disputeFiles);
    expect(f).toMatchObject({ side: 'claimant', contentType: 'application/pdf', uploadedBy: ids.zubin });
    expect(new TextDecoder('latin1').decode(env.files.kept.get(f!.storeKey)!)).not.toContain('certificate of incorporation');
    expect(await (await zubin.get(`/business/claims/${ref}`)).text()).toContain('PDF, 1 KB');
    expect(await (await riya.get(`/business/claims/${ref}`)).text()).toContain('None yet.');

    for (let i = 0; i < 4; i++) await upload(zubin, ref, pdf(`page ${i}`));
    const sixth = await upload(zubin, ref, pdf('one more'));
    expect(sixth.status).toBe(422);
    expect(await sixth.text()).toContain('You’ve added 5 documents, the most we take.');
    expect(await (await zubin.get(`/business/claims/${ref}`)).text()).toContain('That’s 5, the most we take.');
    expect((await audited('vendor.dispute_file_added')).length).toBe(5);
  });
});

describe('the desk', () => {
  it('is for senior moderators and trust leads', async () => {
    const mod = await deskBrowser(env, 'mo', 'Mo Khan', 'moderator');
    expect((await mod.get('/ownership-disputes')).status).toBe(403);
    expect((await mod.get(`/ownership-disputes/${ref}`)).status).toBe(403);
    senior = await deskBrowser(env, 'meera', 'Meera Iyer', 'senior_moderator');
    const list = await (await senior.get('/ownership-disputes')).text();
    expect(list).toContain(`href="/ownership-disputes/${ref}"`);
    expect(list).toContain('Ownership disputes');
  });

  it('shows both sides, and waits for the business before anyone decides', async () => {
    const html = await (await senior.get(`/ownership-disputes/${ref}`)).text();
    expect(html).toContain(REASON);
    expect(html).toContain('Zubin Qadri');
    expect(html).toContain('Riya Kapoor');
    expect(html).not.toContain('zubin@patangcrm.example');
    expect(html).toContain('You can decide once both sides have sent theirs, or after that date.');
    expect(html).not.toContain('Who manages the page?');
    const early = await senior.post(`/ownership-disputes/${ref}/decide`, { outcome: 'keep', note: NOTE });
    expect(early.status).toBe(422);
    expect((await disputeOf(ref)).status).toBe('open');
  });

  it('opens each document inline, never cached, and audits it', async () => {
    await upload(riya, ref, pdf('tax registration'));
    const html = await (await senior.get(`/ownership-disputes/${ref}`)).text();
    expect(html).toContain('Claimant file 5');
    expect(html).toContain('Business file 1');
    expect(html).toContain('Who manages the page?');
    fileLink = /href="(\/ownership-disputes\/CL-[0-9A-Z]{6}\/files\/[0-9a-f-]{36})"/.exec(html)![1]!;
    const res = await senior.get(fileLink);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(new TextDecoder().decode(await res.arrayBuffer())).toMatch(/^%PDF-1\.4\n/);
    expect((await audited('vendor.dispute_file_opened'))[0]!.detail).toMatchObject({ ref });
  });

  it('can’t be decided by anyone on the team or the claim', async () => {
    const d = await disputeOf(ref);
    expect(await conflictOf(env.deps, { id: randomUUID(), email: 'Neha@PatangCRM.example' }, d)).toContain('someone else decides it');
    expect(await conflictOf(env.deps, { id: randomUUID(), email: 'zubin@patangcrm.example' }, d)).toContain('someone else decides it');
    expect(await conflictOf(env.deps, { id: randomUUID(), email: 'meera@naiview.com' }, d)).toBeNull();
  });

  it('keeps the team: the documents go, both sides hear, nothing to appeal', async () => {
    const keys = (await env.deps.db.select().from(disputeFiles)).map((f) => f.storeKey);
    expect(keys).toHaveLength(6);
    const none = await senior.post(`/ownership-disputes/${ref}/decide`, { note: NOTE });
    expect(await none.text()).toContain('Choose who manages the page.');
    const short = await senior.post(`/ownership-disputes/${ref}/decide`, { outcome: 'keep', note: 'Fine.' });
    expect(await short.text()).toContain('Use 20 to 500 characters.');

    const res = await senior.post(`/ownership-disputes/${ref}/decide`, { outcome: 'keep', note: NOTE });
    expect(res.headers.get('location')).toBe('/ownership-disputes?done=kept');
    await deliver();
    expect(await env.deps.db.select().from(disputeFiles)).toHaveLength(0);
    for (const k of keys) expect(env.files.kept.has(k)).toBe(false);
    expect((await senior.get(fileLink)).status).toBe(404);

    const lost = env.mailer.lastTo('zubin@patangcrm.example', 'F05')!.text;
    expect(lost).toContain('decided the page belongs to the other claimant.');
    expect(lost).not.toContain('Your access to it has ended');
    expect(lost).not.toMatch(/appeal/i);
    for (const email of ['riya@patangcrm.example', 'neha@patangcrm.example']) expect(env.mailer.lastTo(email, 'F05')!.text).toContain('decided you manage the page for Patang Labs.');
    expect(await roleOf('riya')).toMatchObject({ role: 'owner', status: 'active' });
    expect((await audited('vendor.dispute_decided'))[0]!.detail).toMatchObject({ ref, outcome: 'kept', note: NOTE, files: 6 });
    expect(await (await zubin.get(`/business/claims/${ref}`)).text()).toContain('The page stays with its current team');
    expect(await (await riya.get('/business')).text()).not.toContain(`See claim ${ref}`);

    const again = await zubin.get('/business/claim/patang-crm/dispute');
    expect(again.status).toBe(409);
    expect(await again.text()).toContain('You can dispute it again from');
    expect(await (await senior.get('/ownership-disputes?show=ended')).text()).toContain('Team kept');
  });

  it('moves the page: the claimant owns it and the old team is gone, in one go', async () => {
    const opened = await kiran.post('/business/claim/patang-crm/dispute', { reason: REASON });
    const ref2 = refIn(opened.headers.get('location'));
    await riya.post(`/business/team/${vendorId}/invite`, { first_name: 'Priya', email: 'priya@patangcrm.example', role: 'editor' });
    expect((await env.deps.db.select().from(teamInvites).where(eq(teamInvites.vendorId, vendorId))).some((i) => !i.cancelledAt)).toBe(true);
    await upload(kiran, ref2, pdf('letter on letterhead'));
    await upload(neha, ref2, pdf('domain bill'));

    const lead = await deskBrowser(env, 'tara', 'Tara Das', 'trust_lead');
    const res = await lead.post(`/ownership-disputes/${ref2}/decide`, { outcome: 'move', note: NOTE });
    expect(res.headers.get('location')).toBe('/ownership-disputes?done=moved');
    await deliver();

    expect(await roleOf('kiran')).toMatchObject({ role: 'owner', status: 'active' });
    expect(await roleOf('riya')).toMatchObject({ status: 'removed' });
    expect(await roleOf('neha')).toMatchObject({ status: 'removed' });
    expect((await env.deps.db.select().from(teamInvites).where(eq(teamInvites.vendorId, vendorId))).every((i) => i.cancelledAt || i.usedAt)).toBe(true);
    expect((await riya.get('/business/listings/patang-crm')).status).toBe(404);
    expect((await riya.get(`/business/claims/${ref2}`)).status).toBe(404);
    expect((await kiran.get('/business/listings/patang-crm')).status).toBe(200);

    expect(env.mailer.lastTo('kiran@patangcrm.example', 'F05')!.text).toContain('decided you manage the page for Patang Labs.');
    const gone = env.mailer.lastTo('riya@patangcrm.example', 'F05')!.text;
    expect(gone).toContain('belongs to the other claimant. Your access to it has ended.');
    expect(env.mailer.lastTo('neha@patangcrm.example', 'F05')!.subject).toBe('Ownership of Patang CRM is decided');
    const decided = (await audited('vendor.dispute_decided')).find((a) => a.detail.ref === ref2)!;
    expect(decided.actorKind).toBe('staff');
    expect(decided.detail).toMatchObject({ outcome: 'moved', claimantId: ids.kiran });
    expect(decided.detail.removed).toEqual(expect.arrayContaining([ids.riya, ids.neha]));
    expect(await env.deps.db.select().from(disputeFiles)).toHaveLength(0);
    const back = await riya.get('/business/claim/patang-crm/dispute');
    expect(back.status).toBe(409);
    expect(await back.text()).toContain('We decided who owns Patang CRM less than 90 days ago.');
  });
});

describe('withdrawing, limits and privacy', () => {
  it('lets only the claimant withdraw, and deletes both sides’ documents', async () => {
    const opened = await zubin.post('/business/claim/patang-crm/dispute', { reason: REASON });
    expect(opened.status).toBe(409); // decided less than 90 days ago
    const neel = new Browser(env);
    await neel.signIn('neel@patangcrm.example', 'business', 'Neel Sen');
    ids.neel = await userId('neel@patangcrm.example');
    const r3 = refIn((await neel.post('/business/claim/patang-crm/dispute', { reason: REASON })).headers.get('location'));
    await upload(neel, r3, pdf('incorporation'));
    expect((await kiran.post(`/business/claims/${r3}/withdraw`, {})).status).toBe(200);
    expect((await disputeOf(r3)).status).toBe('open');
    expect((await neel.post(`/business/claims/${r3}/withdraw`, {})).headers.get('location')).toBe(`/business/claims/${r3}?done=withdrawn`);
    expect((await disputeOf(r3)).status).toBe('withdrawn');
    expect(await env.deps.db.select().from(disputeFiles)).toHaveLength(0);
    expect(await (await kiran.get(`/business/claims/${r3}`)).text()).toContain('The claimant withdrew it');
  });

  it('lets one person open 2 disputes in 30 days', async () => {
    const neel = new Browser(env);
    await neel.signIn('neel@patangcrm.example', 'business', 'Neel Sen');
    const r4 = refIn((await neel.post('/business/claim/patang-crm/dispute', { reason: REASON })).headers.get('location'));
    await neel.post(`/business/claims/${r4}/withdraw`, {});
    const third = await neel.post('/business/claim/patang-crm/dispute', { reason: REASON });
    expect(third.status).toBe(422);
    expect(await third.text()).toContain('You can open 2 disputes in 30 days.');
  });

  it('puts a person’s disputes in their download, and erases them with the account', async () => {
    expect(await disputesExport(env.deps, ids.zubin!)).toEqual([expect.objectContaining({ claim: ref, page: 'Patang CRM', whatYouWrote: REASON, status: 'kept' })]);
    await env.deps.db.transaction((tx) => forgetDisputer(tx, ids.zubin!, env.clock.now));
    expect(await disputesExport(env.deps, ids.zubin!)).toEqual([]);
  });

  it('deletes ended disputes a year after they end', async () => {
    env.clock.advance(366 * DAY);
    expect((await runHousekeeping(env.deps)).ownershipDisputes).toBe(3);
    expect(await env.deps.db.select().from(ownershipDisputes)).toHaveLength(0);
  });
});
