/** Following a question or a category (C29): one email a day at most, only what is new, and one click to stop. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { followsExport, forgetFollower } from '../../src/modules/community';
import { followMail, follows, questions } from '../../src/modules/community/tables';
import { users } from '../../src/modules/identity/tables';
import { Browser, failFirst, makeEnv, ORIGIN, type TestEnv } from '../helpers';

const HOUR = 3_600_000;
const FAN = 'tara@quiet.example';

let env: TestEnv;
let fan: Browser;
let asker: Browser;
let helpers: Browser[];
let base: string;
let page: string;

const deliver = (deps = env.deps) => createEventBus().drainAll(deps);
const hourly = async () => {
  const n = (await runHousekeeping(env.deps)).followEmails;
  await deliver();
  return n;
};
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const sent = (to = FAN) => env.mailer.sent.filter((m) => m.kind === 'C29' && m.to === to);
const text = async (b: Browser, path: string) => (await b.get(path)).text();
const member = async (email: string, name: string) => {
  const b = new Browser(env);
  await b.signIn(email, 'member', name);
  // The email's hour follows the zone kept for the account.
  await env.deps.db.update(users).set({ timeZone: 'Asia/Kolkata' }).where(eq(users.id, await idOf(email)));
  return b;
};

beforeAll(async () => {
  env = await makeEnv();
  asker = await member('kavya@chaiwala.example', 'Kavya Iyer');
  fan = await member(FAN, 'Tara Das');
  helpers = [await member('omar@one.example', 'Omar Ali'), await member('zoya@two.example', 'Zoya Khan'), await member('ira@three.example', 'Ira Sen'), await member('dev@four.example', 'Dev Rao')];
  base = (await asker.post('/community/ask?category=accounting', { question: 'Which billing app works offline?' })).headers.get('location')!.split('/answer')[0]!;
  page = `${base}-which-billing-app-works-offline`;
});
afterAll(() => env.close());

describe('following', () => {
  it('starts and stops on a signed-in page, once per thing', async () => {
    expect(await text(new Browser(env), page)).toContain(`href="${base}/follow"`);
    expect((await new Browser(env).get(`${base}/follow`)).headers.get('location')).toMatch(/^\/signin/);
    expect(await text(fan, `${base}/follow`)).toContain('Follow this question?');
    for (let i = 0; i < 2; i++) expect((await fan.post(`${base}/follow`, { on: 'yes' })).headers.get('location')).toBe(`${base}/follow`);
    expect(await text(fan, `${base}/follow`)).toContain('You follow this question');
    expect(await env.deps.db.select().from(follows)).toHaveLength(1);
    expect((await fan.post('/community/topics/crm/follow', { on: 'yes' })).status).toBe(303);
    const list = await text(fan, '/account/follows');
    expect(list).toContain('Which billing app works offline?');
    expect(list).toContain('CRM software');
    // The asker has C26 already.
    await asker.post(`${base}/follow`, { on: 'yes' });
    expect(await text(asker, `${base}/follow`)).toContain('This is your question');
    expect(await env.deps.db.select().from(follows).where(eq(follows.userId, await idOf('kavya@chaiwala.example')))).toEqual([]);
    expect((await fan.post('/community/zzzzzzzz/follow', { on: 'yes' })).status).toBe(404);
    expect((await fan.post('/community/topics/nothing/follow', { on: 'yes' })).status).toBe(404);
  });
});

describe('the email', () => {
  it('waits for something new', async () => {
    env.clock.advance(HOUR);
    expect(await hourly()).toBe(0);
  });

  it('brings a day’s news in one email, with a retry when the send fails', async () => {
    await helpers[0]!.post(`${base}/answer`, { answer: 'Saral Books keeps working when our line drops.' });
    await asker.post('/products/patang-crm/questions', { question: 'Can two people share one login?' });
    env.clock.advance(HOUR);
    expect((await runHousekeeping(env.deps)).followEmails).toBe(1);
    await deliver(failFirst(env.deps, 'C29'));
    env.clock.advance(HOUR);
    await deliver();
    expect(sent()).toHaveLength(1);
    const mail = sent()[0]!;
    expect(mail.text).toContain(`Which billing app works offline? (${ORIGIN}${page}): 1 new answer`);
    expect(mail.text).toContain('Can two people share one login?');
    expect(mail.text).toContain('new question in CRM software');
    expect(mail.unsubscribeUrl).toContain('.follows.');
  });

  it('comes once a day at most, by day, and never repeats itself', async () => {
    await helpers[1]!.post(`${base}/answer`, { answer: 'Hisaab Pro saves the bill and sends it an hour later.' });
    env.clock.advance(HOUR);
    expect(await hourly()).toBe(0);
    // A day later, but at night where Tara is.
    env.clock.now = new Date('2026-12-22T17:00:00.000Z');
    expect(await hourly()).toBe(0);
    env.clock.now = new Date('2026-12-23T04:00:00.000Z');
    expect(await hourly()).toBe(1);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]!.text).toContain('1 new answer');
    expect(sent()[1]!.text).not.toContain('Can two people share one login?');
    env.clock.advance(24 * HOUR);
    expect(await hourly()).toBe(0);
  });

  it('leaves out a post that came down before it went', async () => {
    await helpers[2]!.post('/community/ask?category=crm', { question: 'Buy my CRM course, it is the best one?' });
    await env.deps.db.update(questions).set({ status: 'removed' }).where(eq(questions.authorId, await idOf('ira@three.example')));
    expect(await hourly()).toBe(0);
  });

  it('stops with one click from the email, and comes back from the account', async () => {
    const stop = new URL(sent()[0]!.unsubscribeUrl!).pathname;
    expect(await text(new Browser(env), stop)).toContain('Stop emails about what you follow');
    const res = await env.app.request(`${ORIGIN}${stop}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    expect(res.status).toBe(200);
    await helpers[2]!.post(`${base}/answer`, { answer: 'Ganit Books did not work offline for our shop.' });
    env.clock.advance(HOUR);
    expect(await hourly()).toBe(0);
    expect(await text(fan, `${base}/follow`)).toContain('Your emails about what you follow are off.');
    fan = new Browser(env);
    await fan.signIn(FAN);
    expect(await text(fan, '/account')).not.toMatch(/id="f-follows"[^>]*checked/);
    await fan.post('/account/emails', { follows: 'yes' });
    expect(await hourly()).toBe(1);
  });

  it('says nothing to a locked account', async () => {
    await helpers[3]!.post(`${base}/answer`, { answer: 'We tried four apps and kept the simplest of them.' });
    await env.deps.db.update(users).set({ state: 'suspended' }).where(eq(users.id, await idOf(FAN)));
    env.clock.advance(25 * HOUR);
    expect(await hourly()).toBe(0);
    await env.deps.db.update(users).set({ state: 'active' }).where(eq(users.id, await idOf(FAN)));
  });
});

describe('what is kept', () => {
  it('is in the download, and goes with the question or the account', async () => {
    const id = await idOf(FAN);
    expect((await followsExport(env.deps.db, id)).map((f) => [f.what, f.name]).sort()).toEqual([['Category', 'CRM software'], ['Question', 'Which billing app works offline?']]);
    await env.deps.db.update(questions).set({ status: 'removed' }).where(eq(questions.publicId, base.split('/').pop()!));
    expect((await runHousekeeping(env.deps)).follows).toBe(1);
    fan = new Browser(env);
    await fan.signIn(FAN);
    expect((await fan.post('/community/topics/crm/follow', { on: 'no', from: 'list' })).headers.get('location')).toBe('/account/follows');
    expect(await text(fan, '/account/follows')).toContain('Nothing yet.');
    await fan.post('/community/topics/crm/follow', { on: 'yes' });
    await env.deps.db.transaction((tx) => forgetFollower(tx, id));
    expect(await env.deps.db.select().from(follows)).toEqual([]);
    expect(await env.deps.db.select().from(followMail)).toEqual([]);
  });
});
