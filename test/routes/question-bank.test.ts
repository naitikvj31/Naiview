/** The question bank (section 55, K11): extra questions on the review form, changed only by two people, answered by taps. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { categories, listings } from '../../src/modules/catalog/tables';
import { draftsExport, reviewsExport } from '../../src/modules/reviews';
import { eraseAuthor } from '../../src/modules/reviews/privacy';
import { moveReview } from '../../src/modules/reviews/moves';
import type { ReviewForm } from '../../src/modules/reviews/domain';
import { BANK, checkQuestionText, type ExtraAnswer, hasRoom } from '../../src/modules/reviews/question-rules';
import { formQuestions, questionChanges, reviewDrafts, reviews } from '../../src/modules/reviews/tables';
import { users } from '../../src/modules/identity/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const WRITE = '/products/patang-crm/write';
const WHY = 'Buyers keep asking about this in support.';
const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '4', part_ease_of_use: '4', part_support: '5', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
  title: 'Good pipeline view for a small team',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: '', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};

let env: TestEnv;
let lead: Browser;
let admin: Browser;
let mod: Browser;
let crm: { id: string; slug: string };
let other: { id: string; slug: string };

const db = () => env.deps.db;
const done = (res: Response) => new URL(res.headers.get('location')!, 'http://x').searchParams.get('done');
const refOf = (res: Response) => new URL(res.headers.get('location')!, 'http://x').hash.slice(1);
const live = async (text: string) => (await db().select().from(formQuestions).where(and(eq(formQuestions.text, text), eq(formQuestions.state, 'live'))))[0];
const change = async (ref: string) => (await db().select().from(questionChanges).where(eq(questionChanges.ref, ref)))[0]!;
const reviewAt = async (res: Response) => (await db().select().from(reviews).where(eq(reviews.publicId, res.headers.get('location')!.split('/').pop()!)))[0]!;
const idOf = async (email: string) => (await db().select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const approve = (b: Browser, ref: string) => b.post(`/question-bank/changes/${ref}/approve`, {});

/** Asked by the trust lead, approved by the admin. */
async function add(text: string, kind = 'stars', category = crm.slug) {
  const asked = await lead.post(`/question-bank?category=${category}`, { text, kind, why: WHY });
  expect(done(asked), await asked.clone().text()).toBe('asked');
  expect(done(await approve(admin, refOf(asked)))).toBe('approved');
  return (await live(text))!;
}
async function ask(id: string, form: Record<string, string>, category = crm.slug) {
  const res = await lead.post(`/question-bank/questions/${id}?category=${category}`, { why: WHY, ...form });
  return { res, ref: res.status === 303 ? refOf(res) : '' };
}
async function writer(email: string) {
  const w = new Browser(env);
  await w.signIn(email);
  const page = await (await w.get(WRITE)).text();
  env.clock.advance(2 * 60_000);
  return { w, page, t: /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '' };
}

beforeAll(async () => {
  env = await makeEnv();
  lead = await deskBrowser(env, 'bankasha', 'Asha Vora', 'trust_lead');
  admin = await deskBrowser(env, 'bankravi', 'Ravi Vora', 'admin');
  mod = await deskBrowser(env, 'bankmira', 'Mira Vora', 'senior_moderator');
  const l = (await db().select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
  const cats = await db().select().from(categories);
  crm = cats.find((x) => x.id === l.primaryCategoryId)!;
  other = cats.find((x) => x.id !== crm.id)!;
});
afterAll(() => env.close());

describe('rules', () => {
  it('checks the name: length, characters, neutral words, no personal data', () => {
    const says = (t: string) => checkQuestionText(t)[0]?.message ?? '';
    expect(says('Offline mode')).toBe('');
    expect(says('ab')).toContain('3 to 40 characters');
    expect(says('x'.repeat(41))).toContain('You have 41');
    for (const t of ['See a.example', 'Ask me @ work', 'Call 98765 43210', '<b>Reports</b>', 'Why use it?']) expect(says(t), t).toContain('simple punctuation');
    expect(says('Your Salary band')).toContain('Remove “Salary”');
    expect(says('Best reports')).toContain('“Best” pushes people');
  });

  it('counts the questions of every category against each category', () => {
    const q = (categoryId: string | null) => ({ categoryId });
    expect(hasRoom([q(null), q(null), q('a')], 'a')).toBe(true);
    expect(hasRoom([q(null), q(null), q('a'), q('a')], 'a')).toBe(false);
    expect(hasRoom([q(null), q(null), q('a'), q('a')], 'b')).toBe(true);
    expect(hasRoom([q(null), q(null), q('a'), q('a')], null)).toBe(false);
  });
});

describe('the desk', () => {
  it('is for trust leads and admins, under Catalog, with the core questions fixed', async () => {
    for (const path of ['/question-bank', '/question-bank?category=all']) expect((await mod.get(path)).status).toBe(403);
    expect((await mod.post('/question-bank', { text: 'Offline mode', kind: 'stars', why: WHY })).status).toBe(403);
    expect((await mod.post('/question-bank/changes/QB-AAAAAA/approve', {})).status).toBe(403);
    expect((await lead.post('/question-bank', { text: 'Offline mode', kind: 'stars', why: WHY }, { csrf: null })).status).toBe(403);
    expect((await lead.get('/question-bank?category=nope')).status).toBe(404);
    const html = await (await lead.get(`/question-bank?category=${crm.slug}`)).text();
    expect(html).toContain('No extra questions.');
    expect(html).toContain('can’t be changed or turned off here');
    expect(html).toContain('href="/question-bank"');
  });

  it('leaves the review form exactly as it was while there are none', async () => {
    const { page } = await writer('first@kirantraders.example');
    expect(page).not.toContain('extra_');
    expect(page).not.toContain('A little more about');
  });

  it('says what is wrong, and refuses a name the form already uses', async () => {
    const bad = await lead.post('/question-bank', { text: 'Best app', kind: '', why: 'short' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    for (const m of ['Choose how people answer it.', 'pushes people toward an answer', 'Say why in 10 to 300 characters. You have 5.']) expect(html).toContain(m);
    expect(await (await lead.post('/question-bank', { text: 'value for money', kind: 'stars', why: WHY })).text()).toContain('is already on the form');
    expect(await db().select().from(questionChanges)).toHaveLength(0);
  });

  it('goes live only when a second person approves, and the database refuses the same one', async () => {
    const asked = await lead.post(`/question-bank?category=${crm.slug}`, { text: '  Offline   mode ', kind: 'stars', why: WHY });
    expect(done(asked)).toBe('asked');
    const ref = refOf(asked);
    expect(ref).toMatch(/^QB-[0-9A-Z]{6}$/);
    expect(done(await approve(lead, ref))).toBe('same');
    const w = await change(ref);
    await expect(db().update(questionChanges).set({ status: 'approved', decidedBy: w.askedBy }).where(eq(questionChanges.id, w.id))).rejects.toThrow();
    await expect(db().update(questionChanges).set({ status: 'approved' }).where(eq(questionChanges.id, w.id))).rejects.toThrow();
    expect(await db().select().from(formQuestions)).toHaveLength(0);
    expect((await writer('second@kirantraders.example')).page).not.toContain('extra_');

    const list = await (await admin.get('/approvals')).text();
    expect(list).toContain('Add “Offline mode”');
    expect(list).toContain(`href="/question-bank#${ref}"`);
    expect(await (await lead.get('/question-bank')).text()).not.toContain(`Approve ${ref}`);
    expect(done(await approve(admin, ref))).toBe('approved');
    expect(done(await approve(admin, ref))).toBe('gone');
    const q = (await live('Offline mode'))!;
    expect(q).toMatchObject({ kind: 'stars', version: 1, family: q.id, categoryId: crm.id });
    const log = await db().select().from(auditLog).where(eq(auditLog.target, `question:${ref}`));
    expect(log.map((x) => x.action).sort()).toEqual(['review.question_approved', 'review.question_asked']);
    expect(await (await lead.get('/question-bank')).text()).toContain('approved by Ravi Vora');
  });

  it('can be withdrawn or turned down, and changes nothing', async () => {
    const asked = await lead.post('/question-bank', { text: 'Dark mode', kind: 'thumbs', why: WHY });
    expect(done(await admin.post(`/question-bank/changes/${refOf(asked)}/close`, {}))).toBe('closed');
    expect(done(await approve(admin, refOf(asked)))).toBe('gone');
    expect(await live('Dark mode')).toBeUndefined();
  });
});

describe('answers', () => {
  let stars: string;
  let thumbs: string;

  it('asks them as optional, only in their category, and keeps the words answered', async () => {
    stars = (await live('Offline mode'))!.id;
    thumbs = (await add('Data export', 'thumbs')).id;
    const elsewhere = await add('Gift boxes', 'stars', other.slug);
    const { w, page, t } = await writer('tanvi@kirantraders.example');
    expect(page).toContain('A little more about Patang CRM');
    expect(page.indexOf(`extra_${stars}`)).toBeLessThan(page.indexOf(`extra_${thumbs}`));
    expect(page).not.toContain(elsewhere.id);
    // Nonsense, and an answer to a question this form didn't ask, are no answers.
    const row = await reviewAt(await w.post(WRITE, { ...valid, t, [`extra_${stars}`]: '4', [`extra_${thumbs}`]: 'maybe', [`extra_${elsewhere.id}`]: '5' }));
    expect(row.extraAnswers).toEqual([{ id: stars, text: 'Offline mode', kind: 'stars', value: 4 }]);
    const none = await writer('ishaan@kirantraders.example');
    expect((await reviewAt(await none.w.post(WRITE, { ...valid, t: none.t, [`extra_${thumbs}`]: 'na' }))).extraAnswers).toEqual([]);

    const sent = await (await w.get(`/reviews/sent/${row.publicId}`)).text();
    expect(sent).toContain('Your other answers');
    expect(sent).toContain('4 of 5');
    // The desk's question page counts it.
    expect(await (await lead.get(`/question-bank?category=${crm.slug}`)).text()).toContain('1 to 5 stars · 1 answer<');
  });

  it('keeps taps when the form comes back with errors, and in a draft', async () => {
    const { w, t } = await writer('drafty@kirantraders.example');
    const back = await w.post(WRITE, { ...valid, t, title: '', [`extra_${thumbs}`]: 'down' });
    expect(back.status).toBe(422);
    expect(await back.text()).toMatch(new RegExp(`name="extra_${thumbs}" value="down" checked`));
    await w.post(WRITE, { ...valid, t, intent: 'save', [`extra_${thumbs}`]: 'down' });
    expect(await (await w.get(WRITE)).text()).toMatch(new RegExp(`name="extra_${thumbs}" value="down" checked`));
    expect(JSON.stringify(await draftsExport(db(), await idOf('drafty@kirantraders.example')))).toContain('"Data export":"down"');
    // A draft from before the bank existed still opens.
    const [d] = await db().select().from(reviewDrafts);
    const { extras: _, ...old } = d!.form;
    await db().update(reviewDrafts).set({ form: old as ReviewForm });
    expect((await w.get(WRITE)).status).toBe(200);
    expect(JSON.stringify(await draftsExport(db(), d!.authorId))).toContain('"extras":{}');
  });

  it('starts a new version for new words, and old reviews keep theirs, also when sent back for a fix', async () => {
    const { w, t } = await writer('fixer@kirantraders.example');
    const row = await reviewAt(await w.post(WRITE, { ...valid, t, [`extra_${stars}`]: '2' }));
    const { ref } = await ask(stars, { go: 'change', text: 'Works offline', place: '1' });
    expect(done((await ask(stars, { go: 'off' })).res)).toBe('waiting');
    expect(await (await admin.get('/question-bank')).text()).toContain('Change “Works offline”');
    expect(done(await approve(admin, ref))).toBe('approved');
    const v2 = (await live('Works offline'))!;
    expect(v2).toMatchObject({ version: 2, family: stars, sort: 1 });
    expect((await db().select().from(formQuestions).where(eq(formQuestions.id, stars)))[0]).toMatchObject({ text: 'Offline mode', state: 'replaced' });
    expect((await writer('newer@kirantraders.example')).page).toContain('Works offline');
    // A replaced question can't be brought back beside its new wording.
    expect(done((await ask(stars, { go: 'on' })).res)).toBe('gone');

    const publicId = row.publicId;
    expect(row.status).toBe('in_review');
    await mod.post(`/reviews/${publicId}/take`, {});
    expect(await (await mod.get(`/reviews/${publicId}`)).text()).toContain('Offline mode: 2 of 5');
    const fix = await mod.post(`/reviews/${publicId}/decide`, { action: 'fix', fixReason: 'off_topic', note: '', teamNote: '', intent: 'send' });
    expect(done(fix)).toBe('fix');
    const html = await (await w.get(`/account/reviews/${publicId}/fix`)).text();
    expect(html).toContain('Offline mode');
    expect(html).not.toContain('Works offline');
    expect(html).toContain(`extra_${thumbs}`);
    expect(html).toMatch(new RegExp(`name="extra_${stars}" value="2" checked`));
    const sent = await w.post(`/account/reviews/${publicId}/fix`, { ...valid, t: '', [`extra_${stars}`]: '3', [`extra_${thumbs}`]: 'up' });
    expect(sent.status, await sent.clone().text()).toBe(303);
    expect((await reviewAt(sent)).extraAnswers.map((a) => [a.text, a.value])).toEqual([['Offline mode', 3], ['Data export', 1]]);
  });

  it('survive an edit and a move, stay off public pages, and reach the desk and the download', async () => {
    const [row] = await db().select().from(reviews).where(eq(reviews.authorId, await idOf('fixer@kirantraders.example')));
    const kept = row!.extraAnswers;
    await mod.post(`/reviews/${row!.publicId}/take`, {});
    expect(done(await mod.post(`/reviews/${row!.publicId}/decide`, { action: 'publish', note: '', teamNote: '', intent: 'send' }))).toBe('publish');
    const w = new Browser(env);
    await w.signIn('fixer@kirantraders.example');
    const edit = await w.post(`/account/reviews/${row!.publicId}/edit`, { rating: '3', likes: `${valid.likes} It still does.`, dislikes: valid.dislikes, reason: 'changed' });
    expect(edit.status).toBe(303);
    expect((await db().select().from(reviews).where(eq(reviews.id, row!.id)))[0]!.extraAnswers).toEqual(kept);

    const page = await (await new Browser(env).get('/products/patang-crm/reviews')).text();
    expect(page).toContain(row!.publicId);
    expect(page).not.toContain('Offline mode');
    expect(await (await w.get(`/reviews/sent/${row!.publicId}`)).text()).toContain('These don’t show on your public review.');
    expect((await reviewsExport(db(), row!.authorId))[0]!.moreQuestions).toEqual([{ asked: 'Offline mode', answered: '3 of 5' }, { asked: 'Data export', answered: 'Liked it' }]);

    const [patang] = await db().select().from(listings).where(eq(listings.slug, 'patang-crm'));
    const [target] = await db().select().from(listings).where(eq(listings.primaryCategoryId, other.id));
    await db().update(listings).set({ companyName: patang!.companyName }).where(eq(listings.id, target!.id));
    expect(await moveReview(env.deps, row!.authorId, { publicId: row!.publicId, slug: target!.slug, reason: WHY })).toBe('ok');
    expect((await db().select().from(reviews).where(eq(reviews.id, row!.id)))[0]!.extraAnswers).toEqual(kept);
  });

  it('go with the review, and from a removed review’s note, when the account is erased', async () => {
    const id = await idOf('tanvi@kirantraders.example');
    await db().update(reviews).set({ status: 'removed' }).where(eq(reviews.authorId, id));
    await db().transaction((tx) => eraseAuthor(tx, id, true, env.clock.now));
    expect((await db().select().from(reviews).where(eq(reviews.authorId, id)))[0]!.extraAnswers).toEqual([]);
  });
});

describe('order, on and off, and the limit', () => {
  it('moves a question without a new version', async () => {
    const q = (await live('Data export'))!;
    expect((await ask(q.id, { go: 'change', text: 'Data export', place: '2' })).res.status).toBe(422);
    expect((await ask(q.id, { go: 'change', text: 'Data export', place: '9' })).res.status).toBe(422);
    const { ref } = await ask(q.id, { go: 'change', text: 'Data export', place: '1' });
    expect(done(await approve(admin, ref))).toBe('approved');
    expect((await live('Data export'))!.id).toBe(q.id);
    const { page } = await writer('order@kirantraders.example');
    expect(page.indexOf('Data export')).toBeLessThan(page.indexOf('Works offline'));
  });

  it('turns one off and on again with a second person each time', async () => {
    const q = (await live('Works offline'))!;
    const off = await ask(q.id, { go: 'off' });
    expect(await live('Works offline')).toBeDefined();
    expect(done(await approve(admin, off.ref))).toBe('approved');
    expect((await writer('offf@kirantraders.example')).page).not.toContain('Works offline');
    const on = await ask(q.id, { go: 'on' });
    expect(done(await approve(admin, on.ref))).toBe('approved');
    expect((await live('Works offline'))!.id).toBe(q.id);
  });

  it(`stops at ${BANK.perReview} on a review, counting what waits, and checks again at approval`, async () => {
    await add('Setup help', 'thumbs', 'all');
    const a = await lead.post(`/question-bank?category=${crm.slug}`, { text: 'Fourth one', kind: 'stars', why: WHY });
    expect(done(a)).toBe('asked');
    const full = await lead.post(`/question-bank?category=${crm.slug}`, { text: 'Fifth one', kind: 'stars', why: WHY });
    expect(await full.text()).toContain('more than 4 extra questions');
    expect((await lead.post('/question-bank', { text: 'Fifth one', kind: 'stars', why: WHY })).status).toBe(422);
    // Same words, waiting: refused too.
    expect(await (await lead.post('/question-bank', { text: 'fourth ONE', kind: 'stars', why: WHY })).text()).toContain('is already on the form');
    // One slipped in behind the first check.
    const [extra] = await db().select().from(formQuestions).where(eq(formQuestions.text, 'Setup help'));
    const sneaky = crypto.randomUUID();
    await db().insert(formQuestions).values({ ...extra!, id: sneaky, family: sneaky, text: 'Sneaky one' });
    expect(done(await approve(admin, refOf(a)))).toBe('full');
    await db().delete(formQuestions).where(eq(formQuestions.id, sneaky));
    expect(done(await approve(admin, refOf(a)))).toBe('approved');
    const { page } = await writer('many@kirantraders.example');
    const at = ['Setup help', 'Data export', 'Works offline', 'Fourth one'].map((t) => page.indexOf(`>${t}<`));
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(at[0]).toBeGreaterThan(0);
  });
});

describe('a business’s insights', () => {
  it('has totals from 5 answers up, closed questions marked, on screen and in the CSV', async () => {
    const q = (await live('Data export'))!;
    const old = (await db().select().from(formQuestions).where(eq(formQuestions.text, 'Offline mode')))[0]!;
    const [patang] = await db().select().from(listings).where(eq(listings.slug, 'patang-crm'));
    const some = await db().select().from(reviews).where(and(eq(reviews.listingId, patang!.id), eq(reviews.status, 'published'))).limit(5);
    expect(some).toHaveLength(5);
    const set = (n: number, answers: ExtraAnswer[]) => db().update(reviews).set({ extraAnswers: answers, publishedAt: env.clock.now }).where(eq(reviews.id, some[n]!.id));
    for (const i of [0, 1, 2, 3]) await set(i, [{ id: q.id, text: q.text, kind: 'thumbs', value: i ? 1 : 0 }, { id: old.id, text: old.text, kind: 'stars', value: 4 }]);
    const owner = new Browser(env);
    await owner.signIn(env.sample.ownerEmails.find((e) => e.endsWith('patangcrm.example'))!, 'business');
    const base = '/business/listings/patang-crm/insights';
    const few = await (await owner.get(base)).text();
    expect(few).toContain('Extra questions');
    expect(few).not.toContain('75% liked it');
    await set(4, [{ id: q.id, text: q.text, kind: 'thumbs', value: 1 }, { id: old.id, text: old.text, kind: 'stars', value: 5 }]);
    const html = await (await owner.get(base)).text();
    expect(html).toContain('80% liked it · 5 answers');
    expect(html).toContain('4.2 of 5 · 5 answers');
    expect(html).toContain('No longer asked');
    const csv = await (await owner.get(/href="([^"]*insights\.csv[^"]*)"/.exec(html)![1]!.replace(/&amp;/g, '&'))).text();
    expect(csv).toContain('Extra question,Data export,5,80% liked it');
    expect(csv).toContain('Extra question,Offline mode (no longer asked),5,4.2');
    await createEventBus().drainAll(env.deps);
  });
});
