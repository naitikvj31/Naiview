/** Questions and answers on product pages (C26 to C28): asking, answering, the answer that helped, reports and removals. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { eraseCommunityAuthor, postReportsExport, postsExport } from '../../src/modules/community';
import { answers, postReports, questions } from '../../src/modules/community/tables';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, failFirst, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const BASE = '/products/patang-crm/questions';
const ASKED = 'Can two people share one login on the Growth plan?';

let env: TestEnv;
let kavya: Browser;
let reviewer: Browser;
let reviewerEmail: string;
let riya: Browser;
let mira: Browser;
let patangId: string;
let questionPath: string;

const deliver = (deps = env.deps) => createEventBus().drainAll(deps);
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const html = async (b: Browser, path: string) => {
  const res = await b.get(path);
  return { status: res.status, text: await res.text(), res };
};
const sent = (to: string, kind: string) => env.mailer.sent.filter((m) => m.to === to && m.kind === kind);
const answerRow = async (authorEmail: string) => (await env.deps.db.select().from(answers).where(eq(answers.authorId, await idOf(authorEmail))))[0]!;
const qaLd = (page: string) => metaOf(page).ld.find((d) => d['@type'] === 'QAPage') as { mainEntity: Record<string, unknown> } | undefined;

beforeAll(async () => {
  env = await makeEnv();
  patangId = (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.id;
  // Someone with a live review of Patang CRM, for "Reviewed Patang CRM".
  const [r] = await env.deps.db.select({ authorId: reviews.authorId }).from(reviews).where(and(eq(reviews.listingId, patangId), eq(reviews.status, 'published'))).limit(1);
  for (const email of env.sample.reviewerEmails) if ((await idOf(email)) === r!.authorId) reviewerEmail = email;
  kavya = new Browser(env);
  await kavya.signIn('kavya@chaiwala.example', 'member', 'Kavya Iyer');
  reviewer = new Browser(env);
  await reviewer.signIn(reviewerEmail);
  riya = new Browser(env);
  await riya.signIn('riya@patangcrm.example', 'business');
});
afterAll(() => env.close());

describe('the questions page', () => {
  it('is linked from the product page and asks a visitor to sign in', async () => {
    expect((await html(new Browser(env), '/products/patang-crm/reviews')).text).toContain(`<a href="${BASE}">Questions (0)</a>`);
    const { status, text, res } = await html(new Browser(env), BASE);
    expect(status).toBe(200);
    expect(res.headers.get('cache-control')).not.toContain('public');
    const m = metaOf(text);
    expect(m.title).toBe('Patang CRM questions and answers | NaiView');
    expect(m.canonical).toBe(`${ORIGIN}${BASE}`);
    // Nothing to read yet.
    expect(m.robots).toBe('noindex, follow');
    expect(m.description!.length).toBeLessThanOrEqual(155);
    expect(text).toContain('Sign in to ask');
    expect(text).not.toContain('name="_csrf"');
    expect((await html(new Browser(env), '/sitemap.xml')).text).not.toContain('/sitemaps/questions.xml');
  });
});

describe('asking', () => {
  it('checks the question on the server, with the review form’s text rules', async () => {
    const cases: [Record<string, string>, string][] = [
      [{ question: 'Is it good?' }, 'Write your question in at least 15 characters.'],
      [{ question: 'Can I call your team on 98765 43210 about it?' }, 'Remove phone numbers, email addresses and links. Questions are public.'],
      [{ question: 'Is it better than www.rival.com for us?' }, 'Remove phone numbers, email addresses and links. Questions are public.'],
      [{ question: 'DOES IT WORK WITH OUR BILLING SOFTWARE?' }, 'Write in normal sentences, not mostly capital letters.'],
      [{ question: 'x'.repeat(201) }, 'Keep this under 200 characters. It has 201.'],
      [{ question: ASKED, details: 'y'.repeat(1001) }, 'Keep this under 1,000 characters. It has 1,001.'],
    ];
    for (const [form, message] of cases) {
      const res = await kavya.post(BASE, form);
      expect(res.status).toBe(422);
      expect(await res.text()).toContain(message);
    }
    expect(await env.deps.db.select().from(questions)).toHaveLength(0);
  });

  it('posts a question and says what happens next', async () => {
    const res = await kavya.post(BASE, { question: `  ${ASKED} `, details: 'We are a team of six.\nTwo of us share one laptop.' });
    expect(res.status).toBe(303);
    const to = res.headers.get('location')!;
    expect(to).toMatch(/^\/products\/patang-crm\/questions\/[0-9a-z]{8}\?done=asked$/);
    questionPath = to.split('?')[0]!;
    const { text } = await html(kavya, to);
    expect(text).toContain('Your question is up. We’ll email you when someone answers.');
    expect(text).toContain(`<h1 class="h1 scam-body">${ASKED}</h1>`);
    expect(text).toContain('Asked by Kavya I.');
    const m = metaOf(text);
    expect(m.title!.length).toBeGreaterThanOrEqual(30);
    expect(m.title!.length).toBeLessThanOrEqual(60);
    expect(m.title).toMatch(/^Patang CRM: Can two people share/);
    expect(m.canonical).toBe(`${ORIGIN}${questionPath}`);
    expect(m.robots).toBe('noindex, follow');
    expect(qaLd(text)).toBeUndefined();
    // The note is only for the asker.
    expect((await html(new Browser(env), to)).text).not.toContain('Your question is up');
    expect((await html(new Browser(env), BASE)).text).toContain('1 question about Patang CRM');
    expect((await html(new Browser(env), '/products/patang-crm/reviews')).text).toContain('Questions (1)');
    const [entry] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'community.asked'));
    expect(entry).toMatchObject({ actorKind: 'user', actorId: await idOf('kavya@chaiwala.example') });
  });

  it('is not for the business, its team or its company’s staff', async () => {
    expect((await html(riya, BASE)).text).toContain('You answer for Patang Labs');
    expect((await riya.post(BASE, { question: 'Do you like our own product a lot?' })).status).toBe(403);
    const dev = new Browser(env);
    await dev.signIn('dev@patangcrm.example', 'member', 'Dev Rao');
    expect((await html(dev, BASE)).text).toContain('which is Patang Labs’s own domain');
    expect((await dev.post(BASE, { question: 'Is this the best CRM in the country?' })).status).toBe(403);
    expect((await html(dev, questionPath)).text).not.toContain('Post answer');
    expect((await dev.post(`${questionPath}/answers`, { answer: 'Yes, every plan lets two people share it.' })).status).toBe(403);
    expect(await env.deps.db.select().from(questions)).toHaveLength(1);
  });

  it('needs a signed-in account to post', async () => {
    const res = await new Browser(env).post(BASE, { question: ASKED });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/signin\?as=member&next=/);
  });
});

describe('answering', () => {
  it('checks the answer, then emails the asker (C26) with the writer’s standing', async () => {
    for (const [answer, message] of [
      ['Yes it can.', 'Write your answer in at least 20 characters.'],
      ['Write to me at ravi@example.com and I will explain.', 'Remove phone numbers, email addresses and links. Answers are public.'],
    ]) {
      const res = await reviewer.post(`${questionPath}/answers`, { answer: answer! });
      expect(res.status).toBe(422);
      expect(await res.text()).toContain(message);
    }
    const res = await reviewer.post(`${questionPath}/answers`, { answer: 'We share one login between two people and it works, but you can’t see who changed a deal.' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(new RegExp(`^${questionPath}\\?done=answered#a-[0-9a-z]{8}$`));
    await deliver();
    const mail = env.mailer.lastTo('kavya@chaiwala.example', 'C26')!;
    expect(mail.subject).toBe('Your question about Patang CRM has an answer');
    expect(mail.text).toContain(`you asked about Patang CRM: “${ASKED}”`);
    expect(mail.text).toContain('Reviewed Patang CRM');
    expect(mail.text).toContain(`${ORIGIN}${questionPath}`);
    expect(mail.unsubscribeUrl).toMatch(new RegExp(`^${ORIGIN}/emails/stop/[0-9a-f-]{36}\\.answers\\.[0-9a-f]{32}$`));
  });

  it('labels the business’s answer, and sends the asker at most one C26 a day for a question', async () => {
    expect((await html(riya, questionPath)).text).toContain('marked “Answer from Patang Labs”');
    env.clock.advance(60_000);
    expect((await riya.post(`${questionPath}/answers`, { answer: 'Each Growth seat is for one person. Add a second seat for $12 a month.' })).status).toBe(303);
    await deliver();
    expect(sent('kavya@chaiwala.example', 'C26')).toHaveLength(1);
    expect((await answerRow('riya@patangcrm.example')).vendorId).not.toBeNull();
    const { text } = await html(new Browser(env), questionPath);
    expect(text).toContain('Answer from Patang Labs');
    expect(text).toContain('Reviewed Patang CRM');
    expect(text).toContain('2 answers');
    const m = metaOf(text);
    expect(m.robots).toBe('index, follow');
    expect(m.description).toMatch(/^2 answers to this question about Patang CRM by Patang Labs\. “We share one login/);
    const ld = qaLd(text)!;
    expect(ld.mainEntity).toMatchObject({ '@type': 'Question', name: ASKED, answerCount: 2 });
    expect(ld.mainEntity.suggestedAnswer).toHaveLength(2);
    expect(ld.mainEntity.acceptedAnswer).toBeUndefined();
    // A day later, a new answer emails the asker again.
    env.clock.advance(DAY);
    const zoya = new Browser(env);
    await zoya.signIn('zoya@chaiwala.example', 'member', 'Zoya Khan');
    expect((await zoya.post(`${questionPath}/answers`, { answer: 'Our shop of five shares two logins and it has been fine for a year.' })).status).toBe(303);
    // The send fails once: the day's one email is still owed, so it is tried again.
    await deliver(failFirst(env.deps, 'C26'));
    await deliver();
    expect(sent('kavya@chaiwala.example', 'C26')).toHaveLength(2);
    expect(env.mailer.lastTo('kavya@chaiwala.example', 'C26')!.text).toContain('Zoya K.');
  });

  it('takes one answer per person, and none from the asker', async () => {
    expect((await html(reviewer, questionPath)).text).toMatch(/You answered this on \d+ \w+ 2026\./);
    expect((await reviewer.post(`${questionPath}/answers`, { answer: 'A second answer from the same person.' })).status).toBe(303);
    expect((await html(kavya, questionPath)).text).toContain('You asked this.');
    expect((await kavya.post(`${questionPath}/answers`, { answer: 'Answering my own question here.' })).status).toBe(303);
    expect(await env.deps.db.select().from(answers)).toHaveLength(3);
  });

  it('puts an answered question and its product’s list in the sitemap', async () => {
    expect((await html(new Browser(env), '/sitemap.xml')).text).toContain(`${ORIGIN}/sitemaps/questions.xml`);
    const file = (await html(new Browser(env), '/sitemaps/questions.xml')).text;
    expect([...file.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual([`${ORIGIN}${BASE}`, `${ORIGIN}${questionPath}`]);
  });
});

describe('the answer that helped', () => {
  it('is only the asker’s to mark', async () => {
    const a = await answerRow(reviewerEmail);
    const res = await riya.post(`${questionPath}/accept`, { answer: a.publicId });
    expect(res.status).toBe(403);
  });

  it('shows first, and emails its writer once (C27)', async () => {
    const mine = await answerRow(reviewerEmail);
    const res = await kavya.post(`${questionPath}/accept`, { answer: mine.publicId });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${questionPath}?done=accepted#a-${mine.publicId}`);
    await deliver();
    const mail = env.mailer.lastTo(reviewerEmail, 'C27')!;
    expect(mail.subject).toBe('Your answer helped someone');
    expect(mail.text).toContain(`${ORIGIN}${questionPath}#a-${mine.publicId}`);
    expect(mail.unsubscribeUrl).toContain('.answers.');
    const { text } = await html(kavya, `${questionPath}?done=accepted`);
    expect(text).toContain('Thanks. That answer now shows first.');
    expect(text.indexOf('Accepted answer')).toBeLessThan(text.indexOf('Answer from Patang Labs'));
    expect(qaLd(text)!.mainEntity.acceptedAnswer).toMatchObject({ '@type': 'Answer', text: mine.body });
    // Moving the mark tells the new writer; moving it back doesn't tell the first one twice.
    const theirs = await answerRow('riya@patangcrm.example');
    expect((await kavya.post(`${questionPath}/accept`, { answer: theirs.publicId })).status).toBe(303);
    expect((await kavya.post(`${questionPath}/accept`, { answer: mine.publicId })).status).toBe(303);
    await deliver();
    expect(sent('riya@patangcrm.example', 'C27')).toHaveLength(1);
    expect(sent(reviewerEmail, 'C27')).toHaveLength(1);
  });
});

describe('stopping answer emails', () => {
  it('works from the link in C26, and from the account page', async () => {
    const stop = new URL(env.mailer.lastTo('kavya@chaiwala.example', 'C26')!.unsubscribeUrl!).pathname;
    expect((await html(new Browser(env), stop)).text).toContain('Stop answer emails');
    const res = await new Browser(env).post(stop, {}, { csrf: null });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Answer emails stopped');
    const account = (await html(kavya, '/account')).text;
    expect(account).toContain('Email me when my question gets an answer, or my answer helps someone');
    expect(account).not.toMatch(/id="f-answers"[^>]*checked/);
    env.clock.advance(DAY);
    const ira = new Browser(env);
    await ira.signIn('ira@chaiwala.example', 'member', 'Ira Sen');
    expect((await ira.post(`${questionPath}/answers`, { answer: 'We pay for a seat each and it is worth it for the history.' })).status).toBe(303);
    await deliver();
    expect(sent('kavya@chaiwala.example', 'C26')).toHaveLength(2);
    // Turning it back on in the account.
    expect((await kavya.post('/account/emails', { replies: 'yes', drafts: 'yes', answers: 'yes' })).status).toBe(303);
    expect((await env.deps.db.select({ on: users.answerEmails }).from(users).where(eq(users.id, await idOf('kavya@chaiwala.example'))))[0]!.on).toBe(true);
  });
});

describe('daily limits', () => {
  /** An account made long enough ago for the full limits. */
  const settled = async (email: string) => {
    await env.deps.db.update(users).set({ createdAt: new Date(env.clock.now.getTime() - 8 * DAY) }).where(eq(users.id, await idOf(email)));
  };

  it('allows 5 questions a day, and 2 in an account’s first week', async () => {
    const tara = new Browser(env);
    await tara.signIn('tara@chaiwala.example', 'member', 'Tara Das');
    for (const n of ['one', 'two']) expect((await tara.post(BASE, { question: `First week question ${n} about exports?` })).status).toBe(303);
    const early = await tara.post(BASE, { question: 'First week question three about exports?' });
    expect(early.status).toBe(429);
    expect(await early.text()).toContain('In its first 7 days an account can ask 2 questions in 24 hours. Try again later.');
    env.clock.advance(DAY + 60_000);
    await settled('tara@chaiwala.example');
    for (let i = 1; i <= 5; i++) expect((await tara.post(BASE, { question: `Question number ${i} about the mobile app?` })).status).toBe(303);
    const res = await tara.post(BASE, { question: 'Question number 6 about the mobile app?' });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('You can ask 5 questions in 24 hours. Try again later.');
    env.clock.advance(DAY + 60_000);
    expect((await tara.post(BASE, { question: 'Question number 6 about the mobile app?' })).status).toBe(303);
  });

  it('allows 20 answers a day', async () => {
    const asker = await idOf('kavya@chaiwala.example');
    const now = env.deps.now();
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const publicId = `qa${String(i).padStart(2, '0')}xyzw`;
      ids.push(publicId);
      await env.deps.db.insert(questions).values({ id: uuidv7(now.getTime()), publicId, listingId: patangId, authorId: asker, authorName: 'Kavya I.', body: `Limit question ${i} about reports?`, createdAt: now });
    }
    const omar = new Browser(env);
    await omar.signIn('omar@chaiwala.example', 'member', 'Omar Ali');
    const words = (i: number) => `Report${i} page${i} shows${i} this${i} on${i} our${i} plan${i}.`;
    for (const id of ids.slice(0, 5)) expect((await omar.post(`${BASE}/${id}/answers`, { answer: words(ids.indexOf(id)) })).status).toBe(303);
    const early = await omar.post(`${BASE}/${ids[5]}/answers`, { answer: words(5) });
    expect(early.status).toBe(429);
    expect(await early.text()).toContain('In its first 7 days an account can post 5 answers in 24 hours. Try again later.');
    await settled('omar@chaiwala.example');
    // The same words on another question are advertising more often than an answer.
    const copy = await omar.post(`${BASE}/${ids[5]}/answers`, { answer: words(0).toUpperCase().toLowerCase() });
    expect(copy.status).toBe(422);
    expect(await copy.text()).toContain('You posted this answer already. Write one for this question.');
    for (const id of ids.slice(5, 20)) expect((await omar.post(`${BASE}/${id}/answers`, { answer: words(ids.indexOf(id)) })).status).toBe(303);
    const res = await omar.post(`${BASE}/${ids[20]}/answers`, { answer: words(20) });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('You can post 20 answers in 24 hours. Try again later.');
  });
});

describe('reports and removals', () => {
  // Desk sessions are short, and the clock has moved on: sign in now.
  beforeAll(async () => {
    mira = await deskBrowser(env, 'mira', 'Mira Rao', 'moderator');
  });

  it('takes a report once, never from the writer', async () => {
    const theirs = await answerRow('riya@patangcrm.example');
    const at = `${questionPath}/answers/${theirs.publicId}/report`;
    expect((await html(kavya, at)).text).toContain('Report this answer');
    const bad = await kavya.post(at, {});
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Choose what’s wrong with it.');
    const res = await kavya.post(at, { reason: 'spam' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${questionPath}?done=reported#a-${theirs.publicId}`);
    const page = (await html(kavya, `${questionPath}?done=reported`)).text;
    expect(page).toContain('Thanks for the report. A moderator will look at it.');
    expect(page).toContain('You reported this answer.');
    expect((await html(kavya, at)).text).toContain('You reported this answer');
    expect((await kavya.post(at, { reason: 'abuse' })).status).toBe(200);
    expect(await env.deps.db.select().from(postReports)).toHaveLength(1);
    const own = await riya.get(at);
    expect(own.status).toBe(403);
    expect(await own.text()).toContain('This is your answer');
    expect((await new Browser(env).get(at)).status).toBe(303);
  });

  it('lists reported posts on the desk, for moderators only', async () => {
    const theirs = await answerRow('riya@patangcrm.example');
    const ref = `A-${theirs.publicId.toUpperCase()}`;
    const list = (await html(mira, '/questions')).text;
    expect(list).toContain('Questions and answers');
    expect(list).toContain(ref);
    expect(list).toContain('Advertising or spam');
    const support = await deskBrowser(env, 'sunil', 'Sunil Bose', 'support');
    expect((await support.get('/questions')).status).toBe(403);
    expect((await html(mira, `/questions/answer/${theirs.publicId}`)).text).toContain('Remove and email the writer');
  });

  it('removes a post with a reason, and tells its writer why (C28)', async () => {
    const theirs = await answerRow('riya@patangcrm.example');
    const at = `/questions/answer/${theirs.publicId}`;
    const bad = await mira.post(`${at}/remove`, { note: 'No reason picked.' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Choose why it’s coming down. The writer reads it.');
    const res = await mira.post(`${at}/remove`, { reason: 'spam', note: 'It quotes a price to sell a seat.' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/questions?done=removed&k=answer&r=${theirs.publicId}`);
    expect((await html(mira, res.headers.get('location')!)).text).toContain(`A-${theirs.publicId.toUpperCase()} is down. Its writer has an email with the reason.`);
    await deliver();
    const mail = env.mailer.lastTo('riya@patangcrm.example', 'C28')!;
    expect(mail.subject).toBe('We removed your answer on NaiView');
    expect(mail.text).toContain('We removed your answer about Patang CRM because it advertised something');
    expect(mail.text).toContain('It quotes a price to sell a seat.');
    expect(mail.text).toContain(`${ORIGIN}/trust/guidelines#questions`);
    expect(mail.text).toContain('Grievance Officer');
    expect(mail.text).toContain('A moderator');
    expect(mail.text).toContain('Advertising or spam');
    expect(mail.text).toContain(`quote A-${theirs.publicId.toUpperCase()}`);
    expect(mail.unsubscribeUrl).toBeUndefined();
    expect(env.edge.purged.flat()).toContain(`l-${patangId}`);
    const page = (await html(new Browser(env), questionPath)).text;
    expect(page).not.toContain('Answer from Patang Labs');
    expect(page).toContain('3 answers');
    const [report] = await env.deps.db.select().from(postReports);
    expect(report!.status).toBe('upheld');
    const [entry] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'community.removed'));
    expect(entry).toMatchObject({ actorKind: 'staff', target: `answer:${theirs.id}` });
    expect((await html(mira, at)).text).toContain('This post is already down');
  });

  it('keeps a post up, closing its reports without an email', async () => {
    const before = env.mailer.sent.length;
    expect((await riya.post(`${questionPath}/report`, { reason: 'off_topic' })).status).toBe(303);
    const id = questionPath.split('/').pop()!;
    const res = await mira.post(`/questions/question/${id}/keep`, {});
    expect(res.headers.get('location')).toBe(`/questions?done=kept&k=question&r=${id}`);
    const [report] = await env.deps.db.select().from(postReports).where(eq(postReports.kind, 'question'));
    expect(report!.status).toBe('dismissed');
    expect(env.mailer.sent.length).toBe(before);
    expect((await mira.post(`/questions/question/${id}/keep`, {})).headers.get('location')).toBe(`/questions?done=gone&k=question&r=${id}`);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});

describe('your data', () => {
  it('puts questions, answers and reports in the download', async () => {
    const kavyaId = await idOf('kavya@chaiwala.example');
    const mine = await postsExport(env.deps.db, kavyaId);
    expect(mine.questions.find((q) => q.question === ASKED)).toMatchObject({ about: 'Patang CRM', nameShown: 'Kavya I.', details: 'We are a team of six.\nTwo of us share one laptop.', removed: null });
    expect(mine.answers).toEqual([]);
    const theirs = await postsExport(env.deps.db, await idOf('riya@patangcrm.example'));
    expect(theirs.answers[0]).toMatchObject({ about: 'Patang CRM', question: ASKED, forTheBusiness: true, removed: { why: 'Advertising or spam', ourNote: 'It quotes a price to sell a seat.' } });
    expect(await postReportsExport(env.deps.db, kavyaId)).toEqual([expect.objectContaining({ why: 'Advertising or spam', outcome: 'We took it down' })]);
  });

  it('keeps live posts under “Former member”, or deletes them, when the account goes', async () => {
    const id = await idOf(reviewerEmail);
    expect(await env.deps.db.transaction((tx) => eraseCommunityAuthor(tx, id, true, env.deps.now()))).toEqual({ kept: 1, deleted: 0 });
    expect((await html(new Browser(env), questionPath)).text).toContain('Former member');
    // A removed post goes even when the rest is kept. Reports the person sent stay: they are the record of our decisions.
    const riyaId = await idOf('riya@patangcrm.example');
    expect(await env.deps.db.transaction((tx) => eraseCommunityAuthor(tx, riyaId, true, env.deps.now()))).toEqual({ kept: 0, deleted: 1 });
    expect(await env.deps.db.select().from(postReports).where(eq(postReports.reporterId, riyaId))).toHaveLength(1);
    // Deleting a question takes its answers and their reports with it.
    const kavyaId = await idOf('kavya@chaiwala.example');
    expect(await env.deps.db.transaction((tx) => eraseCommunityAuthor(tx, kavyaId, false, env.deps.now()))).toEqual({ kept: 0, deleted: 22 });
    expect((await new Browser(env).get(questionPath)).status).toBe(404);
    expect(await env.deps.db.select().from(questions).where(eq(questions.authorId, kavyaId))).toEqual([]);
    expect(await env.deps.db.select().from(answers).where(eq(answers.authorId, id))).toEqual([]);
    expect(await env.deps.db.select().from(postReports)).toEqual([]);
  });
});
