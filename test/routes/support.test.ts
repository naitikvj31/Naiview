/** Support cases (H02 to H04): open one, talk both ways, the desk's reply, contact, teams, reply times and housekeeping. */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { users } from '../../src/modules/identity/tables';
import { casesForExport, deskList, forgetRequester } from '../../src/modules/support';
import { cases, messages } from '../../src/modules/support/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, DESK, makeEnv, type TestEnv } from '../helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KAVYA = 'kavya@ankurtextiles.example';
let env: TestEnv;
let kavya: Browser;
let riya: Browser;
let sana: Browser;
let mod: Browser;

const ask = {
  topic: 'my_review',
  subject: 'My review is still waiting',
  body: 'I wrote a review of Patang CRM two days ago and it still says it is being checked. Is something missing?',
  urgent: '',
};

beforeAll(async () => {
  env = await makeEnv();
  kavya = new Browser(env);
  await kavya.signIn(KAVYA, 'member', 'Kavya Nair');
  riya = new Browser(env);
  await riya.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  sana = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
  mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const caseOf = async (ref: string) => (await env.deps.db.select().from(cases).where(eq(cases.ref, ref)))[0]!;
const refFrom = (res: Response) => /\/support\/cases\/(C-\d{6})\?sent=1$/.exec(res.headers.get('location') ?? '')?.[1] ?? '';

async function open(b: Browser, form: Record<string, string> = {}) {
  const res = await b.post('/support/new', { as: 'reviewer', ...ask, ...form });
  expect(res.status, await res.clone().text()).toBe(303);
  return refFrom(res);
}

describe('contact support (H02)', () => {
  it('needs a signed-in person and is never cached', async () => {
    const out = await new Browser(env).get('/support/new');
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toBe('/signin?as=member&next=%2Fsupport%2Fnew');
    const page = await kavya.get('/support/new');
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    const html = await page.text();
    expect(html).toContain('Contact support');
    expect(html).toContain('value="my_review"');
    expect(html).not.toContain('value="widgets"');
    expect(html).not.toContain('aria-label="You are"');
    expect(html).toContain('Why is my review still being checked?');
    expect(html).toContain('href="/trust/is-this-naiview"');
    expect(html).toContain('We reply by email to');
  });

  it('lets someone on a business team write for it, with its products', async () => {
    const html = await (await riya.get('/support/new')).text();
    expect(html).toContain('aria-label="You are"');
    expect(html).toContain('Business: Patang Labs');
    expect(html).toContain('value="widgets"');
    expect(html).toContain('>Patang CRM</option>');
    expect(await (await riya.get('/support/new?as=reviewer')).text()).toContain('value="my_review"');
  });

  it('refuses short text, card numbers, codes, a missing product and a business-only urgent reason', async () => {
    for (const [form, message] of [
      [{ subject: 'Help' }, 'Write a subject in 10 to 120 characters. You have 4.'],
      [{ body: 'Too short.' }, 'Describe it in 30 to 2,000 characters.'],
      [{ body: `${ask.body} My card is 4111 1111 1111 1111 if you need it.` }, 'Remove the card number. Support never needs it.'],
      [{ body: `${ask.body} The OTP is 482913, it came just now.` }, 'Remove the password or code.'],
      [{ topic: '' }, 'Choose what it’s about.'],
      [{ urgent: 'widget' }, 'That reason is for businesses.'],
    ] as const) {
      const res = await kavya.post('/support/new', { as: 'reviewer', ...ask, ...form });
      expect(res.status, message).toBe(422);
      expect(await res.text(), message).toContain(message);
    }
    const noProduct = await riya.post('/support/new', { as: 'business', b: (await riya.get('/support/new')).url, ...ask, topic: 'widgets' });
    expect(noProduct.status).toBe(422);
    expect(await env.deps.db.select().from(cases)).toEqual([]);
  });

  it('opens a case, emails J01 with the reply time, and lists it', async () => {
    const ref = await open(kavya);
    expect(ref).toMatch(/^C-\d{6}$/);
    const page = await (await kavya.get(`/support/cases/${ref}?sent=1`)).text();
    expect(page).toContain(`Sent. Your case is ${ref}.`);
    expect(page).toContain('My review is still waiting');
    const row = await caseOf(ref);
    expect(row.status).toBe('open');
    expect(row.dueAt).toEqual(new Date('2026-12-23T06:00:00.000Z'));
    await deliver();
    const mail = env.mailer.lastTo(KAVYA, 'J01')!;
    expect(mail.subject).toBe(`[${ref}] My review is still waiting`);
    expect(mail.text).toContain('someone from our Support team will reply by');
    const list = await (await kavya.get('/support/cases')).text();
    expect(list).toContain(ref);
    expect(list).toContain('Open');
    expect((await riya.get(`/support/cases/${ref}`)).status).toBe(404);
  });

  it('writes for a business, with the product and an urgent reason', async () => {
    const form = await (await riya.get('/support/new')).text();
    const vendorId = /name="b" value="([0-9a-f-]{36})"/.exec(form)![1]!;
    const productId = /<option value="([0-9a-f-]{36})"[^>]*>Patang CRM<\/option>/.exec(form)![1]!;
    const res = await riya.post('/support/new', { as: 'business', b: vendorId, topic: 'widgets', product: productId, subject: 'Widget shows old reviews', body: 'Our website widget still shows reviews from last month, not the new ones from this week.', urgent: 'widget' });
    expect(res.status).toBe(303);
    const row = await caseOf(refFrom(res));
    expect(row).toMatchObject({ business: 'Patang Labs', product: 'Patang CRM', urgent: 'widget' });
    expect(row.dueAt).toEqual(new Date(env.clock.now.getTime() + 2 * HOUR));
  });
});

describe('the support desk (H04) and the case both ways (H03)', () => {
  let ref = '';
  beforeAll(async () => {
    ref = (await env.deps.db.select().from(cases).where(eq(cases.topic, 'my_review')))[0]!.ref;
  });

  it('is only for support and trust leads', async () => {
    expect((await mod.get('/support')).status).toBe(403);
    const queue = await (await sana.get('/support')).text();
    expect(queue).toContain(ref);
    expect(queue).toContain('Widget shows old reviews');
    expect(queue).toContain('Support desk');
  });

  it('masks the contact until a logged reason is given', async () => {
    const page = await (await sana.get(`/support/cases/${ref}`)).text();
    expect(page).toContain('Kavya Nair');
    expect(page).not.toContain(KAVYA);
    expect(page).toContain('k****@ankurtextiles.example');
    const short = await sana.post(`/support/cases/${ref}/contact`, { reason: 'need it' });
    expect(short.status).toBe(422);
    const shown = await sana.post(`/support/cases/${ref}/contact`, { reason: 'Checking the account they wrote from' });
    expect(await shown.text()).toContain(KAVYA);
    const logged = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'support.contact_shown'));
    expect(logged).toHaveLength(1);
    expect(logged[0]!.detail).toMatchObject({ why: 'Checking the account they wrote from' });
  });

  it('fills a saved reply, then asks something and waits (J03)', async () => {
    const filled = await (await sana.get(`/support/cases/${ref}?saved=details`)).text();
    expect(filled).toContain('Could you tell us the address of the page');
    expect((await sana.post(`/support/cases/${ref}/reply`, { body: 'x', after: 'waiting' })).status).toBe(422);
    const res = await sana.post(`/support/cases/${ref}/reply`, { body: 'Which product did you review, and what does My reviews say about it?', after: 'waiting' });
    expect(res.headers.get('location')).toBe(`/support/cases/${ref}?done=sent`);
    const row = await caseOf(ref);
    expect(row).toMatchObject({ status: 'waiting', dueAt: null });
    expect(row.firstReplyAt).not.toBeNull();
    await deliver();
    const mail = env.mailer.lastTo(KAVYA, 'J03')!;
    expect(mail.subject).toBe(`[${ref}] We need one thing from you`);
    expect(mail.text).toContain('Which product did you review');
    const page = await (await kavya.get(`/support/cases/${ref}`)).text();
    expect(page).toContain('Waiting on you');
    expect(page).toContain('Sana, NaiView Support');
  });

  it('opens again when the person answers, and tells the agent (J12)', async () => {
    const res = await kavya.post(`/support/cases/${ref}/reply`, { reply: 'It was Patang CRM, and it says “Being checked” since Saturday.' });
    expect(res.headers.get('location')).toBe(`/support/cases/${ref}?done=replied`);
    const row = await caseOf(ref);
    expect(row.status).toBe('open');
    expect(row.dueAt).toEqual(new Date('2026-12-23T06:00:00.000Z'));
    await deliver();
    const told = env.mailer.lastTo('sana@naiview.com', 'J12')!;
    expect(told.subject).toBe(`[${ref}] Kavya Nair replied`);
    expect(told.text).toContain(`${DESK}/support/cases/${ref}`);
  });

  it('solves it (J05); the person reopens it (J06), then rates it', async () => {
    await sana.post(`/support/cases/${ref}/reply`, { body: 'It’s live now. A moderator decided it this morning.', after: 'solved' });
    await deliver();
    const solved = env.mailer.lastTo(KAVYA, 'J05')!;
    expect(solved.text).toContain('It’s live now.');
    expect(solved.text).toContain('reopen it from the case page by');
    expect(await (await kavya.get(`/support/cases/${ref}`)).text()).toContain('Did this solve it?');

    expect((await kavya.post(`/support/cases/${ref}/reopen`, { still: 'short' })).status).toBe(422);
    const back = await kavya.post(`/support/cases/${ref}/reopen`, { still: 'I still don’t see it on the product page.' });
    expect(back.headers.get('location')).toBe(`/support/cases/${ref}?done=reopened`);
    await deliver();
    expect(env.mailer.lastTo(KAVYA, 'J06')!.subject).toBe(`[${ref}] Open again: My review is still waiting`);
    expect((await kavya.post(`/support/cases/${ref}/rate`, { rating: '5' })).status).toBe(409);

    await sana.post(`/support/cases/${ref}/reply`, { body: 'Pages refresh within a few minutes. It shows now.', after: 'solved' });
    expect((await kavya.post(`/support/cases/${ref}/rate`, { rating: '9' })).status).toBe(422);
    const rated = await kavya.post(`/support/cases/${ref}/rate`, { rating: '4', said: 'Quick and clear.' });
    expect(rated.headers.get('location')).toBe(`/support/cases/${ref}?done=rated`);
    expect(await caseOf(ref)).toMatchObject({ rating: 4, ratingText: 'Quick and clear.' });
    expect((await kavya.post(`/support/cases/${ref}/rate`, { rating: '5' })).status).toBe(409);
    expect(await (await sana.get('/support')).text()).toContain('4.0 of 5');
  });

  it('passes a case to a team (J08)', async () => {
    const widget = (await env.deps.db.select().from(cases).where(eq(cases.topic, 'widgets')))[0]!;
    expect((await sana.post(`/support/cases/${widget.ref}/escalate`, { team: 'engineering', why: 'too short' })).status).toBe(422);
    const res = await sana.post(`/support/cases/${widget.ref}/escalate`, { team: 'engineering', why: 'The widget cache looks stale for this listing.' });
    expect(res.headers.get('location')).toBe(`/support/cases/${widget.ref}?done=passed`);
    await deliver();
    const mail = env.mailer.lastTo('riya@patangcrm.example', 'J08')!;
    expect(mail.subject).toBe(`[${widget.ref}] Our Engineering team has your case`);
    expect(await (await riya.get(`/support/cases/${widget.ref}`)).text()).toContain('Our Engineering team');
  });

  it('keeps internal notes from the customer and refuses a reply that asks for a code', async () => {
    const widget = (await env.deps.db.select().from(cases).where(eq(cases.topic, 'widgets')))[0]!;
    const asks = await sana.post(`/support/cases/${widget.ref}/reply`, { body: 'To check it is you, please send us your OTP from the email.', after: 'waiting' });
    expect(asks.status).toBe(422);
    expect(await asks.text()).toContain('Never ask for passwords or codes.');
    expect((await sana.post(`/support/cases/${widget.ref}/note`, { note: '' })).status).toBe(422);
    const mails = env.mailer.sent.length;
    const noted = await sana.post(`/support/cases/${widget.ref}/note`, { note: 'Engineering says the widget cache is 15 minutes; checking again at 3 pm.' });
    expect(noted.headers.get('location')).toBe(`/support/cases/${widget.ref}?done=noted`);
    await deliver();
    expect(env.mailer.sent.length).toBe(mails);
    const desk = await (await sana.get(`/support/cases/${widget.ref}?done=noted`)).text();
    expect(desk).toContain('Note added. Only staff see it.');
    expect(desk).toContain('Sana, internal note');
    expect(desk).toContain('Only staff see this');
    expect(await (await riya.get(`/support/cases/${widget.ref}`)).text()).not.toContain('widget cache is 15 minutes');
    expect(await caseOf(widget.ref)).toMatchObject({ status: 'open', agentId: null });

    expect(await (await sana.get('/support?show=mine')).text()).toContain('Nothing here.');
    await sana.post(`/support/cases/${widget.ref}/reply`, { body: 'We’re checking the widget with Engineering now.', after: 'open' });
    expect(await (await sana.get('/support?show=mine')).text()).toContain(widget.ref);
    expect(await (await sana.get('/support?show=urgent')).text()).toContain(widget.ref);
  });

  it('keeps an account takeover for Security', async () => {
    const ref = await open(kavya, { topic: 'account', subject: 'Someone changed my name', body: 'Someone signed in to my account last night and changed the name on my reviews.', urgent: 'takeover' });
    expect(await (await sana.get('/support?show=urgent')).text()).toContain(ref);
    const solve = await sana.post(`/support/cases/${ref}/reply`, { body: 'Thanks, your account is safe again now.', after: 'solved' });
    expect(solve.status).toBe(409);
    expect(await solve.text()).toContain('Security decides an account takeover.');
    const wrongTeam = await sana.post(`/support/cases/${ref}/escalate`, { team: 'engineering', why: 'Looks like a bug with name changes.' });
    expect(wrongTeam.status).toBe(409);
    expect(await wrongTeam.text()).toContain('An account takeover goes to Security.');
    expect((await sana.post(`/support/cases/${ref}/escalate`, { team: 'security', why: 'Someone else signed in and changed the name.' })).status).toBe(303);
    const solved = await sana.post(`/support/cases/${ref}/reply`, { body: 'Security signed out every device and the name is back.', after: 'solved' });
    expect(solved.headers.get('location')).toBe(`/support/cases/${ref}?done=sent`);
  });

  it('shows on the desk home, My work and Go to anything', async () => {
    const widget = (await env.deps.db.select().from(cases).where(eq(cases.topic, 'widgets')))[0]!;
    expect(await (await sana.get('/')).text()).toContain('Support cases open');
    expect(await (await sana.get('/my-work')).text()).toContain(`Support case ${widget.ref}`);
    const go = await sana.post('/go', { q: widget.ref.toLowerCase() });
    expect(go.headers.get('location')).toBe(`/support/cases/${widget.ref}`);
    expect((await sana.post('/go', { q: 'C-000000' })).status).toBe(422);
  });
});

describe('reply times and housekeeping', () => {
  it('lets the person ask a manager once the reply time has passed', async () => {
    const ref = await open(kavya, { subject: 'Cannot change my display name', topic: 'account', body: 'The account page has no place to change the name shown on my reviews.' });
    expect((await kavya.post(`/support/cases/${ref}/manager`, { why: 'No answer yet at all.' })).status).toBe(409);
    env.clock.advance(3 * DAY);
    sana = await deskBrowser(env, 'sana2', 'Sana Two', 'support');
    const page = await (await kavya.get(`/support/cases/${ref}`)).text();
    expect(page).toContain('We missed our reply time');
    expect(page).toContain('Ask a manager');
    const res = await kavya.post(`/support/cases/${ref}/manager`, { why: 'No answer yet at all.' });
    expect(res.headers.get('location')).toBe(`/support/cases/${ref}?done=manager`);
    expect((await kavya.post(`/support/cases/${ref}/manager`, { why: 'Asking again now.' })).status).toBe(409);
    expect(await (await sana.get('/support?show=manager')).text()).toContain(ref);
    expect(await (await kavya.get('/support/cases')).text()).toContain('With a manager');
    expect(await (await sana.get(`/support/cases/${ref}`)).text()).toContain('The customer asked for a manager');
  });

  it('warns the agent an hour before, reminds a quiet person, then closes', async () => {
    const ref = await open(kavya, { subject: 'Invite link from a shop failed', topic: 'broken', body: 'The invite link a shop sent me opens a page that says the link has ended.' });
    await sana.post(`/support/cases/${ref}/reply`, { body: 'Looking into it now; we’ll write again soon.', after: 'open' });
    env.clock.advance((await caseOf(ref)).dueAt!.getTime() - env.clock.now.getTime() - 30 * 60_000);
    await runHousekeeping(env.deps);
    expect(env.mailer.lastTo('sana2@naiview.com', 'J13')?.subject).toBe(`[${ref}] Reply due in 1 hour`);

    sana = await deskBrowser(env, 'sana3', 'Sana Three', 'support');
    await sana.post(`/support/cases/${ref}/reply`, { body: 'Which shop sent it, and on what date?', after: 'waiting' });
    env.clock.advance(3 * DAY + HOUR);
    await runHousekeeping(env.deps);
    expect(env.mailer.lastTo(KAVYA, 'J04')?.subject).toBe(`[${ref}] Still waiting for your reply`);
    env.clock.advance(7 * DAY);
    await runHousekeeping(env.deps);
    expect((await caseOf(ref)).status).toBe('closed');
    const late = await kavya.post(`/support/cases/${ref}/reply`, { reply: 'Sorry, it was Saral Books.' });
    expect(late.status).toBe(409);
    expect(await late.text()).toContain('This case is closed.');
  });

  it('asks how we did a day after solving (J07), and closes a solved case after 7 days', async () => {
    const solvedRef = (await env.deps.db.select().from(cases).where(eq(cases.status, 'solved')))[0]?.ref;
    const ref = await open(kavya, { subject: 'Where do I see my badges?', topic: 'my_review', body: 'I got an email about a reviewer badge but can’t find where it shows.' });
    sana = await deskBrowser(env, 'sana4', 'Sana Four', 'support');
    await sana.post(`/support/cases/${ref}/reply`, { body: 'Badges show on your public profile, under your name.', after: 'solved' });
    env.clock.advance(DAY + HOUR);
    await runHousekeeping(env.deps);
    const mail = env.mailer.lastTo(KAVYA, 'J07')!;
    expect(mail.subject).toBe(`[${ref}] How did we do?`);
    const link = /\/support\/cases\/C-\d{6}\/rate\?r=good/.exec(mail.text)![0];
    expect((await kavya.get(link)).headers.get('location')).toBe(`/support/cases/${ref}#rate`);
    env.clock.advance(7 * DAY);
    await runHousekeeping(env.deps);
    expect((await caseOf(ref)).status).toBe('closed');
    if (solvedRef) expect((await caseOf(solvedRef)).status).toBe('closed');
  });

  it('lists urgent cases first, then by reply time', async () => {
    const e = await makeEnv();
    try {
      const b = new Browser(e);
      await b.signIn('order@kirantraders.example', 'member', 'Om Rao');
      const normal = refFrom(await b.post('/support/new', { as: 'reviewer', ...ask }));
      e.clock.advance(2 * DAY + HOUR);
      const urgent = refFrom(await b.post('/support/new', { as: 'reviewer', ...ask, topic: 'account', subject: 'Someone is in my account', urgent: 'takeover' }));
      expect((await deskList(e.deps, 'open')).map((c) => c.ref)).toEqual([urgent, normal]);
    } finally {
      await e.close();
    }
  });

  it('limits new cases to 5 a day per account', async () => {
    const b = new Browser(env);
    await b.signIn('limit@kirantraders.example', 'member', 'Lata Rao');
    for (let i = 0; i < 5; i++) await open(b, { subject: `Question number ${i + 1} here` });
    const res = await b.post('/support/new', { as: 'reviewer', ...ask });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('You’ve opened 5 cases today.');
  });
});

describe('privacy', () => {
  it('puts cases in the data download and deletes them with the account', async () => {
    const [me] = await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', KAVYA)));
    const data = await casesForExport(env.deps, me!.id);
    expect(data.length).toBeGreaterThanOrEqual(3);
    const first = data.find((d) => d.about === ask.subject)!;
    expect(first.messages[0]).toMatchObject({ from: 'You', text: ask.body });
    expect(first.messages.filter((m) => m.from === 'NaiView Support')).toHaveLength(3);
    expect(data.flatMap((d) => d.messages).some((m) => m.from === 'NaiView Support, internal note')).toBe(false);
    expect(first.rating).toBe(4);
    const ids = (await env.deps.db.select({ id: cases.id }).from(cases).where(eq(cases.userId, me!.id))).map((r) => r.id);
    const gone = await env.deps.db.transaction((tx) => forgetRequester(tx, me!.id, env.deps.now()));
    expect(gone).toBe(data.length);
    expect(await env.deps.db.select().from(cases).where(eq(cases.userId, me!.id))).toEqual([]);
    expect(await env.deps.db.select().from(messages).where(inArray(messages.caseId, ids))).toEqual([]);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});
