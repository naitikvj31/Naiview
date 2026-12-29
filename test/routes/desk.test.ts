/** Proof of use, the review queue, decisions, changes and appeals (sections 9, 26 and 27; A03, A04, C03, C06, C07, C20, C21). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { reviewDecisions, reviewProofs, reviewQueue, reviews } from '../../src/modules/reviews/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const SECRET = 'Invoice for Kiran Traders, card 4111';
const bytes = (head: number[], rest = '') => new Uint8Array([...head, ...new TextEncoder().encode(rest)]);
const pdf = (text = SECRET) => new File([bytes([], `%PDF-1.7\n${text}`)], 'riya-invoice.pdf', { type: 'application/pdf' });
const png = () => new File([bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'pixels')], 'shot.png', { type: 'image/png' });

const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '5', part_ease_of_use: '5', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na', recommend: '9',
  title: 'Follow-ups no longer slip',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: '', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};

let env: TestEnv;
let mod: Browser;
let mod2: Browser;
let senior: Browser;
let people = 0;

beforeAll(async () => {
  env = await makeEnv();
  [mod, mod2, senior] = [await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator'), await deskBrowser(env, 'kabir', 'Kabir Rao', 'moderator'), await deskBrowser(env, 'asha', 'Asha Nair', 'senior_moderator')];
});
afterAll(() => env.close());

/** A new reviewer sends a review of a product, with a file if given. */
async function send(slug: string, o: { file?: File; form?: Record<string, string> } = {}) {
  const b = new Browser(env);
  const email = `reviewer${++people}@kirantraders.example`;
  await b.signIn(email, 'member', 'Riya Sharma');
  const words = { likes: `${valid.likes} Person ${people} says so.`, title: `Follow-ups no longer slip ${people}` };
  const res = await b.postForm(`/products/${slug}/write`, { ...valid, ...words, ...o.form }, o.file);
  expect(res.status, await res.clone().text()).toBe(303);
  const id = res.headers.get('location')!.split('/').pop()!;
  return { b, id, email };
}

const row = async (id: string) => (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, id)))[0]!;
const proofOf = async (id: string) => (await env.deps.db.select().from(reviewProofs).where(eq(reviewProofs.reviewId, (await row(id)).id)))[0];
const take = (who: Browser, id: string) => who.post(`/reviews/${id}/take`, {});
const decide = (who: Browser, id: string, form: Record<string, string>) => who.post(`/reviews/${id}/decide`, { intent: 'send', ...form });
const page = async (b: Browser, path: string) => (await b.get(path)).text();

describe('proof of use', () => {
  it('keeps the file encrypted, shows it only to the moderator holding the review, and deletes it on the decision', async () => {
    const { b, id, email } = await send('saral-sales', { file: pdf() });
    const waiting = await page(b, `/reviews/sent/${id}`);
    expect(waiting).toContain('Your file is waiting for the moderator. We delete it as soon as they decide.');
    expect(waiting).toContain('Only you and our moderators can read it until it’s live.');

    const proof = (await proofOf(id))!;
    expect(proof).toMatchObject({ contentType: 'application/pdf', size: pdf().size });
    const stored = env.files.kept.get(proof.storeKey)!;
    expect(new TextDecoder('latin1').decode(stored)).not.toContain('Kiran');
    expect(JSON.stringify(proof)).not.toContain('riya-invoice');

    // Not before taking the review, not for a colleague, not on the public site, not signed out.
    expect((await mod.get(`/reviews/${id}/proof`)).status).toBe(404);
    expect((await take(mod, id)).headers.get('location')).toBe(`/reviews/${id}`);
    for (const other of [mod2, senior]) expect((await other.get(`/reviews/${id}/proof`)).status).toBe(404);
    expect((await b.get(`/reviews/${id}/proof`)).status).toBe(404);
    const opened = await mod.get(`/reviews/${id}/proof`);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('content-type')).toBe('application/pdf');
    expect(opened.headers.get('cache-control')).toBe('private, no-store');
    expect(opened.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await opened.text()).toContain(SECRET);

    // The proof question must be answered first.
    const early = await decide(mod, id, { action: 'publish' });
    expect(early.status).toBe(422);
    expect(await early.text()).toContain('Open the proof and say if it shows they use Saral Sales.');

    expect((await decide(mod, id, { action: 'publish', proof: 'invoice' })).headers.get('location')).toBe(`/reviews?done=publish&r=${id}`);
    expect(await row(id)).toMatchObject({ status: 'published', verificationLevel: 3, proofMethod: 'invoice', trustWeight: 1.2 });
    expect(await proofOf(id)).toBeUndefined();
    expect(env.files.kept.has(proof.storeKey)).toBe(false);
    expect((await mod.get(`/reviews/${id}/proof`)).status).toBe(404);

    expect(env.mailer.lastTo(email, 'C02')?.text).toContain('Proof of use · invoice');
    expect(await page(b, '/products/saral-sales/reviews')).toContain('Proof of use · invoice');
    const live = await page(b, `/reviews/sent/${id}`);
    expect(live).toContain('The file you added is deleted.');
    expect(live).not.toContain('Only you and our moderators');
    // The writer sees the review as buyers do, with the counts but no vote buttons or report link of their own.
    expect(live).toContain('What buyers see');
    expect(live).toContain(`id="r-${id}"`);
    expect(live).not.toContain('data-vote=');
    expect(live).not.toContain(`/reviews/${id}/report`);

    const log = (await env.deps.db.select().from(auditLog)).filter((a) => a.target === `review:${proof.reviewId}`).map((a) => a.action);
    expect(log).toEqual(['proof.opened', 'review.decided']);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('reads the type from the bytes, and refuses what a moderator can’t open', async () => {
    const b = new Browser(env);
    await b.signIn('files@kirantraders.example', 'member', 'Riya Sharma');
    const add = async (file: File) => (await b.postForm('/products/saral-sales/write', { ...valid, title: '' }, file)).text();
    expect(await add(new File(['<html><script>alert(1)</script>'], 'invoice.pdf', { type: 'application/pdf' }))).toContain('We can open only PDF, JPG, PNG and WebP files.');
    expect(await add(new File(['<svg onload="x()"/>'], 'a.svg', { type: 'image/svg+xml' }))).toContain('We can open only PDF, JPG, PNG and WebP files.');
    expect(await add(pdf('/Encrypt 5 0 R'))).toContain('This PDF asks for a password');
    expect(await add(new File([bytes([0xff, 0xd8, 0xff]), new Uint8Array(5 * 1024 * 1024)], 'big.jpg'))).toContain('This file is over 5 MB.');
    expect(env.files.kept.size).toBe(0);
    // A PNG that calls itself a PDF is stored as the PNG it is.
    expect(await add(new File([await png().arrayBuffer()], 'x.pdf', { type: 'application/pdf' }))).toContain('PNG picture');
    expect(env.files.kept.size).toBe(1);
  });

  it('keeps the file while the form is fixed, replaces it, and removes it when asked', async () => {
    const b = new Browser(env);
    await b.signIn('drafts@kirantraders.example', 'member', 'Riya Sharma');
    const at = '/products/patang-crm/write';
    const before = env.files.kept.size;
    const wrong = await b.postForm(at, { ...valid, title: 'Short' }, pdf());
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('File added.');
    expect(await page(b, at)).toContain('File added.');
    await b.postForm(at, { ...valid, title: 'Short' }, png());
    expect(await page(b, at)).toContain('PNG picture');
    expect(env.files.kept.size).toBe(before + 1);
    // Someone else writing about the same product never sees it.
    const other = new Browser(env);
    await other.signIn('someone-else@kirantraders.example', 'member', 'Asha Rao');
    expect(await page(other, at)).not.toContain('File added.');

    const removed = await b.postForm(at, { ...valid, intent: 'drop_proof' });
    expect(removed.status).toBe(200);
    const html = await removed.text();
    expect(html).not.toContain('File added.');
    expect(html).toContain('data-open="5"');
    expect(html).toContain(valid.title);
    expect(env.files.kept.size).toBe(before);
  });

  it('takes a large body only from someone signed in, on a form that takes files', async () => {
    const big = new File([bytes([0xff, 0xd8, 0xff]), new Uint8Array(1024 * 1024)], 'big.jpg');
    const stranger = new Browser(env);
    expect((await stranger.postForm('/products/saral-sales/write', valid, big)).status).toBe(413);
    const b = new Browser(env);
    await b.signIn('large@kirantraders.example', 'member', 'Riya Sharma');
    expect((await b.postForm('/account/details', {}, big)).status).toBe(413);
    expect((await b.postForm('/products/saral-sales/write', { ...valid, title: '' }, big)).status).toBe(422);
    const huge = new File([bytes([0xff, 0xd8, 0xff]), new Uint8Array(6 * 1024 * 1024)], 'huge.jpg');
    const res = await b.postForm('/products/saral-sales/write', valid, huge);
    expect(res.status).toBe(413);
    expect(await res.text()).toContain('That file is too big');
  });

  it('deletes files from forms nobody sent after a day, and every file after 30 days', async () => {
    const b = new Browser(env);
    await b.signIn('forgot@kirantraders.example', 'member', 'Riya Sharma');
    await b.postForm('/products/saral-sales/write', { ...valid, title: '' }, pdf());
    const { id } = await send('meghdoot-crm', { file: pdf() });
    const start = env.clock.now;
    env.clock.advance(DAY + 1000);
    await runHousekeeping(env.deps);
    expect((await env.deps.db.select().from(reviewProofs)).map((p) => p.reviewId)).toEqual([(await row(id)).id]);
    env.clock.advance(30 * DAY);
    expect(await runHousekeeping(env.deps)).toMatchObject({ proofFiles: 1 });
    env.clock.now = start;
    expect(await env.deps.db.select().from(reviewProofs)).toEqual([]);
  });
});

describe('the queue', () => {
  it('is for moderators only', async () => {
    const support = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
    expect((await support.get('/reviews')).status).toBe(403);
    expect((await support.get('/')).status).toBe(200);
    expect((await mod.get('/')).status).toBe(200);
  });

  it('gives two people two different reviews, the oldest first, and the same one again to whoever holds it', async () => {
    await env.deps.db.delete(reviewQueue);
    const first = await send('saral-sales');
    env.clock.advance(60_000);
    const second = await send('saral-sales');
    const list = await page(mod, '/reviews');
    expect(list.indexOf(first.id.toUpperCase())).toBeLessThan(list.indexOf(second.id.toUpperCase()));

    const [a, b] = await Promise.all([mod.post('/reviews/next', {}), mod2.post('/reviews/next', {})]);
    const got = [a, b].map((r) => r.headers.get('location'));
    expect(got.toSorted()).toEqual([`/reviews/${first.id}`, `/reviews/${second.id}`].toSorted());
    expect((await mod.post('/reviews/next', {})).headers.get('location')).toBe(got[0]);
    expect((await senior.post('/reviews/next', {})).headers.get('location')).toBe('/reviews?done=empty');
    expect(await page(mod2, '/reviews')).toContain('Meera Iyer');

    // Someone else's review can't be opened, taken or decided.
    const theirs = got[0]!.split('/').pop()!;
    expect((await mod2.get(`/reviews/${theirs}`)).headers.get('location')).toBe(`/reviews?done=gone&r=${theirs}`);
    expect((await take(mod2, theirs)).headers.get('location')).toBe(`/reviews?done=gone&r=${theirs}`);
    expect((await decide(mod2, theirs, { action: 'publish' })).headers.get('location')).toBe(`/reviews?done=gone&r=${theirs}`);
    expect((await row(theirs)).status).toBe('in_review');

    // After 30 minutes it is free again. A colleague who kept working takes it; whoever held it can no longer decide.
    env.clock.advance(20 * 60_000);
    await Promise.all([mod.get('/reviews'), mod2.get('/reviews')]);
    env.clock.advance(11 * 60_000);
    expect((await take(mod2, theirs)).headers.get('location')).toBe(`/reviews/${theirs}`);
    expect((await decide(mod, theirs, { action: 'publish' })).headers.get('location')).toBe(`/reviews?done=gone&r=${theirs}`);
    expect((await decide(mod2, theirs, { action: 'publish' })).headers.get('location')).toBe(`/reviews?done=publish&r=${theirs}`);
  });

  it('sends a question to a senior, and hides that review from moderators', async () => {
    mod = await deskBrowser(env, 'meera2', 'Meera Iyer', 'moderator');
    mod2 = await deskBrowser(env, 'kabir2', 'Kabir Rao', 'moderator');
    senior = await deskBrowser(env, 'asha2', 'Asha Nair', 'senior_moderator');
    const { id } = await send('taara-crm');
    await take(mod, id);
    expect((await mod.post(`/reviews/${id}/ask`, { question: 'hm' })).status).toBe(422);
    expect((await mod.post(`/reviews/${id}/ask`, { question: 'Is this the reseller we saw last week?' })).headers.get('location')).toBe(`/reviews?done=senior&r=${id}`);
    expect(await page(mod, '/reviews')).not.toContain(id.toUpperCase() + '</span></td>');
    expect((await take(mod, id)).headers.get('location')).toContain('done=gone');
    expect((await take(senior, id)).headers.get('location')).toBe(`/reviews/${id}`);
    expect(await page(senior, `/reviews/${id}`)).toContain('Is this the reseller we saw last week?');
    await decide(senior, id, { action: 'publish' });
    expect((await row(id)).status).toBe('published');
  });

  it('puts a review back', async () => {
    const { id } = await send('taara-crm');
    await take(mod, id);
    expect((await mod.post(`/reviews/${id}/back`, {})).headers.get('location')).toBe(`/reviews?done=back&r=${id}`);
    expect((await take(mod2, id)).headers.get('location')).toBe(`/reviews/${id}`);
    await decide(mod2, id, { action: 'publish' });
  });
});

describe('decisions', () => {
  it('shows the email first, asks for one change, and takes the review back when it is fixed', async () => {
    const { b, id, email } = await send('patang-crm', { file: png() });
    await take(mod, id);
    const looked = await mod.post(`/reviews/${id}/decide`, { intent: 'look', action: 'fix', proof: 'screenshot', fixReason: 'personal_info', note: 'Please take out the manager’s name.', teamNote: 'Third one this week' });
    expect(looked.status).toBe(200);
    const shown = await looked.text();
    expect(shown).toContain('Your review of Patang CRM needs one change');
    expect(shown).toContain('Send it and finish');
    expect((await row(id)).status).toBe('in_review');
    expect(await proofOf(id)).toBeDefined();

    await decide(mod, id, { action: 'fix', proof: 'screenshot', fixReason: 'personal_info', note: 'Please take out the manager’s name.', teamNote: 'Third one this week' });
    expect(await row(id)).toMatchObject({ status: 'needs_info', verificationLevel: 3, proofMethod: 'screenshot' });
    expect(await proofOf(id)).toBeUndefined();
    const mail = env.mailer.lastTo(email, 'C06')!;
    expect(mail.text).toContain('Please take out the manager’s name.');
    expect(mail.text).toContain('Your proof was accepted and the file is deleted');
    expect(mail.text).toContain(`/account/reviews/${id}/fix`);
    expect(mail.text).not.toContain('Third one this week');

    const status = await page(b, `/reviews/sent/${id}`);
    expect(status).toContain('Your review needs one change');
    expect(status).not.toContain('Third one this week');
    // My reviews leads straight to the fix, and names each product's link.
    const mine = await page(b, '/account/reviews');
    expect(mine).toContain(`href="/account/reviews/${id}/fix" aria-label="Fix your Patang CRM review"`);
    expect(mine).toContain('aria-label="Patang CRM product page"');
    const form = await page(b, `/account/reviews/${id}/fix`);
    expect(form).toContain(`Follow-ups no longer slip ${people}`);
    expect(form).toContain('Your proof was accepted');
    expect(form).not.toContain('type="file"');

    // Nobody else can open or send it.
    const other = new Browser(env);
    await other.signIn('nosy@kirantraders.example', 'member', 'Asha Rao');
    expect((await other.get(`/account/reviews/${id}/fix`)).status).toBe(404);
    expect((await other.postForm(`/account/reviews/${id}/fix`, valid)).status).toBe(404);

    const again = await b.postForm(`/account/reviews/${id}/fix`, { ...valid, title: 'Follow-ups stopped slipping for us' });
    expect(again.headers.get('location')).toBe(`/reviews/sent/${id}`);
    expect(await row(id)).toMatchObject({ status: 'in_review', title: 'Follow-ups stopped slipping for us', verificationLevel: 3 });
    // It can't be changed a second time while it waits.
    expect((await b.postForm(`/account/reviews/${id}/fix`, { ...valid, title: 'Something else entirely here' })).headers.get('location')).toBe(`/reviews/sent/${id}`);
    expect((await row(id)).title).toBe('Follow-ups stopped slipping for us');
    await take(mod2, id);
    await decide(mod2, id, { action: 'publish' });
    expect(await page(b, '/products/patang-crm/reviews')).toContain('Proof of use · screenshot');
  });

  it('asks for proof, and the changed review must bring it', async () => {
    const { b, id, email } = await send('chakra-crm');
    await take(mod, id);
    await decide(mod, id, { action: 'fix', fixReason: 'no_proof' });
    expect(env.mailer.lastTo(email, 'C03')?.text).toContain('Only the moderator opens the file. We delete it as soon as they decide.');
    const at = `/account/reviews/${id}/fix`;
    expect(await page(b, at)).toContain('data-open="5"');
    const without = await b.postForm(at, valid);
    expect(without.status).toBe(422);
    expect(await without.text()).toContain('Add a file that shows you use Chakra CRM.');
    expect((await b.postForm(at, valid, png())).status).toBe(303);
    expect(await proofOf(id)).toBeDefined();
    await take(mod, id);
    // The file did not show it: the review can still go live, but without the label.
    await decide(mod, id, { action: 'publish', proof: 'no' });
    expect(await row(id)).toMatchObject({ status: 'published', verificationLevel: 1, proofMethod: null });
    expect(await proofOf(id)).toBeUndefined();
  });

  it('keeps notes as plain text, wherever they are shown', async () => {
    const { b, id, email } = await send('chakra-crm');
    const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    await take(mod, id);
    await mod.post(`/reviews/${id}/ask`, { question: `${evil} is this fine?` });
    await take(senior, id);
    expect(await page(senior, `/reviews/${id}`)).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    const form = { action: 'reject', rejectReason: 'fake', note: evil, teamNote: evil };
    const looked = await senior.post(`/reviews/${id}/decide`, { intent: 'look', ...form });
    expect(looked.status).toBe(200);
    expect(await looked.text()).not.toContain('<img src=x');
    await decide(senior, id, form);
    expect(env.mailer.lastTo(email, 'C07')!.html).not.toContain('<script>alert');
    expect(await page(b, `/reviews/sent/${id}`)).not.toContain('<script>alert');
    const ref = /d=(D-[0-9A-Z]{8})/.exec(env.mailer.lastTo(email, 'C07')!.text)![1]!;
    await b.postForm(`/appeals/new?d=${ref}`, { body: `${evil} but we do use it.` });
    const lead = await deskBrowser(env, 'tara', 'Tara Bose', 'trust_lead');
    await take(lead, id);
    const seen = await page(lead, `/reviews/${id}`);
    expect(seen).not.toContain('<script>alert');
    expect(seen).not.toContain('<img src=x');
    // The answer to an appeal can be read before it goes, too.
    for (const action of ['publish', 'reject']) {
      const answer = await lead.post(`/reviews/${id}/decide`, { intent: 'look', action, note: 'We read it again and still think so.' });
      expect(answer.status).toBe(200);
      expect(await answer.text()).toContain('We read it again and still think so.');
    }
    await decide(lead, id, { action: 'reject', note: 'We read it again and still think so.' });
    expect((await row(id)).status).toBe('rejected');
  });

  it('needs the form’s own token', async () => {
    const { id } = await send('chakra-crm');
    await take(mod, id);
    for (const path of ['decide', 'back', 'ask', 'take']) expect((await mod.post(`/reviews/${id}/${path}`, { intent: 'send', action: 'publish' }, { csrf: null })).status).toBe(403);
    expect((await row(id)).status).toBe('in_review');
    await mod.post(`/reviews/${id}/back`, {});
  });

  it('refuses decisions that don’t add up', async () => {
    const { id } = await send('saral-sales', { file: pdf() });
    await take(mod, id);
    for (const [form, message] of [
      [{}, 'Choose what happens to this review.'],
      [{ action: 'delete' }, 'Choose what happens to this review.'],
      [{ action: 'fix', proof: 'no' }, 'Choose what they need to change.'],
      [{ action: 'fix', proof: 'no', fixReason: 'fake' }, 'Choose what they need to change.'],
      [{ action: 'fix', proof: 'invoice', fixReason: 'no_proof' }, 'You said the file shows they use it.'],
      [{ action: 'reject' }, 'Choose why it can’t be published.'],
      [{ action: 'publish', proof: 'maybe' }, 'Open the proof'],
    ] as [Record<string, string>, string][]) {
      const res = await decide(mod, id, form);
      expect(res.status).toBe(422);
      expect(await res.text()).toContain(message);
    }
    expect((await row(id)).status).toBe('in_review');
    // Two decisions sent at once: the first counts, the second finds nothing to decide.
    const both = await Promise.all([decide(mod, id, { action: 'publish', proof: 'no' }), decide(mod, id, { action: 'reject', rejectReason: 'fake' })]);
    expect(both.map((r) => r.headers.get('location')).filter((l) => l?.includes('done=gone'))).toHaveLength(1);
    expect(await env.deps.db.select().from(reviewDecisions).where(eq(reviewDecisions.reviewId, (await row(id)).id))).toHaveLength(1);
  });

  it('withdraws a review when nobody answers, so its writer can start again', async () => {
    const { b, id, email } = await send('saral-books');
    await take(mod, id);
    await decide(mod, id, { action: 'fix', fixReason: 'no_proof' });
    const start = env.clock.now;
    env.clock.advance(13 * DAY);
    await runHousekeeping(env.deps);
    expect((await row(id)).status).toBe('needs_info');
    env.clock.advance(1.1 * DAY);
    await runHousekeeping(env.deps);
    expect((await row(id)).status).toBe('withdrawn');
    await createEventBus().drainAll(env.deps);
    expect(env.mailer.lastTo(email, 'C05')?.text).toContain('we didn’t get proof that you use Saral Books within 14 days');
    expect(await page(b, '/products/saral-books/write')).toContain('Write a review of Saral Books');
    env.clock.now = start;
  });
});

describe('one appeal', () => {
  it('goes to a senior who did not decide first, with new proof, and can put the review live', async () => {
    const { b, id, email } = await send('taara-crm');
    await take(senior, id);
    await decide(senior, id, { action: 'reject', rejectReason: 'wrong_product' });
    const mail = env.mailer.lastTo(email, 'C07')!.text;
    const ref = /\/appeals\/new\?d=(D-[0-9A-Z]{8})/.exec(mail)![1]!;
    expect(mail).toContain('it seems to be about a different product or company.');
    const refused = await page(b, `/reviews/sent/${id}`);
    expect(refused).toContain(`/appeals/new?d=${ref}`);
    expect(refused).toContain('Only you and our moderators can read it.</p>');

    const at = `/appeals/new?d=${ref}`;
    const other = new Browser(env);
    await other.signIn('nosy2@kirantraders.example', 'member', 'Asha Rao');
    expect((await other.get(at)).status).toBe(404);
    expect((await new Browser(env).get(at)).headers.get('location')).toContain('/signin');
    expect(await page(b, at)).toContain('it seems to be about a different product or company.');
    expect((await b.postForm(at, { body: 'No' })).status).toBe(422);
    expect((await b.postForm(at, { body: 'We have paid for Taara CRM since March; the invoice is attached.' }, pdf())).headers.get('location')).toBe(`/reviews/sent/${id}`);
    expect(env.mailer.lastTo(email, 'C20')?.text).toContain('Someone not involved in the first decision');
    expect(await page(b, `/reviews/sent/${id}`)).toContain('Your appeal is in');
    expect((await b.get(at)).headers.get('location')).toBe(`/reviews/sent/${id}`);

    // The Appeals page lists it for seniors (O03); the first decider sees it is not theirs to decide.
    const appealRef = /P-[0-9A-Z]{8}/.exec(env.mailer.lastTo(email, 'C20')!.subject)![0];
    // Everyone else who may decide it hears of it (K11); the first decider doesn't.
    const told = env.mailer.sent.filter((m) => m.subject === `Appeal ${appealRef} needs a decision`);
    expect(told.map((m) => m.to)).toContain('tara@naiview.com');
    expect(told.map((m) => m.to)).not.toContain('asha2@naiview.com');
    expect(told[0]!.text).toContain('Review not published · Taara CRM');
    const listed = await page(senior, '/appeals');
    expect(listed).toContain(appealRef);
    expect(listed).toContain('Review not published · Taara CRM');
    expect(listed).toContain('Your decision: someone else decides');
    expect((await mod.get('/appeals')).status).toBe(403);

    // Neither a moderator nor the first decider can have it.
    expect((await take(mod, id)).headers.get('location')).toContain('done=gone');
    expect((await take(senior, id)).headers.get('location')).toContain('done=gone');
    const lead = await deskBrowser(env, 'dev', 'Dev Menon', 'trust_lead');
    const forLead = await page(lead, '/appeals');
    expect(forLead).toContain(appealRef);
    expect(forLead).toContain(`action="/reviews/${id}/take"`);
    await take(lead, id);
    const desk = await page(lead, `/reviews/${id}`);
    expect(desk).toContain('We have paid for Taara CRM since March');
    expect(desk).toContain('Asha Nair');
    expect((await decide(lead, id, { action: 'publish', proof: 'invoice', note: 'Yes' })).status).toBe(422);
    await decide(lead, id, { action: 'publish', proof: 'invoice', note: 'Your invoice shows you use Taara CRM, so the first decision was wrong.' });
    expect(await row(id)).toMatchObject({ status: 'published', proofMethod: 'invoice' });
    expect(await proofOf(id)).toBeUndefined();
    expect(env.mailer.lastTo(email, 'C21')?.subject).toBe('Your Taara CRM appeal was accepted');
    expect(env.mailer.lastTo(email, 'C02')).toBeUndefined();
    expect(await page(lead, '/appeals')).not.toContain(appealRef);
    expect(await page(lead, '/appeals?show=decided')).toContain(appealRef);
    expect(await page(b, '/products/taara-crm/reviews')).toContain(`r-${id}`);
  });

  it('keeps the first decision when turned down, and a needed change can still be made', async () => {
    const { b, id, email } = await send('taara-crm');
    await take(mod, id);
    await decide(mod, id, { action: 'fix', fixReason: 'off_topic' });
    const ref = /d=(D-[0-9A-Z]{8})/.exec(env.mailer.lastTo(email, 'C06')!.text)![1]!;
    await b.postForm(`/appeals/new?d=${ref}`, { body: 'I think it does describe how we use it every day.' });
    await take(senior, id);
    await decide(senior, id, { action: 'reject', note: 'The second paragraph is about a different tool.' });
    expect((await row(id)).status).toBe('needs_info');
    const answer = env.mailer.lastTo(email, 'C21')!.text;
    expect(answer).toContain('The second paragraph is about a different tool.');
    expect(answer).toContain('You can still make the change we asked for');
    expect(await page(b, `/reviews/sent/${id}`)).not.toContain('/appeals/new');
    expect((await b.postForm(`/account/reviews/${id}/fix`, valid)).status).toBe(303);
    expect((await row(id)).status).toBe('in_review');
  });

  it('closes after 30 days', async () => {
    const { b, id, email } = await send('taara-crm');
    await take(mod, id);
    await decide(mod, id, { action: 'reject', rejectReason: 'fake' });
    const ref = /d=(D-[0-9A-Z]{8})/.exec(env.mailer.lastTo(email, 'C07')!.text)![1]!;
    const start = env.clock.now;
    env.clock.advance(29 * DAY);
    expect((await b.get(`/appeals/new?d=${ref}`)).status).toBe(200);
    env.clock.advance(1.1 * DAY);
    expect((await b.get(`/appeals/new?d=${ref}`)).headers.get('location')).toBe(`/reviews/sent/${id}`);
    env.clock.now = start;
  });
});
