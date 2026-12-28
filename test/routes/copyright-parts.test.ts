/** Text down after a copyright notice stays down whatever its writer sends, and several cases about one review stay apart. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { notifications, users } from '../../src/modules/identity/tables';
import { COPY_NOTE, eraseAuthor, removePart } from '../../src/modules/reviews';
import { sendEdit } from '../../src/modules/reviews/edits';
import { copyrightParts, reviewDecisions, reviewEdits, reviewQueue, reviews } from '../../src/modules/reviews/tables';
import { lastDay } from '../../src/modules/safety';
import { deadlineIn, legalRef } from '../../src/modules/safety/legal-domain';
import { copyrightNotices, legalAnswers, legalRequests } from '../../src/modules/safety/tables';
import { legalExport } from '../../src/modules/safety/legal-notices';
import { uuidv7 } from '../../src/platform/crypto';
import { inZone } from '../../src/platform/zone';
import { emailDate } from '../../src/views/email/send';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const CLAIMANT = 'legal@brightdesk.example';
const CLAIM = 'The review says our support never replied. Our records show three replies within a day.';
const ANSWER = 'I wrote to support four times in March and got no reply. The emails are attached.';
const COUNTER = 'I wrote these words myself, from a year of using the product with my team.';
const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '3', part_ease_of_use: '4', part_support: '3', part_value: '4', part_features: '4', part_setup: 'na', recommend: '6',
  title: 'Good pipeline view for a small team',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};
const NEW_DISLIKES = 'Reports still need the higher plan, and support answers only in the mornings.';

let env: TestEnv;
let lead: Browser;
let admin: Browser;
let n = 0;
let staff = 0;

const drain = () => createEventBus().drainAll(env.deps);
const refOf = (id: string) => `R-${id.toUpperCase()}`;
const done = (res: Response) => new URL(res.headers.get('location')!, 'http://x').searchParams.get('done');
const rowOf = async (id: string) => (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, id)))[0]!;
const noticeOf = async (num: number) =>
  (await env.deps.db.select({ n: copyrightNotices }).from(copyrightNotices).innerJoin(legalRequests, eq(legalRequests.id, copyrightNotices.requestId)).where(eq(legalRequests.number, num)))[0]!.n;
const pdf = () => new File([new TextEncoder().encode('%PDF-1.4\n% emails from March\n')], 'emails.pdf', { type: 'application/pdf' });

async function write(b: Browser, slug: string, over: Record<string, string> = {}): Promise<string> {
  const page = await (await b.get(`/products/${slug}/write`)).text();
  const t = /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
  env.clock.advance(6 * 60_000);
  const res = await b.post(`/products/${slug}/write`, { ...valid, ...over, t });
  return res.headers.get('location')!.split('/').pop()!;
}

/** A new member's live review. */
async function live(slug = 'saral-sales'): Promise<{ b: Browser; id: string; email: string }> {
  const email = `parts.${++n}@kirantraders.example`;
  const b = new Browser(env);
  await b.signIn(email, 'member', 'Kiran Shah');
  const id = await write(b, slug);
  const r = await rowOf(id);
  await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.deps.now() }).where(eq(reviews.id, r.id));
  await env.deps.db.delete(reviewQueue).where(eq(reviewQueue.reviewId, r.id));
  return { b, id, email };
}

/** Logs a request and returns its number. */
async function log(form: Record<string, string>): Promise<number> {
  const res = await lead.post('/legal-requests/new', { about: '1 review of a CRM', ask: 'Take it down', received: '', ...form });
  expect(res.status, await res.clone().text()).toBe(303);
  return Number(/(\d+)\?done=logged$/.exec(res.headers.get('location')!)![1]);
}
async function notice(id: string, part = 'likes', claimant = 'Brightdesk Labs'): Promise<{ num: number; done: string | null }> {
  const num = await log({
    kind: 'copyright', from: `${claimant}, by email`, reviews: refOf(id), part, claimant, claimantEmail: CLAIMANT,
    words: 'This paragraph is copied word for word from our 2026 product brochure, page 4.',
  });
  await lead.post(`/legal-requests/${num}/decide`, { source: 'yes', tell: 'yes', note: 'Checked the notice and the review side by side.', decision: 'remove' });
  const res = done(await admin.post(`/legal-requests/${num}/approve`, {}));
  await drain();
  return { num, done: res };
}
async function ask(id: string, claim = CLAIM): Promise<number> {
  const num = await log({ kind: 'business', from: 'The owner of Brightdesk', reviews: refOf(id) });
  expect(done(await lead.post(`/legal-requests/${num}/ask`, { claim }))).toBe('asked');
  await drain();
  return num;
}
const counter = (b: Browser, id: string, num: number) => b.post(`/account/reviews/${id}/counter-notice?case=${legalRef(num)}`, { counter: COUNTER, confirm: 'yes' });
const edit = (b: Browser, id: string, over: Record<string, string> = {}) => b.post(`/account/reviews/${id}/edit`, { rating: '3', likes: valid.likes, dislikes: valid.dislikes, reason: 'changed', offered: '', ...over });

beforeAll(async () => {
  env = await makeEnv({ TRUST_STAGE: 'steady' });
});
beforeEach(async () => {
  // Desk sessions end after a quiet spell, and these tests move the clock on.
  lead = await deskBrowser(env, `lead${++staff}`, 'Vikram Rao', 'trust_lead');
  admin = await deskBrowser(env, `admin${staff}`, 'Ana Roy', 'admin');
});
afterAll(() => env.close());

describe('a part that is down', () => {
  it('keeps its note when the writer pastes the words back, and goes back up after', async () => {
    const { b, id } = await live();
    const { num } = await notice(id);
    const page = await (await b.get(`/account/reviews/${id}/edit`)).text();
    expect(page).not.toContain('name="likes"');
    expect(page).toContain('You can’t change this part while it’s down.');
    const res = await edit(b, id, { dislikes: NEW_DISLIKES });
    // A person looks first: the words could come back in the other part.
    expect(res.headers.get('location')).toBe(`/account/reviews/${id}/edit?sent=in_review`);
    const mod = await deskBrowser(env, `mod${++staff}`, 'Meera Iyer', 'moderator');
    await mod.post(`/reviews/${id}/take`, {});
    expect(await (await mod.get(`/reviews/${id}`)).text()).toContain('A copyright notice is in force');
    await mod.post(`/reviews/${id}/edit-decide`, { action: 'publish' });
    expect(await rowOf(id)).toMatchObject({ likesText: COPY_NOTE, dislikesText: NEW_DISLIKES });

    await counter(b, id, num);
    env.clock.advance(16 * DAY);
    const later = await deskBrowser(env, `later${++staff}`, 'Farah Khan', 'trust_lead');
    expect(done(await later.post(`/legal-requests/${num}/put-back`, {}))).toBe('put-back');
    expect(await rowOf(id)).toMatchObject({ likesText: valid.likes, dislikesText: NEW_DISLIKES });
    expect(await env.deps.db.select().from(copyrightParts).where(eq(copyrightParts.reviewId, (await rowOf(id)).id))).toEqual([]);
  });

  it('lets the writer change only the stars', async () => {
    const { b, id } = await live();
    await notice(id);
    const same = await edit(b, id);
    expect(same.status).toBe(422);
    expect(await same.text()).toContain('Nothing has changed yet.');
    expect((await edit(b, id, { rating: '2' })).status).toBe(303);
  });

  it('stays down when the takedown lands while an edit is being checked', async () => {
    const { b, id, email } = await live();
    const review = await rowOf(id);
    const [listing] = await env.deps.db.select().from(listings).where(eq(listings.id, review.listingId));
    const [u] = await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email)));
    let taken = false;
    // The edit is saved in one transaction and checked in the next; this runs between them.
    const keys = new Proxy(env.deps.keys, {
      get(t, k) {
        if (k === 'hash') {
          return async (kind: never, v: string) => {
            if (kind === 'ip-prefix' && !taken) {
              taken = true;
              await env.deps.db.transaction((tx) => removePart(tx, uuidv7(), id, 'likes', 'LR-900', env.deps.now()));
            }
            return t.hash(kind, v);
          };
        }
        const v = Reflect.get(t, k) as unknown;
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    const viewer = { id: u!.id, state: 'active', displayName: 'Kiran Shah', emailDomain: 'kirantraders.example', verificationLevel: 1, createdAt: new Date(0) };
    const res = await sendEdit({ ...env.deps, keys }, {
      viewer: viewer as never, review, listing: listing!, reply: undefined, ipPrefix: '198.18.9', network: { asn: null, country: 'IN' }, deviceId: null, teams: [],
      form: { rating: '4', likes: `${valid.likes} It works offline.`, dislikes: valid.dislikes, reason: 'changed', offered: '' },
    });
    expect(taken).toBe(true);
    expect(res).toEqual({ kind: 'sent', status: 'rejected' });
    expect(await rowOf(id)).toMatchObject({ likesText: COPY_NOTE, rating: 3 });
    const [e] = await env.deps.db.select().from(reviewEdits).where(eq(reviewEdits.reviewId, review.id));
    expect(e!.status).toBe('rejected');
    expect((await b.get(`/account/reviews/${id}/edit`)).status).toBe(200);
  });

  it('keeps its note through a change a moderator asked for', async () => {
    const { b, id } = await live();
    await notice(id, 'title');
    await notice(id, 'likes');
    const r = await rowOf(id);
    const now = env.deps.now();
    await env.deps.db.update(reviews).set({ status: 'needs_info' }).where(eq(reviews.id, r.id));
    await env.deps.db.insert(reviewDecisions).values({ id: uuidv7(), publicId: 'fixparts', reviewId: r.id, action: 'fix', reason: 'unclear', note: 'Say more.', teamNote: '', decidedBy: uuidv7(), decidedAt: now, replyBy: new Date(now.getTime() + 7 * DAY) });
    const page = await (await b.get(`/account/reviews/${id}/fix`)).text();
    expect(page).not.toContain('name="title"');
    expect(page).not.toContain('name="likes"');
    expect(page).toContain('name="dislikes"');
    const res = await b.post(`/account/reviews/${id}/fix`, { ...valid, dislikes: NEW_DISLIKES });
    expect(res.status, await res.clone().text()).toBe(303);
    expect(await rowOf(id)).toMatchObject({ status: 'in_review', title: COPY_NOTE, likesText: COPY_NOTE, dislikesText: NEW_DISLIKES });
  });

  it('sends a review to a person when its writer deleted the first one and wrote it again', async () => {
    const { b, id } = await live('neev-crm');
    // Nobody else's words, so only the notice can hold it back.
    const words = {
      title: 'Follow-ups stopped slipping for us',
      likes: 'Reminders arrive before each visit, and the map groups shops by street, which cut our driving on Mondays.',
      dislikes: 'Importing old contacts from a spreadsheet took two tries.',
      problem: 'Field visits were planned on paper. Everyone now sees the same route each morning.',
    };
    // The same steps with no notice go live at once.
    await b.post(`/account/reviews/${id}/delete`, { confirm: 'yes' });
    const plain = await write(b, 'neev-crm', words);
    expect((await rowOf(plain)).status).toBe('published');
    await notice(plain);
    env.clock.advance(3_600_000);
    await b.post(`/account/reviews/${plain}/delete`, { confirm: 'yes' });
    const again = await write(b, 'neev-crm', words);
    expect(await rowOf(again)).toMatchObject({ status: 'in_review' });
    const mod = await deskBrowser(env, `mod${++staff}`, 'Meera Iyer', 'moderator');
    expect(await (await mod.get('/reviews')).text()).toContain('earlier words are down for copyright');
    await mod.post(`/reviews/${again}/take`, {});
    expect(await (await mod.get(`/reviews/${again}`)).text()).toContain('A copyright notice is in force');
    const author = (await rowOf(again)).authorId;
    await env.deps.db.transaction((tx) => eraseAuthor(tx, author, false, env.deps.now()));
    expect(await env.deps.db.select().from(copyrightParts).where(eq(copyrightParts.authorId, author))).toEqual([]);
  });

  it('can’t be faked: nobody can write the note themselves', async () => {
    const { b, id } = await live();
    const res = await edit(b, id, { dislikes: COPY_NOTE });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Write this in your own words.');
  });
});

describe('two notices on one part', () => {
  it('keeps the part down until both cases end', async () => {
    const { b, id, email } = await live();
    const first = await notice(id);
    const second = await notice(id, 'likes', 'Northwind Studio');
    expect(first.done).toBe('part-removed');
    expect(second.done).toBe('part-shared');
    expect(await env.deps.keys.decrypt((await noticeOf(second.num)).originalEnc!)).toBe(valid.likes);
    expect(env.mailer.lastTo(email, 'L03')!.text).toContain('Northwind Studio says');

    await counter(b, id, first.num);
    env.clock.advance(16 * DAY);
    lead = await deskBrowser(env, `lead${++staff}`, 'Farah Khan', 'trust_lead');
    expect(await (await lead.get(`/legal-requests/${first.num}`)).text()).toContain('closing this case leaves it down');
    expect(done(await lead.post(`/legal-requests/${first.num}/put-back`, {}))).toBe('put-held');
    await drain();
    expect((await rowOf(id)).likesText).toBe(COPY_NOTE);
    expect(await noticeOf(first.num)).toMatchObject({ restored: false, held: true });
    expect(await (await b.get(`/account/reviews/${id}/counter-notice?case=${legalRef(first.num)}`)).text()).toContain('another copyright notice names it too');
    const [note] = await env.deps.db.select().from(notifications).where(eq(notifications.key, `legal-back:${(await noticeOf(first.num)).requestId}`));
    expect(note!.text).toContain(`${legalRef(first.num)} is closed`);

    await counter(b, id, second.num);
    env.clock.advance(16 * DAY);
    lead = await deskBrowser(env, `lead${++staff}`, 'Farah Khan', 'trust_lead');
    expect(done(await lead.post(`/legal-requests/${second.num}/put-back`, {}))).toBe('put-back');
    expect((await rowOf(id)).likesText).toBe(valid.likes);
  });
});

describe('two cases about one review', () => {
  it('opens each notice from its own email, and the oldest waiting one without a case', async () => {
    const { b, id } = await live();
    const one = await notice(id, 'title', 'Brightdesk Labs');
    env.clock.advance(60_000);
    const two = await notice(id, 'likes', 'Northwind Studio');
    const path = `/account/reviews/${id}/counter-notice`;
    expect(await (await b.get(path)).text()).toContain('Brightdesk Labs says');
    expect(await (await b.get(`${path}?case=${legalRef(two.num)}`)).text()).toContain('Northwind Studio says');
    await counter(b, id, two.num);
    expect((await noticeOf(two.num)).counterAt).not.toBeNull();
    expect((await noticeOf(one.num)).counterAt).toBeNull();
    expect(await (await b.get(`${path}?case=${legalRef(one.num)}`)).text()).toContain('Send a counter-notice');
    await counter(b, id, one.num);
    expect((await noticeOf(one.num)).counterAt).not.toBeNull();
    expect((await b.get(`${path}?case=LR-999`)).status).toBe(404);
    expect((await b.get(`${path}?case=nope`)).status).toBe(404);
  });

  it('files an answer under the claim it was written for, even when a second claim came meanwhile', async () => {
    const { b, id } = await live();
    const one = await ask(id);
    const form = /action="([^"]+\/claim[^"]*)"/.exec(await (await b.get(`/account/reviews/${id}/claim`)).text())![1]!;
    env.clock.advance(60_000);
    const two = await ask(id, 'The review says exports cost extra. Our price list shows they are free on every plan.');
    await b.postForm(form, { answer: ANSWER });
    const rows = await env.deps.db.select({ num: legalRequests.number, body: legalAnswers.body }).from(legalAnswers).innerJoin(legalRequests, eq(legalRequests.id, legalAnswers.requestId)).where(eq(legalAnswers.reviewId, id));
    expect(Object.fromEntries(rows.map((r) => [r.num, r.body]))).toEqual({ [one]: ANSWER, [two]: null });
    expect(await (await b.get(`/account/reviews/${id}/claim`)).text()).toContain('exports cost extra');
  });
});

describe('deadlines printed as a day', () => {
  it('last until that day has ended everywhere', () => {
    for (const at of ['2026-12-28T00:00:00Z', '2026-12-28T09:14:00Z', '2026-12-28T11:59:59Z', '2026-12-28T12:00:00Z', '2026-12-28T23:59:59Z']) {
      const now = new Date(at);
      const end = deadlineIn(14, now);
      expect(end.getTime() - now.getTime()).toBeGreaterThanOrEqual(14 * DAY - 1);
      expect(end.getTime() - now.getTime()).toBeLessThanOrEqual(15 * DAY);
      for (const zone of ['Pacific/Auckland', 'Asia/Kolkata', 'UTC', 'America/Los_Angeles']) {
        expect(inZone(zone, () => lastDay(end))).toBe(lastDay(end));
        // A second later, it is a later day wherever the reader is.
        expect(emailDate(new Date(end.getTime() + 1), zone)).not.toBe(lastDay(end));
      }
    }
  });

  it('keeps “Put it back” closed on the claimant’s last day', async () => {
    const { b, id } = await live();
    const { num } = await notice(id);
    await counter(b, id, num);
    await drain();
    const { replyBy } = await noticeOf(num);
    expect(env.mailer.lastTo(CLAIMANT, 'L04')!.text).toContain(`by ${lastDay(replyBy!)}`);
    env.clock.advance(replyBy!.getTime() - env.deps.now().getTime() - 60_000);
    lead = await deskBrowser(env, `lead${++staff}`, 'Farah Khan', 'trust_lead');
    expect(done(await lead.post(`/legal-requests/${num}/put-back`, {}))).toBe('early');
  });
});

describe('a review that isn’t up', () => {
  it('tells the approver what approving does, and doesn’t tell the writer the rest stays up', async () => {
    const { b, id, email } = await live();
    await env.deps.db.update(reviews).set({ status: 'in_review' }).where(eq(reviews.publicId, id));
    const num = await log({ kind: 'copyright', from: 'Brightdesk Labs, by email', reviews: refOf(id), part: 'likes', claimant: 'Brightdesk Labs', claimantEmail: CLAIMANT, words: 'This paragraph is copied word for word from our brochure.' });
    await lead.post(`/legal-requests/${num}/decide`, { source: 'yes', tell: 'yes', note: 'Checked the notice and the review side by side.', decision: 'remove' });
    const page = await (await admin.get(`/legal-requests/${num}`)).text();
    expect(page).toContain('it could go live later. Approving now replaces');
    expect(page).not.toContain('already gone');
    await admin.post(`/legal-requests/${num}/approve`, {});
    await drain();
    expect(env.mailer.lastTo(email, 'L03')!.text).not.toContain('The rest of your review stays up');
    expect(await (await b.get(`/account/reviews/${id}/counter-notice`)).text()).not.toContain('The rest of your review stays up');
  });
});

describe('what the writer sent the legal desk', () => {
  const sendFile = async (b: Browser, id: string) => {
    await ask(id);
    await b.postForm(`/account/reviews/${id}/claim`, { answer: ANSWER }, pdf(), 'evidence');
    const [a] = await env.deps.db.select().from(legalAnswers).where(eq(legalAnswers.reviewId, id));
    expect(await env.deps.files.get(a!.fileKey!)).not.toBeNull();
    return a!.fileKey!;
  };
  const left = async (id: string) => (await env.deps.db.select().from(legalAnswers).where(and(eq(legalAnswers.reviewId, id))))[0]!;

  it('is in their data download, without the claimant’s email', async () => {
    const { b, id } = await live();
    await sendFile(b, id);
    const { num } = await notice(id);
    await counter(b, id, num);
    const out = await legalExport(env.deps.db, [id]);
    expect(out.claims[0]).toMatchObject({ claim: CLAIM, yourAnswer: ANSWER, file: { type: 'application/pdf' } });
    expect(out.copyrightNotices[0]).toMatchObject({ case: legalRef(num), part: 'likes', yourCounterNotice: COUNTER });
    expect(JSON.stringify(out)).not.toMatch(/brightdesk\.example|Enc|fileKey|fileBox/);
  });

  it('loses its file with the review, while the words stay for the case', async () => {
    const { b, id } = await live();
    const key = await sendFile(b, id);
    await b.post(`/account/reviews/${id}/delete`, { confirm: 'yes' });
    await drain();
    expect(await env.deps.files.get(key)).toBeNull();
    expect(await left(id)).toMatchObject({ body: ANSWER, fileKey: null, fileBox: null });
  });

  it('loses its file with the account, even when the review stays up', async () => {
    const { b, id } = await live();
    const key = await sendFile(b, id);
    const { authorId } = await rowOf(id);
    await env.deps.db.transaction((tx) => eraseAuthor(tx, authorId, true, env.deps.now()));
    await drain();
    expect((await rowOf(id)).status).toBe('published');
    expect(await env.deps.files.get(key)).toBeNull();
    expect(await left(id)).toMatchObject({ body: ANSWER, fileKey: null });
  });

  it('loses its file after a year even if nobody ever decided', async () => {
    const { b, id } = await live();
    const key = await sendFile(b, id);
    env.clock.advance(366 * DAY);
    await runHousekeeping(env.deps);
    await drain();
    expect(await env.deps.files.get(key)).toBeNull();
  });
});
