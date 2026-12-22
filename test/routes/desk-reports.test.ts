/** Reports on live reviews at the desk, removal requests and their answers (section 26; C04, C13 to C19, D02, D03, G04, G06, G07). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { requestPauses, reviewDecisions, reviewProofs, reviewReports, reviews } from '../../src/modules/reviews/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const OWNER = 'riya@patangcrm.example';
const why = 'The writer describes the reports screen, which this plan has, and a receipt was shared with us.';
const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], 'invoice.png', { type: 'image/png' });

const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '4', part_ease_of_use: '4', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
  title: 'Every follow-up has an owner',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: '', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};

let env: TestEnv;
let mod: Browser;
let mod2: Browser;
let senior: Browser;
let owner: Browser;
let readers: Browser[];
let people = 0;

beforeAll(async () => {
  env = await makeEnv();
  [mod, mod2, senior] = [await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator'), await deskBrowser(env, 'kabir', 'Kabir Rao', 'moderator'), await deskBrowser(env, 'asha', 'Asha Nair', 'senior_moderator')];
  owner = new Browser(env);
  await owner.signIn(OWNER, 'business');
  readers = [];
  for (const name of ['first', 'second', 'third']) {
    const b = new Browser(env);
    await b.signIn(`${name}-reader@vidyacoaching.example`);
    readers.push(b);
  }
});
afterAll(() => env.close());

/** A new review, sent by a new person and published by a moderator. */
async function live(slug: string) {
  const b = new Browser(env);
  const email = `writer${++people}@kirantraders.example`;
  await b.signIn(email, 'member', 'Riya Sharma');
  const res = await b.postForm(`/products/${slug}/write`, { ...valid, title: `${valid.title} ${people}`, likes: `${valid.likes} Writer ${people}.` });
  expect(res.status, await res.clone().text()).toBe(303);
  const id = res.headers.get('location')!.split('/').pop()!;
  await mod.post(`/reviews/${id}/take`, {});
  expect((await mod.post(`/reviews/${id}/decide`, { intent: 'send', action: 'publish' })).headers.get('location')).toBe(`/reviews?done=publish&r=${id}`);
  return { b, id, email, ref: `R-${id.toUpperCase()}` };
}

const row = async (id: string) => (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, id)))[0]!;
const reportsOf = async (id: string) => env.deps.db.select().from(reviewReports).where(eq(reviewReports.reviewId, (await row(id)).id));
const page = async (b: Browser, path: string) => (await b.get(path)).text();
const report = (by: Browser, id: string, reason: string, details = why) => by.post(`/reviews/${id}/report`, { reason, details });
const askRemoval = (id: string, reason = 'not_customer', details = 'We have no customer with this name or this company in our records.') =>
  owner.post(`/business/listings/patang-crm/reviews/${id}/report`, { reason, details });
const decide = (who: Browser, id: string, form: Record<string, string>) => who.post(`/reports/${id}/decide`, { intent: 'send', ...form });
const userId = async (email: string) => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;

describe('the reports queue', () => {
  it('shows one row per review, privacy and safety first, with filters and counts', async () => {
    const fake = await live('saral-sales');
    const phone = await live('saral-sales');
    for (const r of readers.slice(0, 2)) expect((await report(r, fake.id, 'fake')).status).toBe(303);
    expect((await report(readers[2]!, phone.id, 'personal_data', 'It names our office manager and gives her mobile number.')).status).toBe(303);

    const list = await page(mod, '/reports');
    expect(list.indexOf(phone.ref)).toBeGreaterThan(-1);
    expect(list.indexOf(phone.ref)).toBeLessThan(list.indexOf(fake.ref));
    expect(list).toMatch(/href="\/reports"[^>]*>[\s\S]*?Reports[\s\S]*?desk-count">2</);

    const urgent = await page(mod, '/reports?show=urgent');
    expect(urgent).toContain(phone.ref);
    expect(urgent).not.toContain(fake.ref);

    expect(await page(mod, '/reports?show=late')).not.toContain(fake.ref);
    await env.deps.db.update(reviewReports).set({ dueAt: new Date(env.clock.now.getTime() - 1000) }).where(eq(reviewReports.reviewId, (await row(fake.id)).id));
    expect(await page(mod, '/reports?show=late')).toContain(fake.ref);
    // An unknown filter shows everything.
    expect(await page(mod, '/reports?show=<script>')).toContain(fake.ref);

    // Writers and the public never reach the desk.
    expect((await fake.b.get('/reports')).status).not.toBe(200);
  });

  it('closes reports on a review its writer took down', async () => {
    const gone = await live('taara-crm');
    expect((await report(readers[0]!, gone.id, 'wrong_product', 'It is about the reseller who sold the plan, not the product itself.')).status).toBe(303);
    await env.deps.db.update(reviews).set({ status: 'withdrawn' }).where(eq(reviews.publicId, gone.id));
    expect(await page(mod, '/reports')).not.toContain(gone.ref);
    expect(await runHousekeeping(env.deps)).toMatchObject({ orphanReports: 1 });
    expect((await reportsOf(gone.id))[0]).toMatchObject({ status: 'dismissed', note: 'The review is no longer on NaiView.' });
  });
});

describe('deciding a reader report', () => {
  it('keeps it up and tells only the reader, since the writer never knew', async () => {
    const r = await live('saral-sales');
    await report(readers[0]!, r.id, 'fake');
    const look = await mod.post(`/reports/${r.id}/decide`, { intent: 'look', outcome: 'keep', note: why });
    expect(look.status).toBe(200);
    const shown = await look.text();
    expect(shown).toContain('The person who reported it');
    expect(shown).not.toContain('The reviewer</');
    expect(await row(r.id)).toMatchObject({ status: 'published' });

    expect((await decide(mod, r.id, { outcome: 'keep', note: why })).headers.get('location')).toBe(`/reports?done=keep&r=${r.id}`);
    expect(await row(r.id)).toMatchObject({ status: 'published' });
    expect((await reportsOf(r.id))[0]).toMatchObject({ status: 'dismissed', note: why });
    expect(env.mailer.lastTo('first-reader@vidyacoaching.example', 'D03')?.text).toContain(why);
    expect(env.mailer.lastTo(r.email, 'C14', 'C15', 'C16', 'C19')).toBeUndefined();
    expect(await page(mod, '/reports')).not.toContain(r.ref);
  });

  it('hides it at once for personal details, then asks the writer for a change', async () => {
    const r = await live('patang-crm');
    const listingId = (await row(r.id)).listingId;
    await report(readers[1]!, r.id, 'personal_data', 'It gives our support lead’s personal mobile number.');
    expect(await page(mod, `/reports/${r.id}`)).toContain('value="hide"');

    const short = await decide(mod, r.id, { outcome: 'hide', part: 'no' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('href="#f-part"');

    env.edge.purged.length = 0;
    expect((await decide(mod, r.id, { outcome: 'hide', part: 'a phone number' })).headers.get('location')).toBe(`/reports?done=hide&r=${r.id}`);
    expect(await row(r.id)).toMatchObject({ status: 'flagged' });
    expect(env.mailer.lastTo(r.email, 'C14')?.text).toContain('a phone number');
    expect(env.edge.purged.some((tags) => tags.includes(`l-${listingId}`) && tags.includes('lists'))).toBe(true);
    expect(await page(r.b, '/products/patang-crm/reviews')).not.toContain(`id="r-${r.id}"`);
    // Still open, and now due in 3 working days.
    expect(await page(mod, '/reports')).toContain('Hidden for now');
    const [open] = await reportsOf(r.id);
    expect(open).toMatchObject({ status: 'open' });
    expect(open!.dueAt.getTime()).toBeGreaterThan(env.clock.now.getTime() + 2 * DAY);

    // Hidden already: hiding again is not offered.
    expect(await page(mod, `/reports/${r.id}`)).not.toContain('value="hide"');
    expect((await decide(mod, r.id, { outcome: 'change', changeReason: 'fake', note: why })).status).toBe(422);
    const note = 'Please take out the mobile number. The rest of the review can stay as it is.';
    expect((await decide(mod, r.id, { outcome: 'change', changeReason: 'personal_info', note })).headers.get('location')).toBe(`/reports?done=change&r=${r.id}`);
    expect(await row(r.id)).toMatchObject({ status: 'needs_info' });
    const [decision] = await env.deps.db.select().from(reviewDecisions).where(and(eq(reviewDecisions.reviewId, (await row(r.id)).id), eq(reviewDecisions.action, 'fix')));
    expect(decision).toMatchObject({ action: 'fix', reason: 'personal_info', note });
    expect(decision!.replyBy!.getTime() - env.clock.now.getTime()).toBe(30 * DAY);
    const c16 = env.mailer.lastTo(r.email, 'C16')!.text;
    expect(c16).toContain(note);
    expect(c16).toContain(`/account/reviews/${r.id}/fix`);
    expect(env.mailer.lastTo('second-reader@vidyacoaching.example', 'D02')?.text).toContain('Hid the review until its writer changes');
  });

  it('sends a changed review to a person first, and withdraws one never changed (C05)', async () => {
    const note = 'Please take out the name of the sales person. The rest of the review can stay.';
    const edited = await live('chakra-crm');
    await report(readers[2]!, edited.id, 'abuse', 'It calls our sales person by name and insults her.');
    await decide(mod, edited.id, { outcome: 'change', changeReason: 'abuse', note });
    const res = await edited.b.postForm(`/account/reviews/${edited.id}/fix`, { ...valid, title: 'Every follow-up has an owner, edited', likes: `${valid.likes} Edited once.` });
    expect(res.status, await res.clone().text()).toBe(303);
    expect((await row(edited.id)).status).toBe('in_review');

    const silent = await live('chakra-crm');
    await report(readers[2]!, silent.id, 'abuse', 'It calls our sales person by name and insults her.');
    await decide(mod, silent.id, { outcome: 'change', changeReason: 'abuse', note });
    const start = env.clock.now;
    env.clock.advance(30 * DAY + 60_000);
    await runHousekeeping(env.deps);
    await createEventBus().drainAll(env.deps);
    env.clock.now = start;
    expect((await row(silent.id)).status).toBe('withdrawn');
    const c05 = env.mailer.lastTo(silent.email, 'C05')!;
    expect(c05.subject).toBe('Your review of Chakra CRM won’t come back');
    expect(c05.text).toContain('stays off NaiView');
  });

  it('removes it with a public note, and the writer can appeal', async () => {
    const r = await live('saral-sales');
    await report(readers[2]!, r.id, 'fake');
    expect((await decide(mod, r.id, { outcome: 'remove', removeReason: 'fake', note: why })).headers.get('location')).toBe(`/reports?done=remove&r=${r.id}`);
    const after = await row(r.id);
    expect(after.status).toBe('removed');
    expect(after.publicNote).toMatch(/^A review was removed here on .+ because the writer didn’t use Saral Sales\.$/);
    expect(await page(readers[0]!, '/products/saral-sales/reviews')).toContain('the writer didn’t use Saral Sales');
    // Filters on: the notes stay on the first, plain page.
    expect(await page(readers[0]!, '/products/saral-sales/reviews?rating=5')).not.toContain('A review was removed here');

    const c19 = env.mailer.lastTo(r.email, 'C19')!.text;
    expect(c19).toContain(why);
    const ref = /d=(D-[0-9A-Z]{8})/.exec(c19)![1]!;
    expect((await r.b.get(`/appeals/new?d=${ref}`)).status).toBe(200);
    expect(env.mailer.lastTo('third-reader@vidyacoaching.example', 'D02')?.text).toContain('Removed the review');
  });

  it('lets only one of two people decide it', async () => {
    const r = await live('taara-crm');
    await report(readers[0]!, r.id, 'other', 'The writer says the product has a mobile app, but it has none yet.');
    const [a, b] = await Promise.all([decide(mod, r.id, { outcome: 'keep', note: why }), decide(mod2, r.id, { outcome: 'remove', removeReason: 'fake', note: why })]);
    // Either may win; the other is told it was already decided, and the review shows the winner's decision.
    const where = [a.headers.get('location'), b.headers.get('location')];
    expect(where.filter((w) => w === `/reports?done=gone&r=${r.id}`)).toHaveLength(1);
    const kept = where.includes(`/reports?done=keep&r=${r.id}`);
    expect(kept || where.includes(`/reports?done=remove&r=${r.id}`)).toBe(true);
    expect((await row(r.id)).status).toBe(kept ? 'published' : 'removed');
    const target = `review:${(await row(r.id)).id}`;
    const decided = (await env.deps.db.select().from(auditLog)).filter((x) => x.action === 'report.decided' && x.target === target);
    expect(decided).toHaveLength(1);
  });

  it('refuses a decision without the form token, and never runs what the note says', async () => {
    const r = await live('taara-crm');
    await report(readers[1]!, r.id, 'other', 'The writer says the product has a mobile app, but it has none yet.');
    expect((await mod.post(`/reports/${r.id}/decide`, { intent: 'send', outcome: 'keep', note: why }, { csrf: null })).status).toBe(403);
    const evil = `<script>alert(1)</script> We checked the account and the writer is a real customer.`;
    await decide(mod, r.id, { outcome: 'keep', note: evil });
    expect(env.mailer.lastTo('second-reader@vidyacoaching.example', 'D03')!.html).not.toContain('<script>alert');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});

describe('a removal request from the business', () => {
  it('goes to seniors only, and both sides hear of it', async () => {
    const r = await live('patang-crm');
    expect((await askRemoval(r.id)).status).toBe(303);
    const [req] = await reportsOf(r.id);
    expect(req).toMatchObject({ reporterKind: 'vendor', status: 'open' });
    expect(req!.respondBy!.getTime() - env.clock.now.getTime()).toBe(7 * DAY);

    expect(await page(mod, '/reports')).not.toContain(r.ref);
    expect((await mod.get(`/reports/${r.id}`)).headers.get('location')).toBe(`/reports?done=gone&r=${r.id}`);
    expect((await decide(mod, r.id, { outcome: 'keep', note: why })).headers.get('location')).toBe(`/reports?done=gone&r=${r.id}`);
    expect(await page(senior, '/reports?show=business')).toContain(r.ref);
    expect(await page(senior, '/reports')).toContain('Reviewer has until');

    expect(env.mailer.lastTo(OWNER, 'G04')?.text).toMatch(/Q-[0-9A-Z]{6}/);
    const c13 = env.mailer.lastTo(r.email, 'C13')!.text;
    expect(c13).toContain(`/account/reviews/${r.id}/respond`);
    expect(c13).not.toContain(OWNER);
  });

  it('waits for the reviewer: before the date only hiding, and here not even that', async () => {
    const r = await live('patang-crm');
    await askRemoval(r.id);
    const shown = await page(senior, `/reports/${r.id}`);
    expect(shown).toContain('Waiting for the reviewer');
    expect(shown).not.toContain('value="remove"');
    const early = await decide(senior, r.id, { outcome: 'remove', removeReason: 'fake', note: why });
    expect(early.status).toBe(422);
    expect(await early.text()).toContain('The reviewer can answer until');
    expect((await row(r.id)).status).toBe('published');

    // After the 7 days, the senior decides without an answer.
    await env.deps.db.update(reviewReports).set({ respondBy: new Date(env.clock.now.getTime() - 1000) }).where(eq(reviewReports.reviewId, (await row(r.id)).id));
    expect((await decide(senior, r.id, { outcome: 'remove', removeReason: 'fake', note: why })).headers.get('location')).toBe(`/reports?done=remove&r=${r.id}`);
    expect(env.mailer.lastTo(OWNER, 'G06')?.text).toContain(why);
    expect(env.mailer.lastTo(r.email, 'C19')).toBeDefined();
  });

  it('takes the reviewer’s answer with a file, shows the file to seniors only, and deletes it on the decision', async () => {
    const r = await live('patang-crm');
    await askRemoval(r.id);
    const at = `/account/reviews/${r.id}/respond`;
    expect(await page(r.b, at)).toContain('Someone asked us to remove your review');
    // Not for anyone else.
    expect((await readers[0]!.get(at)).status).toBe(404);
    expect((await owner.get(at)).status).toBe(404);

    expect((await r.b.postForm(at, { intent: 'send', answer: '' })).status).toBe(422);
    const sent = await r.b.postForm(at, { intent: 'send', answer: 'I have used it since March. The invoice is attached.' }, png());
    expect(sent.status).toBe(200);
    expect(await sent.text()).toContain('We’ve got your answer');
    expect(await page(r.b, at)).toContain('This request is closed');
    const [proof] = await env.deps.db.select().from(reviewProofs).where(eq(reviewProofs.reviewId, (await row(r.id)).id));
    expect(proof).toBeDefined();

    const shown = await page(senior, `/reports/${r.id}`);
    expect(shown).toContain('I have used it since March.');
    expect(shown).toContain(`/reports/${r.id}/proof`);
    expect((await mod.get(`/reports/${r.id}/proof`)).status).toBe(404);
    expect((await r.b.get(`/reports/${r.id}/proof`)).status).toBe(404);
    const file = await senior.get(`/reports/${r.id}/proof`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('cache-control')).toBe('private, no-store');

    expect((await decide(senior, r.id, { outcome: 'keep', note: why })).headers.get('location')).toBe(`/reports?done=keep&r=${r.id}`);
    expect(env.files.kept.has(proof!.storeKey)).toBe(false);
    expect(await env.deps.db.select().from(reviewProofs).where(eq(reviewProofs.reviewId, (await row(r.id)).id))).toHaveLength(0);
    expect(env.mailer.lastTo(OWNER, 'G06')?.text).toContain(why);
    expect(env.mailer.lastTo(r.email, 'C15')).toBeDefined();
    const log = (await env.deps.db.select().from(auditLog)).filter((a) => a.target === `review:${proof!.reviewId}`).map((a) => a.action);
    expect(log).toEqual(expect.arrayContaining(['request.answered', 'proof.opened', 'report.decided', 'proof.deleted']));
  });

  it('pauses the business after more than 5 turned down in 30 days', async () => {
    const [listing] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
    const seeded = await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing!.id), eq(reviews.status, 'published'))).limit(8);
    const ownerId = await userId(OWNER);
    const kept = await env.deps.db.select().from(reviewReports).where(and(eq(reviewReports.listingId, listing!.id), eq(reviewReports.reporterKind, 'vendor'), eq(reviewReports.status, 'dismissed')));
    const now = env.clock.now;
    // Turned down earlier this month, to make 5 with the ones decided above.
    await env.deps.db.insert(reviewReports).values(
      seeded.slice(0, 5 - kept.length).map((r) => ({
        id: uuidv7(now.getTime()), reviewId: r.id, listingId: listing!.id, reporterId: ownerId, reporterKind: 'vendor' as const, reason: 'not_customer' as const,
        details: 'We have no customer with this name.', priority: 'standard' as const, status: 'dismissed' as const, dueAt: now, createdAt: now, decidedAt: now, note: 'Kept.',
      })),
    );
    const r = await live('patang-crm');
    await askRemoval(r.id);
    await r.b.postForm(`/account/reviews/${r.id}/respond`, { intent: 'send', answer: 'I use it every day for our follow-ups.' });
    expect(await env.deps.db.select().from(requestPauses)).toHaveLength(0);
    await decide(senior, r.id, { outcome: 'keep', note: why });
    const [pause] = await env.deps.db.select().from(requestPauses);
    expect(pause!.until.getTime() - now.getTime()).toBe(30 * DAY);
    expect(env.mailer.lastTo(OWNER, 'G07')?.subject).toBe('Your removal requests are paused for 30 days');

    const next = await askRemoval(seeded[6]!.publicId);
    expect(next.status).toBe(422);
    expect(await next.text()).toContain('Removal requests for Patang CRM are paused until');
  });
});

describe('proof reminders', () => {
  it('reminds the writer once, 3 days before a missing proof closes the review (C04)', async () => {
    const b = new Browser(env);
    const email = 'late-proof@kirantraders.example';
    await b.signIn(email, 'member', 'Riya Sharma');
    const res = await b.postForm('/products/chakra-crm/write', { ...valid, title: 'Late proof writer' });
    const id = res.headers.get('location')!.split('/').pop()!;
    await mod.post(`/reviews/${id}/take`, {});
    await mod.post(`/reviews/${id}/decide`, { intent: 'send', action: 'fix', fixReason: 'no_proof' });

    env.clock.advance(10 * DAY);
    expect(await runHousekeeping(env.deps)).toMatchObject({ proofReminders: 0 });
    env.clock.advance(1.5 * DAY);
    expect(await runHousekeeping(env.deps)).toMatchObject({ proofReminders: 1 });
    await createEventBus().drainAll(env.deps);
    expect(env.mailer.lastTo(email, 'C04')?.text).toContain(`/account/reviews/${id}/fix`);
    expect(await runHousekeeping(env.deps)).toMatchObject({ proofReminders: 0 });
  });
});
