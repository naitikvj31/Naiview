/** The community: the hub, category questions, who may post there and under what name, reports, and what search engines see. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { categories, listings } from '../../src/modules/catalog/tables';
import { eraseCommunityAuthor, pollVotesExport, postsExport } from '../../src/modules/community';
import { answers, pollVotes, questions } from '../../src/modules/community/tables';
import { listingStats } from '../../src/modules/discovery/tables';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const ASKED = 'Which billing app works offline?';
const TOPIC = '/community/topics/accounting';

let env: TestEnv;
let kavya: Browser;
let omar: Browser;
let riya: Browser;
let visitor: Browser;
/** /community/{code}, and the question's public address. */
let base: string;
let page: string;

const deliver = () => createEventBus().drainAll(env.deps);
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const settled = async (email: string) => void (await env.deps.db.update(users).set({ createdAt: new Date(env.clock.now.getTime() - 8 * DAY) }).where(eq(users.id, await idOf(email))));
const text = async (b: Browser, path: string, status = 200) => {
  const res = await b.get(path);
  expect(res.status, path).toBe(status);
  return res.text();
};
const member = async (email: string, name: string, as: 'member' | 'business' = 'member') => {
  const b = new Browser(env);
  await b.signIn(email, as, name);
  return b;
};
const lastQuestion = async (author: string) => (await env.deps.db.select().from(questions).where(eq(questions.authorId, await idOf(author)))).at(-1)!;
const answerOf = async (author: string) => (await env.deps.db.select().from(answers).where(eq(answers.authorId, await idOf(author)))).at(-1)!;
const purged = () => env.edge.purged.flat();

beforeAll(async () => {
  env = await makeEnv();
  visitor = new Browser(env);
  kavya = await member('kavya@chaiwala.example', 'Kavya Iyer');
  omar = await member('omar@leafyfoods.example', 'Omar Ali');
  riya = await member('riya@patangcrm.example', 'Riya Kapoor', 'business');
});
afterAll(() => env.close());

describe('the hub with nothing in it', () => {
  it('opens for everyone, cached, and stays out of search', async () => {
    for (const path of ['/community', TOPIC, '/community?show=unanswered']) {
      const res = await visitor.get(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('public');
      expect(res.headers.get('cache-tag')).toContain('community');
      const html = await res.text();
      expect(metaOf(html).robots).toBe('noindex, follow');
      expect(html).not.toContain('name="_csrf"');
      expect(html).toContain('No questions here yet.');
    }
    expect(await text(visitor, '/categories/accounting')).toContain(`<a href="${TOPIC}">Questions about accounting software</a>`);
    await text(visitor, '/community/topics/no-such-category', 404);
    await text(visitor, '/community?page=2', 404);
  });
});

describe('asking about a category', () => {
  it('needs a sign-in, a category and the usual text rules', async () => {
    expect((await visitor.get('/community/ask')).headers.get('location')).toMatch(/^\/signin/);
    expect((await visitor.post('/community/ask?category=accounting', { question: ASKED })).headers.get('location')).toMatch(/^\/signin/);
    expect(await text(kavya, '/community/ask')).toContain('/community/ask?category=accounting');
    expect((await kavya.post('/community/ask?category=nothing', { question: ASKED })).status).toBe(404);
    for (const [form, message] of [
      [{ question: 'Is it good?' }, 'Write your question in at least 15 characters.'],
      [{ question: 'Is it better than www.rival.com for us?' }, 'Remove phone numbers, email addresses and links.'],
      [{ question: ASKED, need: 'made-up' }, 'Choose a need from the list.'],
    ] as const) {
      const res = await kavya.post('/community/ask?category=accounting', form);
      expect(res.status).toBe(422);
      expect(await res.text()).toContain(message);
    }
    expect((await kavya.post('/community/ask?category=accounting', { question: ASKED }, { csrf: 'wrong' })).status).toBe(403);
    expect(await env.deps.db.select().from(questions)).toHaveLength(0);
  });

  it('gives the question its own page, on the hub and its category', async () => {
    env.edge.purged.length = 0;
    const res = await kavya.post('/community/ask?category=accounting', { question: ASKED, details: 'The shop loses its connection twice a day.' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/community\/[0-9a-z]{8}\/answer\?done=asked$/);
    base = res.headers.get('location')!.split('/answer')[0]!;
    page = `${base}-which-billing-app-works-offline`;
    expect(await text(kavya, res.headers.get('location')!)).toContain('Your question is up. We’ll email you when someone answers.');
    await deliver();
    const q = await lastQuestion('kavya@chaiwala.example');
    expect(purged()).toEqual(expect.arrayContaining(['community', `q-${q.id}`]));
    const html = await text(visitor, page);
    expect(html).toContain(`<h1 class="h1 scam-body">${ASKED}</h1>`);
    const m = metaOf(html);
    expect(m).toMatchObject({ canonical: `${ORIGIN}${page}`, robots: 'noindex, follow' });
    expect(m.ld.some((d) => d['@type'] === 'QAPage')).toBe(false);
    for (const path of ['/community', TOPIC, '/community?show=unanswered']) expect(await text(visitor, path), path).toContain(`href="${page}"`);
    expect(await text(visitor, '/community/topics/crm')).not.toContain(page);
    // Other words after the code go to the right address.
    for (const odd of [base, `${base}-buy-now`]) expect((await visitor.get(odd)).headers.get('location')).toBe(page);
    await text(visitor, `${base}x`, 404);
    await text(visitor, `/products/patang-crm/questions/${q.publicId}`, 404);
  });

  it('lists product questions too, only while the product is listed', async () => {
    const asked = await kavya.post('/products/patang-crm/questions', { question: 'Can two people share one login?' });
    const path = asked.headers.get('location')!.split('?')[0]!;
    const code = path.split('/').pop()!;
    expect(await text(visitor, '/community')).toContain(`href="${path}"`);
    expect(await text(visitor, '/community/topics/crm')).toContain(`href="${path}"`);
    expect((await visitor.get(`/community/${code}`)).headers.get('location')).toBe(path);
    await env.deps.db.update(listings).set({ state: 'suspended' }).where(eq(listings.slug, 'patang-crm'));
    expect(await text(visitor, '/community')).not.toContain(path);
    await env.deps.db.update(listings).set({ state: 'claimed' }).where(eq(listings.slug, 'patang-crm'));
  });
});

describe('answering, and naming products', () => {
  it('links listed products only, as links people added', async () => {
    const unlisted = await omar.post(`${base}/answer`, { answer: 'We keep our bills on paper and type them in later.', products: 'Rival Books' });
    expect(unlisted.status).toBe(422);
    expect(await unlisted.text()).toContain('“Rival Books” isn’t listed on NaiView.');
    const many = await omar.post(`${base}/answer`, { answer: 'We keep our bills on paper and type them in later.', products: 'Saral Books, Hisaab Pro, Bahi Ledger, Khata Cloud' });
    expect(await many.text()).toContain('Name 3 products at most.');
    env.edge.purged.length = 0;
    const res = await omar.post(`${base}/answer`, { answer: 'Saral Books saves bills on the phone and sends them later.', products: 'saral books, hisaab-pro, Saral Books' });
    expect(res.headers.get('location')).toBe(`${base}/answer?done=answered`);
    await deliver();
    expect(purged()).toContain('community');
    const html = await text(visitor, page);
    expect(html).toContain('<a href="/products/saral-books/reviews" rel="ugc nofollow"');
    expect(html).toContain('<a href="/products/hisaab-pro/reviews" rel="ugc nofollow"');
    const mail = env.mailer.lastTo('kavya@chaiwala.example', 'C26')!;
    expect(mail.subject).toBe('Your question about accounting software has an answer');
    expect(mail.text).toContain(`${ORIGIN}${page}`);
    const m = metaOf(html);
    expect(m.robots).toBe('index, follow');
    const ld = m.ld.find((d) => d['@type'] === 'QAPage') as { mainEntity: Record<string, unknown> };
    expect(ld.mainEntity).toMatchObject({ name: ASKED, answerCount: 1, url: `${ORIGIN}${page}` });
    const map = await text(visitor, '/sitemaps/questions.xml');
    expect(map).toContain(`${ORIGIN}${page}`);
    // One answered question is too thin for the hub or its category.
    expect(map).not.toContain('/community</loc>');
    expect(metaOf(await text(visitor, '/community')).robots).toBe('noindex, follow');
  });

  it('never moves a rating or a rank', async () => {
    const ranks = async () => [...(await text(visitor, '/categories/accounting')).matchAll(/href="\/products\/([a-z-]+)\/reviews"/g)].map((x) => x[1]);
    const stats = () => env.deps.db.select().from(listingStats).orderBy(listingStats.listingId);
    const numbers = await stats();
    const before = await ranks();
    const zoya = await member('zoya@leafyfoods.example', 'Zoya Khan');
    expect((await zoya.post(`${base}/answer`, { answer: 'Khata Cloud did it for our two shops all year.', products: 'Khata Cloud' })).status).toBe(303);
    await deliver();
    expect(before.length).toBeGreaterThan(3);
    expect(await ranks()).toEqual(before);
    expect(await stats()).toEqual(numbers);
  });

  it('labels a business in the category, and anyone from a listed company elsewhere', async () => {
    // Riya runs Patang CRM: in CRM she answers for it, and can't ask.
    expect((await riya.post('/community/ask?category=crm', { question: 'What is the best CRM in the country?' })).status).toBe(403);
    await settled('kavya@chaiwala.example');
    await kavya.post('/community/ask?category=crm', { question: 'Which CRM is quick to learn for a new team?' });
    const crm = `/community/${(await lastQuestion('kavya@chaiwala.example')).publicId}`;
    expect((await riya.post(`${crm}/answer`, { answer: 'Ours takes an afternoon. We train your first five people.', products: 'Patang CRM' })).status).toBe(303);
    expect(await answerOf('riya@patangcrm.example')).toMatchObject({ company: 'Patang Labs' });
    expect(await text(visitor, (await visitor.get(crm)).headers.get('location')!)).toContain('Answer from Patang Labs');
    // In accounting she is a buyer, still with her company beside her name.
    expect((await riya.post(`${base}/answer`, { answer: 'We bill from Ganit Books, and it needs a connection.' })).status).toBe(303);
    expect((await answerOf('riya@patangcrm.example')).vendorId).toBeNull();
    expect(await text(visitor, page)).toContain('Works at Patang Labs');
    // A colleague without a role on the team can't speak in their own category.
    const dev = await member('dev@patangcrm.example', 'Dev Rao');
    expect(await text(dev, `${crm}/answer`)).toContain('You work at Patang Labs');
    expect((await dev.post(`${crm}/answer`, { answer: 'It is the best one by far, trust me on this.' })).status).toBe(403);
    expect((await dev.post('/community/ask?category=crm', { question: 'Why is Patang CRM so good at this?' })).status).toBe(403);
  });
});

describe('posting without a name', () => {
  const HIDDEN = 'Our accountant left over this, so I would check exports first.';

  it('is refused to new accounts and to anyone from a listed company', async () => {
    const early = await member('ira@quiet.example', 'Ira Sen');
    expect(await text(early, `${base}/answer`)).not.toContain('Post without my name');
    expect((await early.post(`${base}/answer`, { answer: HIDDEN, anonymous: 'yes' })).status).toBe(422);
    await settled('riya@patangcrm.example');
    const own = await riya.post('/community/ask?category=accounting', { question: 'Is Patang CRM good with accounts too?', anonymous: 'yes' });
    expect(own.status).toBe(422);
    expect(await own.text()).toContain('Only members with no product on NaiView can leave their name out');
    const dev = await member('dev@patangcrm.example', 'Dev Rao');
    await settled('dev@patangcrm.example');
    expect((await dev.post(`${base}/answer`, { answer: 'Patang CRM keeps bills offline very well.', products: 'Patang CRM', anonymous: 'yes' })).status).toBe(422);
    await expect(env.deps.db.update(answers).set({ anonymous: true }).where(eq(answers.authorId, await idOf('riya@patangcrm.example')))).rejects.toThrow();
  });

  it('shows “A member” to readers and in emails, and the name to the desk only', async () => {
    await settled('ira@quiet.example');
    const ira = await member('ira@quiet.example', 'Ira Sen');
    expect(await text(ira, `${base}/answer`)).toContain('Post without my name');
    env.clock.advance(DAY);
    expect((await ira.post(`${base}/answer`, { answer: HIDDEN, anonymous: 'yes' })).status).toBe(303);
    await deliver();
    const html = await text(visitor, page);
    expect(html).toContain('A member');
    expect(html).not.toMatch(/Ira/);
    expect(env.mailer.lastTo('kavya@chaiwala.example', 'C26')!.text).not.toMatch(/Ira/);
    const mira = await deskBrowser(env, 'mira', 'Mira Rao', 'moderator');
    const a = await answerOf('ira@quiet.example');
    expect(a).toMatchObject({ authorName: 'A member', anonymous: true });
    const list = await text(mira, '/questions');
    expect(list).toContain(`A-${a.publicId.toUpperCase()}`);
    expect(list).toContain('Accounting software');
    const found = await text(mira, `/questions/answer/${a.publicId}`);
    expect(found).toContain('Ira Sen. Readers see “A member”.');
    expect(found).toContain('Posted without a name');
  });

  it('works on a product question too, without the “Reviewed” line that would narrow it down', async () => {
    const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
    const [r] = await env.deps.db.select({ id: reviews.authorId }).from(reviews).where(eq(reviews.listingId, l!.id)).limit(1);
    let email = '';
    for (const e of env.sample.reviewerEmails) if ((await idOf(e)) === r!.id) email = e;
    await settled(email);
    const reviewer = new Browser(env);
    await reviewer.signIn(email);
    const [q] = await env.deps.db.select().from(questions).where(eq(questions.listingId, l!.id));
    const at = `/products/patang-crm/questions/${q!.publicId}`;
    expect((await reviewer.post(`${at}/answers`, { answer: 'You can, but the two of you see one history.', anonymous: 'yes' })).status).toBe(303);
    const html = await text(visitor, at);
    expect(html).toContain('A member');
    expect(html).not.toContain('Reviewed Patang CRM');
  });
});

describe('the answer that helped, reports and removals', () => {
  it('is marked on the asker’s own page, and shows first', async () => {
    const a = await answerOf('omar@leafyfoods.example');
    expect((await omar.post(`${base}/accept`, { answer: a.publicId })).status).toBe(403);
    expect(await text(kavya, `${base}/answer`)).toContain('This answer helped');
    expect((await kavya.post(`${base}/accept`, { answer: a.publicId })).headers.get('location')).toBe(`${base}/answer?done=accepted`);
    await deliver();
    expect(env.mailer.lastTo('omar@leafyfoods.example', 'C27')!.text).toContain(`${ORIGIN}${page}#a-${a.publicId}`);
    expect(await text(visitor, page)).toContain('Accepted answer');
  });

  it('takes a report, and a removal clears every copy and says why', async () => {
    const a = await answerOf('omar@leafyfoods.example');
    const at = `${base}/answers/${a.publicId}/report`;
    expect((await visitor.get(at)).status).toBe(303);
    expect((await kavya.post(at, { reason: 'spam' })).headers.get('location')).toBe(`${base}/answer?done=reported#a-${a.publicId}`);
    expect(await text(kavya, `${base}/answer?done=reported`)).toContain('Thanks for the report.');
    env.clock.advance(1000);
    const mira = await deskBrowser(env, 'mina', 'Mina Rao', 'moderator');
    env.edge.purged.length = 0;
    const res = await mira.post(`/questions/answer/${a.publicId}/remove`, { reason: 'spam' });
    expect(res.status).toBe(303);
    await deliver();
    expect(purged()).toEqual(expect.arrayContaining(['community', `q-${a.questionId}`]));
    expect(env.mailer.lastTo('omar@leafyfoods.example', 'C28')!.text).toContain('We removed your answer about accounting software because it advertised something');
    expect(await text(visitor, page)).not.toContain('sends them later');
    expect((await omar.post(`${base}/answer`, { answer: 'Posting the same thing in other words this time.' })).headers.get('location')).toBe(`${base}/answer`);
    expect(await text(omar, `${base}/answer`)).toContain('A moderator removed your answer here');
  });
});

describe('the hub once it has something to read', () => {
  it('joins the sitemap from three answered questions', async () => {
    const [cat] = await env.deps.db.select().from(categories).where(eq(categories.slug, 'helpdesk'));
    const [asker, helper] = [await idOf('kavya@chaiwala.example'), await idOf('omar@leafyfoods.example')];
    const now = env.deps.now();
    for (let i = 0; i < 23; i++) {
      const id = uuidv7(now.getTime());
      await env.deps.db.insert(questions).values({ id, publicId: `hd${String(i).padStart(2, '0')}xyzw`, categoryId: cat!.id, authorId: asker, authorName: 'Kavya I.', body: `Shared inbox question ${i} for a small team?`, createdAt: now });
      if (i < 3) await env.deps.db.insert(answers).values({ id: uuidv7(now.getTime()), publicId: `ha${String(i).padStart(2, '0')}xyzw`, questionId: id, authorId: helper, authorName: 'Omar A.', body: 'Yes, and it took us a day.', createdAt: now });
    }
    const map = await text(visitor, '/sitemaps/questions.xml');
    expect(map).toContain(`<loc>${ORIGIN}/community</loc>`);
    expect(map).toContain(`<loc>${ORIGIN}/community/topics/helpdesk</loc>`);
    const wrong: string[] = [];
    for (const [, url] of map.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const m = metaOf(await text(visitor, url!.slice(ORIGIN.length)));
      const [t, d] = [m.title!.length, m.description!.length];
      if (m.robots !== 'index, follow' || m.canonical !== url || t < 30 || t > 60 || d < 70 || d > 155) wrong.push(`${url}: ${m.robots} ${t} ${d} ${m.title}`);
    }
    expect(wrong).toEqual([]);
    const second = metaOf(await text(visitor, '/community/topics/helpdesk?page=2'));
    expect(second).toMatchObject({ canonical: `${ORIGIN}/community/topics/helpdesk?page=2`, robots: 'index, follow' });
    // A filtered view points to the plain page.
    expect(metaOf(await text(visitor, '/community/topics/helpdesk?show=unanswered'))).toMatchObject({ canonical: `${ORIGIN}/community/topics/helpdesk`, robots: 'noindex, follow' });
  });
});

describe('polls', () => {
  const CHOICES = 'Saral Books\nHisaab Pro\nA notebook';
  let poll: string;

  it('takes 2 to 5 different choices with the usual text rules', async () => {
    env.clock.advance(DAY);
    const again = new Browser(env);
    await again.signIn('kavya@chaiwala.example');
    kavya = again;
    const question = 'What do you bill with at the counter?';
    for (const [choices, message] of [
      ['Only one', 'Write 2 to 5 choices, one on each line.'],
      ['1\n2\n3\n4\n5\n6', 'Write 2 to 5 choices, one on each line.'],
      ['Same\nsame', 'Make each choice different.'],
      ['Fine\nbuy at www.rival.com', 'Remove phone numbers, email addresses and links.'],
    ] as const) {
      const res = await kavya.post('/community/ask?category=accounting', { question, choices });
      expect(res.status).toBe(422);
      expect(await res.text()).toContain(message);
    }
    poll = (await kavya.post('/community/ask?category=accounting', { question, choices: CHOICES })).headers.get('location')!.split('/answer')[0]!;
    expect((await kavya.get(`${base}/vote`)).status).toBe(404);
  });

  it('counts one vote a person, not from new accounts or businesses there, and shows counts from 5', async () => {
    const fresh = await member('new@quiet.example', 'New Person');
    const early = await fresh.post(`${poll}/vote`, { choice: '0' });
    expect(early.status).toBe(403);
    expect(await early.text()).toContain('You can vote once your account is 7 days old.');
    const seller = await member('asha@saralbooks.example', 'Asha Verma');
    await settled('asha@saralbooks.example');
    expect((await seller.post(`${poll}/vote`, { choice: '0' })).status).toBe(403);
    const shown = async () => text(visitor, (await visitor.get(poll)).headers.get('location')!);
    for (let i = 0; i < 5; i++) {
      const email = `voter${i}@quiet.example`;
      const b = await member(email, 'Vote Person');
      await settled(email);
      if (i === 0) for (const choice of ['', '3', 'x']) expect((await b.post(`${poll}/vote`, { choice })).status).toBe(422);
      expect((await b.post(`${poll}/vote`, { choice: i < 3 ? '0' : '1' })).status).toBe(303);
      // A second try changes nothing.
      expect((await b.post(`${poll}/vote`, { choice: '2' })).status).toBe(303);
      expect(await text(b, `${poll}/vote`)).toContain(i < 3 ? 'You voted for “Saral Books”.' : 'You voted for “Hisaab Pro”.');
      if (i === 3) expect(await shown()).toContain('Counts show from 5 votes.');
    }
    const html = await shown();
    expect(html).toContain('5 votes in all');
    expect(html).toContain('60%');
    expect(html).toContain('40%');
  });

  it('puts votes in the download, and erases them with the account or the question', async () => {
    const id = await idOf('voter0@quiet.example');
    expect(await pollVotesExport(env.deps.db, id)).toEqual([expect.objectContaining({ votedFor: 'Saral Books' })]);
    await env.deps.db.transaction((tx) => eraseCommunityAuthor(tx, id, true, env.deps.now()));
    expect(await env.deps.db.select().from(pollVotes)).toHaveLength(4);
    await env.deps.db.update(questions).set({ status: 'removed' }).where(eq(questions.publicId, poll.split('/').pop()!));
    await runHousekeeping(env.deps);
    expect(await env.deps.db.select().from(pollVotes)).toEqual([]);
  });
});

describe('your data', () => {
  it('downloads and erases category posts', async () => {
    const id = await idOf('ira@quiet.example');
    expect((await postsExport(env.deps.db, id)).answers).toEqual([expect.objectContaining({ about: 'Accounting software', question: ASKED, withoutMyName: true, nameShown: 'A member' })]);
    env.edge.purged.length = 0;
    const kavyaId = await idOf('kavya@chaiwala.example');
    await env.deps.db.transaction((tx) => eraseCommunityAuthor(tx, kavyaId, false, env.deps.now()));
    await deliver();
    expect(purged()).toContain('community');
    await text(visitor, page, 404);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});
