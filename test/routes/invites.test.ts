/** Review invites end to end: who may send, the limits, the customer's one-time link, the review it marks, stops and housekeeping. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { forgetInvitee, invitesExport } from '../../src/modules/invites';
import { INVITE, MSG } from '../../src/modules/invites/domain';
import { inviteBatches, inviteSends, inviteStops, reviewLinks } from '../../src/modules/invites/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { outbox } from '../../src/platform/db/tables';
import { Browser, makeEnv, ORIGIN, type TestEnv } from '../helpers';

const PAGE = '/business/listings/patang-crm/invites';
const DAY = 86_400_000;
let env: TestEnv;
let owner: Browser;
let rival: Browser;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
  rival = new Browser(env);
  await rival.signIn('arvind@meghdoot.example', 'business');
});
afterAll(() => env.close());

const one = (email: string, o: Partial<Record<'first_name' | 'days' | 'consent', string>> = {}) => ({ first_name: 'Riya', email, days: '30', consent: 'yes', ...o });
const codeIn = (email: string, ...kinds: string[]) => /\/r\/([A-Za-z0-9_-]{20})/.exec(env.mailer.lastTo(email, ...(kinds.length ? kinds : ['E01']))?.text ?? '')?.[1] ?? '';
const linkFor = async (email: string) =>
  (await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.emailHash, await env.deps.keys.hash('email', email))).orderBy(reviewLinks.createdAt)).at(-1)!;
const listingId = async (slug: string) => (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, slug)))[0]!.id;

/** Signs in through the invite: Start, the emailed code, details for a new account, and on to the form. */
async function startAndSignIn(b: Browser, code: string, email: string): Promise<string> {
  const start = await b.post(`/r/${code}/start`, {});
  expect(start.headers.get('location')).toBe('/signin/code');
  const sixDigits = /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A01', 'F01')?.text ?? '')![1]!;
  let to = (await b.post('/signin/code', { code: sixDigits })).headers.get('location') ?? '';
  if (to.startsWith('/account/details')) {
    const next = new URL(to, ORIGIN).searchParams.get('next')!;
    const done = await b.post('/account/details', { name: 'Riya Sen', display: 'first_initial', terms: 'yes', adult: 'yes', as: 'member', next });
    to = done.headers.get('location') ?? '';
  }
  expect(to).toMatch(/^\/r\/continue\/[0-9a-f-]{36}$/);
  const res = await b.get(to);
  expect(res.status).toBe(303);
  return res.headers.get('location')!;
}

describe('who can send', () => {
  it('shows the team a card on the dashboard and the invite page', async () => {
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain(`href="${PAGE}"`);
    const res = await owner.get(PAGE);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Invite customers');
    expect(html).toContain(`${INVITE.perMonth} left`);
    expect(html).toContain('No invites yet.');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('lets a read-only teammate look but not send, and keeps other companies and strangers out', async () => {
    const analyst = new Browser(env);
    await analyst.signIn('kiran@patangcrm.example', 'business');
    const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'kiran@patangcrm.example')));
    const vendorId = (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.v!;
    await env.deps.db.insert(vendorMembers).values({ vendorId, userId: u!.id, role: 'analyst', status: 'active' });
    const html = await (await analyst.get(PAGE)).text();
    expect(html).toContain('can see invites but not send them');
    expect(html).not.toContain(`action="${PAGE}/check"`);
    expect((await analyst.post(PAGE, one('kabir@saralsales.example'))).status).toBe(404);
    expect((await rival.get(PAGE)).status).toBe(404);
    expect((await rival.post(PAGE, one('kabir@saralsales.example'))).status).toBe(404);
    const out = await new Browser(env).get(PAGE);
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toMatch(/^\/signin\?as=business/);
  });

  it('refuses a send without the form’s token', async () => {
    expect((await owner.post(PAGE, one('kabir@saralsales.example'), { csrf: null })).status).toBe(403);
    expect(env.mailer.lastTo('kabir@saralsales.example', 'E01')).toBeUndefined();
  });
});

describe('inviting one customer', () => {
  it('shows every problem at once and keeps what was typed', async () => {
    const res = await owner.post(PAGE, { first_name: 'R1ya', email: 'arun@sales.patangcrm.example', days: '45' });
    expect(res.status).toBe(422);
    const html = await res.text();
    for (const m of [MSG.nameBad, MSG.ownDomain('patangcrm.example'), MSG.days, MSG.consent]) expect(html).toContain(m.replaceAll('’', '’'));
    expect(html).toContain('value="R1ya"');
  });

  it('sends one email from “NaiView for” the company, and keeps only a hash of the code', async () => {
    const res = await owner.post(PAGE, one('riya@kirantraders.example'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${PAGE}?done=sent`);
    const mail = env.mailer.lastTo('riya@kirantraders.example', 'E01')!;
    expect(mail.from).toContain('NaiView for Patang Labs');
    expect(mail.text).toContain('Hi Riya, Patang Labs asked us to invite you to review Patang CRM.');
    expect(mail.unsubscribeUrl).toMatch(/\/invites\/stop\/[0-9a-f]{64}\.[0-9a-f]{32}$/);
    const code = codeIn('riya@kirantraders.example');
    expect(code).toHaveLength(20);
    const link = await linkFor('riya@kirantraders.example');
    expect(link.status).toBe('open');
    expect(link.codeHash).toBe(await env.deps.keys.hash('invite-code', code));
    // Nothing stored holds the code or the address in the clear.
    const stored = JSON.stringify([link, await env.deps.db.select().from(outbox).where(eq(outbox.topic, 'invite.send'))]);
    expect(stored).not.toContain(code);
    expect(stored).not.toContain('riya@kirantraders.example');
    const page = await (await owner.get(`${PAGE}?done=sent`)).text();
    expect(page).toContain('Invite sent.');
    expect(page).toContain('r***@kirantraders.example');
    expect(page).not.toContain('riya@kirantraders.example');
    expect(page).toContain('Resend (1 left)');
  });

  it('allows one open invite per person and product, even from two clicks at once', async () => {
    const again = await owner.post(PAGE, one('riya@kirantraders.example'));
    expect(again.status).toBe(422);
    expect(await again.text()).toContain('already has an open invite');
    const [a, b] = await Promise.all([owner.post(PAGE, one('dev@neelkanth.example')), owner.post(PAGE, one('dev@neelkanth.example'))]);
    expect([a.status, b.status].sort()).toEqual([303, 422]);
    const rows = await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.emailHash, await env.deps.keys.hash('email', 'dev@neelkanth.example')));
    expect(rows).toHaveLength(1);
  });

  it('sends nobody more than 2 invite emails in 30 days, across every business', async () => {
    const person = one('farah@banyan.example', { first_name: 'Farah' });
    expect((await owner.post(PAGE, person)).status).toBe(303);
    expect((await rival.post('/business/listings/meghdoot-crm/invites', person)).status).toBe(303);
    const third = new Browser(env);
    await third.signIn('jatin@saralbooks.example', 'business');
    const res = await third.post('/business/listings/saral-books/invites', person);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain(MSG.tooMany.replace('’', '’'));
  });

  it('stops at the plan’s invites for the month', async () => {
    const third = new Browser(env);
    await third.signIn('jatin@saralbooks.example', 'business');
    const l = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'saral-books')))[0]!;
    const now = env.clock.now;
    await env.deps.db.insert(reviewLinks).values(
      Array.from({ length: INVITE.perMonth }, (_, i) => ({
        id: crypto.randomUUID(), listingId: l.id, vendorId: l.vendorId!, createdBy: l.vendorId!, codeHash: `filler-${i}`, status: 'cancelled' as const, createdAt: now, expiresAt: now,
      })),
    );
    const res = await third.post('/business/listings/saral-books/invites', one('new@person.example'));
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('You’ve used this month’s invites. More on 1 Jan 2027.');
  });
});

describe('the customer’s link', () => {
  it('opens without changing anything, never passes the code on, and stays out of search', async () => {
    const code = codeIn('riya@kirantraders.example');
    const res = await new Browser(env).get(`/r/${code}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('referrer-policy')).toBe('same-origin');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    expect(html).toContain('Patang Labs asked for your review of Patang CRM');
    expect(html).toContain('This link is for r***@kirantraders.example.');
    expect(html).toContain('First we send a 6-digit code to r***@kirantraders.example.');
    expect(html).toContain('noindex');
    expect((await linkFor('riya@kirantraders.example')).openedAt).toBeNull();
  });

  it('pauses link checks for a network after 10 wrong codes, right codes included', async () => {
    const code = codeIn('riya@kirantraders.example');
    const guesser = new Browser(env);
    for (let i = 0; i < INVITE.missesPer15Min; i++) expect((await guesser.get(`/r/${'A'.repeat(19)}${i % 10}`)).status).toBe(404);
    expect((await guesser.get(`/r/${code}`)).status).toBe(429);
    expect((await new Browser(env, { 'cf-connecting-ip': '198.51.100.7' }).get(`/r/${code}`)).status).toBe(200);
    env.clock.advance(15 * 60_000);
    expect((await guesser.get(`/r/${code}`)).status).toBe(200);
  });

  it('sends a sign-in code to the invited address, and the review it leads to counts as invited', async () => {
    const code = codeIn('riya@kirantraders.example');
    const b = new Browser(env);
    const write = await startAndSignIn(b, code, 'riya@kirantraders.example');
    const link = await linkFor('riya@kirantraders.example');
    expect(write).toBe(`/products/patang-crm/write?invite=${link.id}`);
    expect(link.openedAt).not.toBeNull();
    const form = await (await b.get(write)).text();
    expect(form).toContain('You’re reviewing Patang CRM through Patang Labs’ invite.');
    expect(form).toContain(`name="invite" value="${link.id}"`);
    const t = /name="t" value="([^"]+)"/.exec(form)![1]!;
    env.clock.advance(6 * 60_000);
    const sent = await b.post('/products/patang-crm/write', {
      relationship: 'use_now', role: 'owner', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
      rating: '4', part_ease_of_use: '4', part_support: '5', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
      title: 'Follow-ups stopped slipping',
      likes: 'Every enquiry gets an owner and a reminder, and the WhatsApp follow-up goes out from the same screen.',
      dislikes: 'The reports need the higher plan and the export loses some formatting.',
      problem: 'Phone enquiries used to get lost. Now each one has a next step and a date.',
      proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send', t, invite: link.id,
    });
    expect(sent.status).toBe(303);
    const publicId = sent.headers.get('location')!.split('/').pop()!;
    const review = (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, publicId)))[0]!;
    expect(review.source).toBe('invited');
    const used = await linkFor('riya@kirantraders.example');
    expect(used.status).toBe('used');
    expect(used.usedReviewId).toBe(review.id);
    expect(await (await owner.get(PAGE)).text()).toContain('>Used<');
    const again = await new Browser(env).get(`/r/${code}`);
    expect(again.status).toBe(410);
    expect(await again.text()).toContain('This link has been used');
  });

  it('won’t count a review as invited when someone else uses the link, or forges its id', async () => {
    expect((await owner.post(PAGE, one('meera@ankurtextiles.example', { first_name: 'Meera' }))).status).toBe(303);
    const code = codeIn('meera@ankurtextiles.example');
    const link = await linkFor('meera@ankurtextiles.example');
    const sneha = new Browser(env);
    await sneha.signIn('sneha@kirantraders.example');
    const start = await sneha.post(`/r/${code}/start`, {});
    expect(start.headers.get('location')).toBe(`/r/continue/${link.id}`);
    const other = await sneha.get(`/r/continue/${link.id}`);
    expect(other.status).toBe(403);
    const html = await other.text();
    expect(html).toContain('This link was sent to someone else');
    expect(html).toContain('m****@ankurtextiles.example');
    expect(html).not.toContain('meera@ankurtextiles.example');
    expect((await linkFor('meera@ankurtextiles.example')).openedAt).toBeNull();
    // Reviewing anyway, with the id pasted into the form, leaves the review organic and the link open.
    const form = await (await sneha.get(`/products/patang-crm/write?invite=${link.id}`)).text();
    const t = /name="t" value="([^"]+)"/.exec(form)![1]!;
    env.clock.advance(6 * 60_000);
    const sent = await sneha.post('/products/patang-crm/write', {
      relationship: 'use_now', role: 'manager', frequency: 'weekly', duration: '6_12m', companySize: '11_50', industry: 'retail',
      rating: '3', part_ease_of_use: '3', part_support: '3', part_value: '3', part_features: '3', part_setup: 'na', recommend: '6',
      title: 'Fine for a small team',
      likes: 'The pipeline board is clear and the mobile app is quick enough on a weak network.',
      dislikes: 'Custom fields are limited and the import tool needs a clean file.',
      problem: 'Keeping track of who called whom. It does that well enough for our team.',
      proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send', t, invite: link.id,
    });
    expect(sent.status).toBe(303);
    const publicId = sent.headers.get('location')!.split('/').pop()!;
    expect((await env.deps.db.select().from(reviews).where(eq(reviews.publicId, publicId)))[0]!.source).toBe('organic');
    expect((await linkFor('meera@ankurtextiles.example')).status).toBe('open');
  });

  it('lets the person say it isn’t theirs, and the business sees it cancelled', async () => {
    const code = codeIn('meera@ankurtextiles.example');
    const res = await new Browser(env).post(`/r/${code}/not-mine`, {});
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Nobody can use this link now, and Patang Labs sees it as cancelled.');
    expect((await linkFor('meera@ankurtextiles.example')).cancelledBy).toBe('customer');
    expect(await (await new Browser(env).get(`/r/${code}`)).text()).toContain('This link was cancelled');
  });
});

describe('managing invites', () => {
  it('resends once with a new code; the last email’s link still works, nothing older does', async () => {
    expect((await owner.post(PAGE, one('kabir@saralsales.example', { first_name: 'Kabir' }))).status).toBe(303);
    const first = codeIn('kabir@saralsales.example');
    const link = await linkFor('kabir@saralsales.example');
    expect((await owner.post(`${PAGE}/${link.id}/resend`, {})).headers.get('location')).toBe(`${PAGE}?done=resent`);
    const second = codeIn('kabir@saralsales.example');
    expect(second).not.toBe(first);
    expect((await new Browser(env).get(`/r/${first}`)).status).toBe(200);
    expect((await new Browser(env).get(`/r/${second}`)).status).toBe(200);
    expect(await (await owner.get(PAGE)).text()).not.toContain(`${link.id}/resend`);
    const more = await owner.post(`${PAGE}/${link.id}/resend`, {});
    expect(more.status).toBe(422);
    expect(await more.text()).toContain('This invite has been sent twice, the most it can be.');
  });

  it('cancels an invite, and only its own company can', async () => {
    const link = await linkFor('kabir@saralsales.example');
    expect((await rival.post(`/business/listings/meghdoot-crm/invites/${link.id}/cancel`, {})).status).toBe(404);
    expect((await rival.post(`${PAGE}/${link.id}/cancel`, {})).status).toBe(404);
    expect((await linkFor('kabir@saralsales.example')).status).toBe('open');
    expect((await owner.post(`${PAGE}/${link.id}/cancel`, {})).headers.get('location')).toBe(`${PAGE}?done=cancelled`);
    expect(await (await new Browser(env).get(`/r/${codeIn('kabir@saralsales.example')}`)).text()).toContain('Patang Labs cancelled this link');
    expect((await owner.post(`${PAGE}/${link.id}/cancel`, {})).status).toBe(404);
  });

  it('sends the business a test it can open but not use, outside the plan, 5 a day', async () => {
    const before = await (await owner.get(PAGE)).text();
    const left = /<strong>(\d+) left<\/strong>/.exec(before)![1];
    expect((await owner.post(`${PAGE}/test`, one(''))).headers.get('location')).toBe(`${PAGE}?done=test`);
    const mail = env.mailer.lastTo('riya@patangcrm.example', 'E05')!;
    expect(mail.text).toContain('it can’t start a review');
    const code = codeIn('riya@patangcrm.example', 'E05');
    const html = await (await owner.get(`/r/${code}`)).text();
    expect(html).toContain('This is a test link.');
    expect(html).not.toContain('/start"');
    expect((await owner.post(`/r/${code}/start`, {})).headers.get('location')).toBe(`/r/${code}`);
    expect(await (await owner.get(PAGE)).text()).toContain(`<strong>${left} left</strong>`);
    for (let i = 1; i < INVITE.testsPerDay; i++) expect((await owner.post(`${PAGE}/test`, one(''))).status).toBe(303);
    const over = await owner.post(`${PAGE}/test`, one(''));
    expect(over.status).toBe(429);
    expect(await over.text()).toContain(MSG.testsDone);
  });
});

describe('a customer file', () => {
  const csv = (text: string, name = 'december-orders.csv') => new File([text], name, { type: 'text/csv' });
  const FILE = 'First name,Email\nAsha,asha@one.example\nVikram,vikram@two.example\nNo At,noat.example\n,blank@three.example\nAsha,ASHA@one.example\nDev,dev@neelkanth.example\n';

  it('checks a file, shows what will happen, and sends nothing yet', async () => {
    const res = await owner.postForm(`${PAGE}/check`, {}, csv(FILE), 'file');
    expect(res.status).toBe(303);
    const at = res.headers.get('location')!;
    expect(at).toMatch(new RegExp(`^${PAGE}/check/[0-9a-f-]{36}$`));
    const html = await (await owner.get(at)).text();
    expect(html).toContain('december-orders.csv · 6 rows');
    expect(html).toContain('2 rows need fixing.');
    expect(html).toContain('Row 4: the email doesn’t look right (noat.example).');
    expect(html).toContain('Row 5: there’s no first name.');
    expect(html).toContain('1 twice in the file, 1 has an open invite');
    expect(html).toContain('to asha@one.example');
    expect(html).toContain('Send 2 invites');
    expect(env.mailer.lastTo('asha@one.example')).toBeUndefined();
    // The draft is encrypted, and only its maker on this listing can open it.
    const id = at.split('/').pop()!;
    const [draft] = await env.deps.db.select().from(inviteBatches).where(eq(inviteBatches.id, id));
    expect(draft!.rowsEnc).not.toContain('asha');
    expect((await rival.get(`/business/listings/meghdoot-crm/invites/check/${id}`)).status).toBe(410);
    expect((await rival.get(at)).status).toBe(404);
  });

  it('asks for all four confirmations, then sends once even if Send is pressed twice', async () => {
    const at = (await owner.postForm(`${PAGE}/check`, {}, csv(FILE), 'file')).headers.get('location')!;
    const none = await owner.post(`${at}/send`, {});
    expect(none.status).toBe(422);
    const html = await none.text();
    for (const m of Object.values(MSG.confirm)) expect(html).toContain(m);
    const boxes = { bought: 'yes', everyone: 'yes', permission: 'yes', no_reward: 'yes' };
    const [a, b] = await Promise.all([owner.post(`${at}/send`, boxes), owner.post(`${at}/send`, boxes)]);
    expect(a.headers.get('location')).toBe(`${PAGE}?done=sentMany`);
    expect(b.headers.get('location')).toBe(`${PAGE}?done=sentMany`);
    expect(env.mailer.sent.filter((m) => m.to === 'asha@one.example' && m.kind === 'E01')).toHaveLength(1);
    expect(env.mailer.lastTo('vikram@two.example', 'E01')).toBeDefined();
    const [draft] = await env.deps.db.select().from(inviteBatches).where(eq(inviteBatches.id, at.split('/').pop()!));
    expect(draft!.status).toBe('sent');
    expect(draft!.rowsEnc).toBeNull();
  });

  it('refuses files that are empty, too big, not CSV, or an old check', async () => {
    const empty = await owner.postForm(`${PAGE}/check`, {}, csv(''), 'file');
    expect(await empty.text()).toContain(MSG.fileEmpty);
    const big = await owner.postForm(`${PAGE}/check`, {}, csv(`Email,First name\n${'a@b.example,Ann\n'.repeat(35_000)}`), 'file');
    expect(big.status).toBe(422);
    expect(await big.text()).toContain(MSG.fileBig);
    const huge = await owner.postForm(`${PAGE}/check`, {}, csv('x'.repeat(700 * 1024)), 'file');
    expect(huge.status).toBe(413);
    const excel = await owner.postForm(`${PAGE}/check`, {}, new File(['PK\u0003\u0004\u0000\u0000binary'], 'orders.csv', { type: 'text/csv' }), 'file');
    expect(await excel.text()).toContain(MSG.fileType.replace('’', '’'));
    const xlsx = await owner.postForm(`${PAGE}/check`, {}, new File(['a'], 'orders.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'file');
    expect(await xlsx.text()).toContain('save it as CSV first');
    const at = (await owner.postForm(`${PAGE}/check`, {}, csv(FILE), 'file')).headers.get('location')!;
    env.clock.advance((INVITE.draftMinutes + 1) * 60_000);
    const old = await owner.get(at);
    expect(old.status).toBe(410);
    expect(await old.text()).toContain(MSG.draftGone);
  });

  it('serves a template to fill in', async () => {
    const res = await owner.get('/invites-template.csv');
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(await res.text()).toBe('First name,Email\r\nRiya,riya@company.example\r\n');
  });
});

describe('stopping invites', () => {
  it('asks first, works with one click from a mail app, and stops every business', async () => {
    expect((await owner.post(PAGE, one('nisha@pinewood.example', { first_name: 'Nisha' }))).status).toBe(303);
    const stop = new URL(env.mailer.lastTo('nisha@pinewood.example', 'E01')!.unsubscribeUrl!).pathname;
    const ask = await new Browser(env).get(stop);
    expect(ask.status).toBe(200);
    expect(await ask.text()).toContain('Stop review invites?');
    // RFC 8058: the mail app posts from nowhere, with no token.
    const done = await env.app.request(new URL(stop, ORIGIN).toString(), { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('Review invites stopped');
    const hash = await env.deps.keys.hash('email', 'nisha@pinewood.example');
    expect(await env.deps.db.select().from(inviteStops).where(eq(inviteStops.emailHash, hash))).toHaveLength(1);
    expect((await linkFor('nisha@pinewood.example')).status).toBe('cancelled');
    const res = await rival.post('/business/listings/meghdoot-crm/invites', one('nisha@pinewood.example', { first_name: 'Nisha' }));
    expect(await res.text()).toContain('asked not to get review invites');
    expect((await new Browser(env).get(`${stop.slice(0, -1)}0`)).status).toBe(404);

    // E06 once, to the address the invite went to, with the way back.
    const e06 = () => env.mailer.sent.filter((m) => m.to === 'nisha@pinewood.example' && m.kind === 'E06');
    expect(e06()).toHaveLength(1);
    expect(e06()[0]!.text).toContain(`${ORIGIN}/account/invites`);
    await new Browser(env).post(stop, {});
    expect(e06()).toHaveLength(1);
  });

  it('turns invites back on only for someone signed in with that address', async () => {
    const out = await new Browser(env).get('/account/invites');
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toMatch(/^\/signin/);

    const nisha = new Browser(env);
    await nisha.signIn('nisha@pinewood.example');
    expect(await (await nisha.get('/account')).text()).toContain('href="/account/invites"');
    const off = await (await nisha.get('/account/invites')).text();
    expect(off).toContain('Review invites are off');
    expect(off).toContain('Turn invites back on');

    const on = await nisha.post('/account/invites', { invites: 'on' });
    expect(on.headers.get('location')).toBe('/account/invites');
    expect(await (await nisha.get('/account/invites')).text()).toContain('Review invites are on');
    const hash = await env.deps.keys.hash('email', 'nisha@pinewood.example');
    expect(await env.deps.db.select().from(inviteStops).where(eq(inviteStops.emailHash, hash))).toEqual([]);
    expect((await rival.post('/business/listings/meghdoot-crm/invites', one('nisha@pinewood.example', { first_name: 'Nisha' }))).status).toBe(303);
    expect(env.mailer.lastTo('nisha@pinewood.example', 'E01')!.text).toContain('Meghdoot');

    // Stopping from the account closes the open invite and sends no E06: the page already says so.
    await nisha.post('/account/invites', { invites: 'off' });
    expect(await env.deps.db.select().from(inviteStops).where(eq(inviteStops.emailHash, hash))).toHaveLength(1);
    expect((await linkFor('nisha@pinewood.example')).status).toBe('cancelled');
    expect(env.mailer.sent.filter((m) => m.to === 'nisha@pinewood.example' && m.kind === 'E06')).toHaveLength(1);
    await nisha.post('/account/invites', { invites: 'maybe' });
    expect(await env.deps.db.select().from(inviteStops).where(eq(inviteStops.emailHash, hash))).toHaveLength(1);
  });

  it('puts the invites in a data copy and forgets them when the account goes', async () => {
    const hash = await env.deps.keys.hash('email', 'nisha@pinewood.example');
    const [me] = await env.deps.db.select().from(users).where(eq(users.emailHash, hash));
    const copy = await invitesExport(env.deps, me!.id);
    expect(copy.invitesStoppedAt).toBeInstanceOf(Date);
    // Both were sent at the same test-clock moment, so their order is not fixed.
    expect(copy.invites.map((i) => [i.business, i.status, i.cancelledBy]).sort()).toEqual([
      ['Meghdoot Cloud', 'cancelled', 'customer'],
      ['Patang Labs', 'cancelled', 'customer'],
    ]);
    expect(JSON.stringify(copy)).not.toContain('nisha@');

    expect(await forgetInvitee(env.deps.db, hash, env.clock.now)).toBe(2);
    expect(await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.emailHash, hash))).toEqual([]);
    // The stop stays, so no business can start again.
    expect(await env.deps.db.select().from(inviteStops).where(eq(inviteStops.emailHash, hash))).toHaveLength(1);
  });
});

/** The hourly job, then the 5-minute delivery that sends what it queued. */
async function hourly() {
  await runHousekeeping(env.deps);
  await createEventBus().drainAll(env.deps);
}

describe('housekeeping', () => {
  it('reminds once in daytime where the sender is, with a fresh code, ends links that ran out, and forgets them 30 days later', async () => {
    // The same team, one person in India and one in New York: each invite keeps its sender's zone.
    owner.cookies.set('nv_tz', 'Asia/Kolkata');
    const ny = new Browser(env);
    await ny.signIn('riya@patangcrm.example', 'business');
    ny.cookies.set('nv_tz', 'America/New_York');
    expect((await owner.post(PAGE, one('tara@lotus.example', { first_name: 'Tara', days: '7' }))).status).toBe(303);
    expect((await ny.post(PAGE, one('sam@lotus.example', { first_name: 'Sam', days: '7' }))).status).toBe(303);
    expect((await linkFor('tara@lotus.example')).zone).toBe('Asia/Kolkata');
    expect((await linkFor('sam@lotus.example')).zone).toBe('America/New_York');
    const first = codeIn('tara@lotus.example');
    // 5 days later, at 2 am in India and 3:30 pm in New York: only Sam is reminded.
    env.clock.advance(5 * DAY - (env.clock.now.getTime() % DAY) + 20.5 * 3_600_000);
    await hourly();
    expect(env.mailer.lastTo('tara@lotus.example', 'E03')).toBeUndefined();
    expect(env.mailer.lastTo('sam@lotus.example', 'E03')).toBeDefined();
    env.clock.advance(8 * 3_600_000); // 10:00 in India, 11:30 pm in New York
    await hourly();
    await hourly();
    const reminders = env.mailer.sent.filter((m) => m.to === 'tara@lotus.example' && m.kind === 'E03');
    expect(reminders).toHaveLength(1);
    expect(env.mailer.sent.filter((m) => m.to === 'sam@lotus.example' && m.kind === 'E03')).toHaveLength(1);
    expect(reminders[0]!.text).toContain('invited you on');
    const second = codeIn('tara@lotus.example', 'E03');
    expect(second).not.toBe(first);
    expect((await new Browser(env).get(`/r/${first}`)).status).toBe(200);

    env.clock.advance(3 * DAY);
    await hourly();
    expect((await linkFor('tara@lotus.example')).status).toBe('ended');
    expect(await (await new Browser(env).get(`/r/${second}`)).text()).toContain('This link ended on');
    expect(await (await owner.get(PAGE)).text()).toContain('>Ended<');

    const id = (await linkFor('tara@lotus.example')).id;
    env.clock.advance(31 * DAY);
    await hourly();
    const [gone] = await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.id, id));
    expect(gone!.emailEnc).toBeNull();
    expect(gone!.firstNameEnc).toBeNull();
    expect(gone!.emailHash).toBeNull();
    // The owner's session ran out during the month; a fresh sign-in sees the list.
    const later = new Browser(env);
    await later.signIn('riya@patangcrm.example', 'business');
    expect(await (await later.get(PAGE)).text()).toContain('removed after 30 days');
    expect((await new Browser(env).get(`/r/${second}`)).status).toBe(404);
    expect(await env.deps.db.select().from(inviteBatches).where(and(eq(inviteBatches.status, 'draft'), eq(inviteBatches.listingId, await listingId('patang-crm'))))).toHaveLength(0);
    expect(await env.deps.db.select().from(inviteSends)).toHaveLength(0);
  });
});
