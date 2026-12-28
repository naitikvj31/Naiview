/** Legal notices (L02 to L04): a reviewer answers a business's claim, and a copyright notice takes down only one part, until a counter-notice puts it back. */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { notifications, users } from '../../src/modules/identity/tables';
import { lastDay } from '../../src/modules/safety';
import { copyrightNotices, legalAnswers, legalRequests } from '../../src/modules/safety/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, DESK, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const WRITER = 'notice-writer@example.com';
const OTHER = 'notice-other@example.com';
const CLAIMANT = 'legal@brightdesk.example';
const LIKES = 'Our whole team learned it in a day, and the reports export cleanly to Tally every month.';
const CLAIM = 'The review says our support never replied. Our records show three replies within a day.';
const ANSWER = 'I wrote to support four times in March and got no reply. The emails are attached.';
const COUNTER = 'I wrote these words myself, from a year of using the product with my team.';
const NOTE = 'Checked the notice and the review side by side before deciding.';

let env: TestEnv;
let vikram: Browser;
let ana: Browser;
let mod: Browser;
let writer: Browser;
let other: Browser;
let ids: string[] = [];
let products: string[] = [];
let slugs: string[] = [];

const drain = () => createEventBus().drainAll(env.deps);
const refOf = (id: string) => `R-${id.toUpperCase()}`;
const done = (res: Response) => new URL(res.headers.get('location')!, 'http://x').searchParams.get('done');
const bytes = (s: string) => new TextEncoder().encode(s);
const pdf = () => new File([bytes('%PDF-1.4\n% emails from March\n')], 'emails.pdf', { type: 'application/pdf' });
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const reviewOf = async (id: string) => (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, id)))[0]!;
const requestOf = async (n: number) => (await env.deps.db.select().from(legalRequests).where(eq(legalRequests.number, n)))[0]!;
const actions = async () => (await env.deps.db.select({ a: auditLog.action, kind: auditLog.actorKind }).from(auditLog)).map((r) => `${r.kind}:${r.a}`);

async function log(b: Browser, form: Record<string, string>): Promise<number> {
  const res = await b.post('/legal-requests/new', form);
  expect(res.status, await res.clone().text()).toBe(303);
  return Number(/\/legal-requests\/(\d+)\?done=logged$/.exec(res.headers.get('location')!)![1]);
}
const business = (reviewIds: string[]) => ({ kind: 'business', from: 'The owner of Brightdesk', about: 'Reviews of their help desk', ask: 'Remove as false', received: '', reviews: reviewIds.map(refOf).join(', ') });
const copyright = (id: string, over: Record<string, string> = {}) => ({
  kind: 'copyright',
  from: 'Brightdesk Labs, by email',
  about: '1 review of a help desk',
  ask: 'Take down the copied text',
  received: '',
  reviews: refOf(id),
  part: 'likes',
  claimant: 'Brightdesk Labs',
  claimantEmail: CLAIMANT,
  words: 'This paragraph is copied word for word from our 2026 product brochure, page 4.',
  ...over,
});
const decide = (b: Browser, n: number, form: Record<string, string>) => b.post(`/legal-requests/${n}/decide`, { source: 'yes', tell: 'yes', note: NOTE, ...form });

beforeAll(async () => {
  env = await makeEnv();
  vikram = await deskBrowser(env, 'vikram', 'Vikram Rao', 'trust_lead');
  ana = await deskBrowser(env, 'ana', 'Ana Roy', 'admin');
  mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
  writer = new Browser(env);
  await writer.signIn(WRITER, 'member', 'Kavya Menon');
  other = new Browser(env);
  await other.signIn(OTHER, 'member', 'Rahul Nair');
  // One review per person per listing, so each comes from a different listing.
  const all = await env.deps.db
    .select({ id: reviews.id, publicId: reviews.publicId, listingId: reviews.listingId, name: listings.name, slug: listings.slug })
    .from(reviews)
    .innerJoin(listings, eq(listings.id, reviews.listingId))
    .where(eq(reviews.status, 'published'))
    .limit(80);
  const live = all.filter((r, i) => all.findIndex((x) => x.listingId === r.listingId) === i).slice(0, 4);
  ids = live.map((r) => r.publicId);
  products = live.map((r) => r.name);
  slugs = live.map((r) => r.slug);
  // The newest on their product pages, so the first page shows them.
  const now = env.deps.now();
  await env.deps.db.update(reviews).set({ authorId: await idOf(WRITER), likesText: LIKES, publishedAt: now }).where(inArray(reviews.id, [live[0]!.id, live[2]!.id, live[3]!.id]));
  await env.deps.db.update(reviews).set({ authorId: await idOf(OTHER), publishedAt: now }).where(eq(reviews.id, live[1]!.id));
});
afterAll(() => env.close());

describe('answering a business’s claim (L02)', () => {
  let n = 0;

  it('asks the writer of each review it names, once, with 7 days to answer', async () => {
    n = await log(vikram, business([ids[0]!, ids[1]!]));
    const page = await (await vikram.get(`/legal-requests/${n}`)).text();
    expect(page).toContain('Ask the reviewer');
    expect(page).toContain('Keep and reply');

    expect((await mod.post(`/legal-requests/${n}/ask`, { claim: CLAIM })).status).toBe(403);
    const short = await vikram.post(`/legal-requests/${n}/ask`, { claim: 'It is false.' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Write at least 20 characters.');
    expect(done(await vikram.post(`/legal-requests/${n}/ask`, { claim: CLAIM }))).toBe('asked');
    expect(done(await vikram.post(`/legal-requests/${n}/ask`, { claim: CLAIM }))).toBe('gone');
    await drain();

    const due = lastDay(new Date(env.deps.now().getTime() + 7 * DAY));
    const mail = env.mailer.lastTo(WRITER, 'L02')!;
    expect(mail.subject).toBe(`A company says your ${products[0]} review is false`);
    expect(mail.text).toContain(CLAIM);
    expect(mail.text).toContain(`Send your side by ${due}.`);
    expect(mail.text).toContain(`http://localhost/account/reviews/${ids[0]}/claim?case=LR-00${n}`);
    expect(mail.text).toContain('The company never sees it or your contact details.');
    expect(env.mailer.lastTo(OTHER, 'L02')!.text).toContain(`http://localhost/account/reviews/${ids[1]}/claim?case=LR-00${n}`);
    expect(env.mailer.sent.filter((m) => m.kind === 'L02')).toHaveLength(2);
    const [note] = await env.deps.db.select().from(notifications).where(and(eq(notifications.userId, await idOf(WRITER)), eq(notifications.href, `/account/reviews/${ids[0]}/claim?case=LR-00${n}`)));
    expect(note).toMatchObject({ text: `A company says your ${products[0]} review is false. Send your side by ${due}.`, href: `/account/reviews/${ids[0]}/claim?case=LR-00${n}` });

    const after = await (await vikram.get(`/legal-requests/${n}`)).text();
    expect(after).not.toContain('Ask the reviewer</button>');
    expect(after).toContain('Reviewers’ answers');
    expect(after.match(/No answer yet\. Due /g)).toHaveLength(2);
    expect(await actions()).toContain('staff:legal.claim_asked');
  });

  it('shows the claim only to the review’s writer, who answers once with one checked file', async () => {
    expect((await new Browser(env).get(`/account/reviews/${ids[0]}/claim`)).status).toBe(303);
    expect((await other.get(`/account/reviews/${ids[0]}/claim`)).status).toBe(404);
    expect((await writer.get(`/account/reviews/${ids[2]}/claim`)).status).toBe(404);
    expect((await writer.get('/account/reviews/zzzz/claim')).status).toBe(404);
    const page = await writer.get(`/account/reviews/${ids[0]}/claim`);
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    const html = await page.text();
    expect(html).toContain('A company says your review is false');
    expect(html).toContain(CLAIM);
    expect(html).toContain('enctype="multipart/form-data"');
    expect(html).toContain('name="_csrf"');

    const short = await writer.postForm(`/account/reviews/${ids[0]}/claim`, { answer: 'Not true.' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Write at least 20 characters.');
    const text = await writer.postForm(`/account/reviews/${ids[0]}/claim`, { answer: ANSWER }, new File([bytes('hello')], 'a.txt'), 'evidence');
    expect(text.status).toBe(422);
    expect(await text.text()).toContain('We can open only PDF, JPG and PNG files.');
    const locked = await writer.postForm(`/account/reviews/${ids[0]}/claim`, { answer: ANSWER }, new File([bytes('%PDF-1.7\n/Encrypt 4 0 R\n')], 'locked.pdf'), 'evidence');
    expect(await locked.text()).toContain('This PDF asks for a password');
    // Over 5 MB, but under the 5.5 MB this form may send: the file is refused, not the request.
    const big = await writer.postForm(`/account/reviews/${ids[0]}/claim`, { answer: ANSWER }, new File([bytes('%PDF-1.4\n'), new Uint8Array(5_400_000)], 'big.pdf'), 'evidence');
    expect(big.status).toBe(422);
    expect(await big.text()).toContain('This file is over 5 MB.');
    expect((await writer.post(`/account/reviews/${ids[0]}/claim`, { answer: ANSWER }, { csrf: 'wrong' })).status).toBe(403);

    const sent = await writer.postForm(`/account/reviews/${ids[0]}/claim`, { answer: ANSWER }, pdf(), 'evidence');
    expect(sent.headers.get('location')).toBe(`/account/reviews/${ids[0]}/claim?case=LR-001`);
    expect(await (await writer.get(`/account/reviews/${ids[0]}/claim`)).text()).toContain('We’ve got your answer');
    const [a] = await env.deps.db.select().from(legalAnswers).where(eq(legalAnswers.reviewId, ids[0]!));
    expect(a).toMatchObject({ body: ANSWER, fileType: 'application/pdf' });
    // Sealed with its own key: the store never holds the file as sent.
    const stored = await env.deps.files.get(a!.fileKey!);
    expect(new TextDecoder('latin1').decode(stored!)).not.toContain('%PDF');
    // Once only.
    await writer.postForm(`/account/reviews/${ids[0]}/claim`, { answer: 'A second answer, sent after the first one.' });
    expect((await env.deps.db.select().from(legalAnswers).where(eq(legalAnswers.reviewId, ids[0]!)))[0]!.body).toBe(ANSWER);
    expect(await actions()).toContain('user:legal.claim_answered');
  });

  it('shows the desk each answer, with the file as an audited attachment, and nothing to the business', async () => {
    const page = await (await vikram.get(`/legal-requests/${n}`)).text();
    expect(page).toContain(ANSWER);
    expect(page).toContain(`Download the file for ${refOf(ids[0]!)}`);
    expect(page.match(/No answer yet\. Due /g)).toHaveLength(1);
    expect((await mod.get(`/legal-requests/${n}/answers/${ids[0]}/file`)).status).toBe(403);
    expect((await vikram.get(`/legal-requests/${n}/answers/${ids[1]}/file`)).status).toBe(404);
    const file = await vikram.get(`/legal-requests/${n}/answers/${ids[0]}/file`);
    expect(file.headers.get('content-disposition')).toBe(`attachment; filename="LR-00${n}-${refOf(ids[0]!)}.pdf"`);
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('cache-control')).toBe('private, no-store');
    expect(await file.text()).toContain('%PDF-1.4');
    expect(await actions()).toContain('staff:legal.file_opened');
    expect(await (await new Browser(env).get(`/products/${slugs[0]}/reviews`)).text()).not.toContain(ANSWER);
  });

  it('deletes the file when the request is answered, and keeps what the writer said', async () => {
    const [before] = await env.deps.db.select().from(legalAnswers).where(eq(legalAnswers.reviewId, ids[0]!));
    expect(await (await decide(vikram, n, { decision: 'remove' })).text()).toContain('Without a court order we don’t remove a review');
    expect(done(await decide(vikram, n, { decision: 'keep' }))).toBe('answered');
    await drain();
    expect(await env.deps.files.get(before!.fileKey!)).toBeNull();
    const [after] = await env.deps.db.select().from(legalAnswers).where(eq(legalAnswers.reviewId, ids[0]!));
    expect(after).toMatchObject({ body: ANSWER, fileKey: null, fileBox: null, fileType: null });
    expect((await requestOf(n)).endedAt).not.toBeNull();
    const page = await (await vikram.get(`/legal-requests/${n}`)).text();
    expect(page).toContain('Files were deleted when the request was answered.');
    expect((await vikram.get(`/legal-requests/${n}/answers/${ids[0]}/file`)).status).toBe(404);
    expect(await (await other.get(`/account/reviews/${ids[1]}/claim`)).text()).toContain('Our legal team has decided, so it takes no more answers.');
    await other.postForm(`/account/reviews/${ids[1]}/claim`, { answer: 'Too late, but here is my side of it anyway.' });
    expect((await env.deps.db.select().from(legalAnswers).where(eq(legalAnswers.reviewId, ids[1]!)))[0]!.answeredAt).toBeNull();
    expect((await reviewOf(ids[0]!)).status).toBe('published');
  });
});

describe('the legal desk only', () => {
  it('keeps moderators and members out of every new step', async () => {
    for (const path of ['/legal-requests/1/ask', '/legal-requests/2/court', '/legal-requests/2/put-back']) expect((await mod.post(path, {})).status).toBe(403);
    expect((await mod.get(`/legal-requests/1/answers/${ids[0]}/file`)).status).toBe(403);
    const desk = new Browser(env, {}, DESK);
    expect((await desk.get('/legal-requests/1')).status).not.toBe(200);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});

describe('a copyright notice (L03) and a counter-notice (L04)', () => {
  let n = 0;
  let court = 0;
  // Desk sessions end after 30 idle minutes, so whoever acts after the clock moves signs in fresh.
  let lead: Browser;

  it('is logged for one part of one review, with the claimant’s email encrypted', async () => {
    const two = await vikram.post('/legal-requests/new', copyright(ids[2]!, { reviews: `${refOf(ids[2]!)}, ${refOf(ids[3]!)}` }));
    expect(two.status).toBe(422);
    expect(await two.text()).toContain('Name the one review the notice is about.');
    const blank = await (await vikram.post('/legal-requests/new', copyright(ids[2]!, { part: '', claimant: '', claimantEmail: 'nope', words: '' }))).text();
    expect(blank).toContain('Choose which part copies their material.');
    expect(blank).toContain('Write the claimant’s name.');
    expect(blank).toContain('Enter the claimant’s email, like name@example.com.');
    expect(blank).toContain('Write what the claimant says, in their words.');

    n = await log(vikram, copyright(ids[2]!));
    const [row] = await env.deps.db.select().from(copyrightNotices).where(eq(copyrightNotices.reviewId, ids[2]!));
    expect(row).toMatchObject({ part: 'likes', claimant: 'Brightdesk Labs', removedAt: null });
    expect(row!.claimantEmailEnc).not.toContain('brightdesk');
    const page = await (await vikram.get(`/legal-requests/${n}`)).text();
    expect(page).toContain(`LR-00${n}: Copyright notice`);
    expect(page).toContain('36 h left');
    expect(page).toContain('<dt>Part it names</dt><dd>Does well</dd>');
    expect(page).toContain(CLAIMANT);
    expect(page).toContain('Remove the part it names');
    expect(page).not.toContain('Hide in India only');
    expect(await actions()).toContain('staff:legal.logged');
  });

  it('takes down only that part once a second person approves, and tells the writer how to answer', async () => {
    expect(await (await decide(vikram, n, { decision: 'hide_in' })).text()).toContain('A copyright notice takes down only the part it names, everywhere.');
    expect(await (await decide(vikram, n, { decision: 'remove', tell: '' })).text()).toContain('The reviewer must hear about a copyright notice');
    expect(done(await decide(vikram, n, { decision: 'remove' }))).toBe('waiting');
    expect(done(await vikram.post(`/legal-requests/${n}/approve`, {}))).toBe('same');
    expect((await reviewOf(ids[2]!)).likesText).toBe(LIKES);
    expect(await (await ana.get(`/legal-requests/${n}`)).text()).toContain('Approving now replaces the “Does well” part of the review with “Removed after a copyright notice.”');
    expect(done(await ana.post(`/legal-requests/${n}/approve`, {}))).toBe('part-removed');
    await drain();

    const r = await reviewOf(ids[2]!);
    expect(r).toMatchObject({ status: 'published', likesText: 'Removed after a copyright notice.' });
    expect(r.title).not.toBe('Removed after a copyright notice.');
    const [row] = await env.deps.db.select().from(copyrightNotices).where(eq(copyrightNotices.reviewId, ids[2]!));
    expect(row!.removedAt).not.toBeNull();
    expect(row!.originalEnc).not.toContain('Tally');
    expect(await env.deps.keys.decrypt(row!.originalEnc!)).toBe(LIKES);

    const pub = await (await new Browser(env).get(`/products/${slugs[2]}/reviews`)).text();
    expect(pub).toContain(`id="r-${ids[2]}"`);
    expect(pub).toContain('<dd>Removed after a copyright notice.</dd>');
    expect(pub).not.toContain(LIKES);

    const mail = env.mailer.lastTo(WRITER, 'L03')!;
    expect(mail.subject).toBe(`We removed part of your ${products[2]} review after a copyright notice`);
    expect(mail.text).toContain(`Brightdesk Labs says the “Does well” part of your review of ${products[2]} copies their material`);
    expect(mail.text).toContain(`http://localhost/account/reviews/${ids[2]}/counter-notice?case=LR-00${n}`);
    expect(mail.text).not.toContain(CLAIMANT);
    const notes = await env.deps.db.select().from(notifications).where(eq(notifications.key, `legal-copy:${(await requestOf(n)).id}`));
    expect(notes[0]?.text).toBe(`We removed the “Does well” part of your review of ${products[2]} after a copyright notice.`);

    const list = await (await vikram.get('/legal-requests?show=answered')).text();
    expect(list).toContain('<dt>Review parts removed for copyright</dt><dd>1</dd>');
    expect(list).toContain('<dt>Answered: Remove the part it names</dt><dd>1</dd>');
    expect(list).toContain('<dt>Reviews removed</dt><dd>0</dd>');
    const trail = await actions();
    expect(trail).toContain('staff:legal.approved');
    expect(trail).toContain('staff:review.part_removed');
  });

  it('lets only the writer send a counter-notice, and tells the claimant they have 14 days', async () => {
    expect((await other.get(`/account/reviews/${ids[2]}/counter-notice`)).status).toBe(404);
    expect((await writer.get(`/account/reviews/${ids[0]}/counter-notice`)).status).toBe(404);
    const page = await (await writer.get(`/account/reviews/${ids[2]}/counter-notice`)).text();
    expect(page).toContain('Send a counter-notice');
    expect(page).toContain('Brightdesk Labs says the “Does well” part of your review copies their material');
    expect(page).toContain(LIKES);
    expect(page).not.toContain(CLAIMANT);

    const unconfirmed = await writer.post(`/account/reviews/${ids[2]}/counter-notice`, { counter: COUNTER });
    expect(unconfirmed.status).toBe(422);
    expect(await unconfirmed.text()).toContain('Confirm that the material is yours, or that you may use it.');
    expect(await (await writer.post(`/account/reviews/${ids[2]}/counter-notice`, { counter: 'Mine.', confirm: 'yes' })).text()).toContain('Write at least 20 characters.');
    const sent = await writer.post(`/account/reviews/${ids[2]}/counter-notice`, { counter: COUNTER, confirm: 'yes' });
    expect(sent.headers.get('location')).toBe(`/account/reviews/${ids[2]}/counter-notice?case=LR-00${n}`);
    await drain();

    const due = lastDay(new Date(env.deps.now().getTime() + 14 * DAY));
    const mail = env.mailer.lastTo(CLAIMANT, 'L04')!;
    expect(mail.subject).toBe(`The reviewer answered your copyright notice LR-00${n}`);
    expect(mail.text).toContain('Hi Brightdesk Labs, the reviewer says the material you reported on');
    expect(mail.text).toContain(`by ${due}`);
    expect(mail.text).not.toContain(COUNTER);
    expect(mail.text).not.toContain(WRITER);
    expect(await (await writer.get(`/account/reviews/${ids[2]}/counter-notice`)).text()).toContain('We’ve sent your counter-notice');
    // Once only.
    await writer.post(`/account/reviews/${ids[2]}/counter-notice`, { counter: COUNTER, confirm: 'yes' });
    await drain();
    expect(env.mailer.sent.filter((m) => m.kind === 'L04')).toHaveLength(1);

    expect((await requestOf(n)).endedAt).toBeNull();
    const list = await (await vikram.get('/legal-requests')).text();
    expect(list).toContain(`LR-00${n}: Copyright notice`);
    expect(list).toMatch(/Court case: 1[45] days left/);
    const desk = await (await vikram.get(`/legal-requests/${n}`)).text();
    expect(desk).toContain(COUNTER);
    expect(desk).toContain('Record a court case');
    expect(desk).not.toContain('Put it back</button>');
    expect(await actions()).toContain('user:legal.counter_notice');
  });

  it('refuses “Put it back” before the claimant’s date, and puts the part back after it', async () => {
    expect(done(await vikram.post(`/legal-requests/${n}/put-back`, {}))).toBe('early');
    expect((await reviewOf(ids[2]!)).likesText).toBe('Removed after a copyright notice.');
    expect((await mod.post(`/legal-requests/${n}/put-back`, {})).status).toBe(403);

    env.clock.advance(15 * DAY);
    lead = await deskBrowser(env, 'farah', 'Farah Khan', 'trust_lead');
    expect(await (await lead.get('/legal-requests')).text()).toContain('Can be put back');
    expect(await (await lead.get(`/legal-requests/${n}`)).text()).toContain('Put it back</button>');
    expect(done(await lead.post(`/legal-requests/${n}/put-back`, {}))).toBe('put-back');
    await drain();
    expect((await reviewOf(ids[2]!)).likesText).toBe(LIKES);
    expect(await (await new Browser(env).get(`/products/${slugs[2]}/reviews`)).text()).toContain(LIKES);
    const [row] = await env.deps.db.select().from(copyrightNotices).where(eq(copyrightNotices.reviewId, ids[2]!));
    expect(row).toMatchObject({ restored: true });
    expect((await requestOf(n)).endedAt).not.toBeNull();
    const notes = await env.deps.db.select().from(notifications).where(eq(notifications.key, `legal-back:${(await requestOf(n)).id}`));
    expect(notes[0]?.text).toBe(`We put the “Does well” part of your review of ${products[2]} back up. The claimant showed us no court case.`);
    expect(await (await writer.get(`/account/reviews/${ids[2]}/counter-notice`)).text()).toContain('The part is back up');
    expect(done(await lead.post(`/legal-requests/${n}/put-back`, {}))).toBe('gone');
    const trail = await actions();
    expect(trail).toContain('staff:legal.put_back');
    expect(trail).toContain('staff:review.part_restored');
  });

  it('keeps the part down once a court case is recorded', async () => {
    const admin = await deskBrowser(env, 'kabir', 'Kabir Das', 'admin');
    const moderator = await deskBrowser(env, 'tara', 'Tara Shah', 'moderator');
    court = await log(lead, copyright(ids[3]!, { part: 'title' }));
    const { title } = await reviewOf(ids[3]!);
    await decide(lead, court, { decision: 'remove' });
    expect(done(await admin.post(`/legal-requests/${court}/approve`, {}))).toBe('part-removed');
    expect((await reviewOf(ids[3]!)).title).toBe('Removed after a copyright notice.');
    // No counter-notice yet: there is nothing to record.
    expect(done(await lead.post(`/legal-requests/${court}/court`, { court: 'Delhi High Court, CS(COMM) 41/2027' }))).toBe('gone');
    await writer.post(`/account/reviews/${ids[3]}/counter-notice`, { counter: COUNTER, confirm: 'yes' });

    expect((await moderator.post(`/legal-requests/${court}/court`, { court: 'Delhi High Court, CS(COMM) 41/2027' })).status).toBe(403);
    expect((await lead.post(`/legal-requests/${court}/court`, { court: 'Ok' })).status).toBe(422);
    expect(done(await lead.post(`/legal-requests/${court}/court`, { court: 'Delhi High Court, CS(COMM) 41/2027' }))).toBe('court');
    expect((await requestOf(court)).endedAt).not.toBeNull();
    expect(await (await writer.get(`/account/reviews/${ids[3]}/counter-notice`)).text()).toContain('A court has this case now');
    const page = await (await lead.get(`/legal-requests/${court}`)).text();
    expect(page).toContain('<dt>Court case</dt><dd>Delhi High Court, CS(COMM) 41/2027</dd>');
    expect(page).toContain(title);
    expect(await actions()).toContain('staff:legal.court_recorded');

    // The claimant's 14 days pass: the court case still keeps it down.
    env.clock.advance(15 * DAY);
    const later = await deskBrowser(env, 'omar', 'Omar Sheikh', 'trust_lead');
    expect(done(await later.post(`/legal-requests/${court}/put-back`, {}))).toBe('gone');
    expect((await reviewOf(ids[3]!)).title).toBe('Removed after a copyright notice.');
  });
});

describe('housekeeping', () => {
  it('deletes leftover files and the claimant’s email a year after the case ends, and keeps the rest', async () => {
    // A file still in the store when its case ended, say because the store was down.
    const [a] = await env.deps.db.select().from(legalAnswers).where(eq(legalAnswers.reviewId, ids[0]!));
    const { sealed, keyBox } = await env.deps.keys.sealFile(bytes('%PDF-1.4\n% left behind\n'));
    await env.deps.files.put('legal-answer-left-behind', sealed);
    await env.deps.db.update(legalAnswers).set({ fileKey: 'legal-answer-left-behind', fileBox: keyBox, fileType: 'application/pdf', fileSize: 22 }).where(eq(legalAnswers.id, a!.id));

    const early = await runHousekeeping(env.deps);
    expect(early).toMatchObject({ legalFiles: 0, claimantEmails: 0 });

    env.clock.advance(366 * DAY);
    const swept = await runHousekeeping(env.deps);
    expect(swept).toMatchObject({ legalFiles: 1, claimantEmails: 2 });
    await drain();
    expect(await env.deps.files.get('legal-answer-left-behind')).toBeNull();
    const notices = await env.deps.db.select().from(copyrightNotices);
    expect(notices.map((x) => x.claimantEmailEnc)).toEqual([null, null]);
    expect(notices.every((x) => x.claimant === 'Brightdesk Labs' && x.originalEnc)).toBe(true);
    expect((await env.deps.db.select().from(legalAnswers).where(eq(legalAnswers.id, a!.id)))[0]!.body).toBe(ANSWER);
    const desk = await deskBrowser(env, 'nadia', 'Nadia Ali', 'trust_lead');
    const [first] = await env.deps.db.select({ n: legalRequests.number }).from(legalRequests).where(eq(legalRequests.id, notices[0]!.requestId));
    expect(await (await desk.get(`/legal-requests/${first!.n}`)).text()).toContain('Deleted a year after the case ended');
    expect(await runHousekeeping(env.deps)).toMatchObject({ legalFiles: 0, claimantEmails: 0 });
  });
});
