/** A review saved to finish later (C11): kept 30 days, one reminder after 3, gone once it's sent. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { users } from '../../src/modules/identity/tables';
import { draftsExport, eraseAuthor } from '../../src/modules/reviews';
import { reviewDrafts } from '../../src/modules/reviews/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '4', part_ease_of_use: '4', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
  title: 'Keeps a small sales team on the same page',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'The export loses formatting every time, so the monthly report takes longer than it should for us.',
  problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};
const half = { relationship: 'use_now', rating: '4', title: 'Half a review, finished later', likes: 'The pipeline board shows every deal.', honest: 'yes', intent: 'save' };

let env: TestEnv;
let neha: Browser;
let kabir: Browser;

beforeAll(async () => {
  env = await makeEnv();
  neha = new Browser(env);
  await neha.signIn('neha@chaiwala.example', 'member', 'Neha Joshi');
  kabir = new Browser(env);
  await kabir.signIn('kabir@chaiwala.example', 'member', 'Kabir Shah');
});
afterAll(() => env.close());

const tokenOf = (page: string) => /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const draftsOf = async (email: string) => env.deps.db.select().from(reviewDrafts).where(eq(reviewDrafts.authorId, await idOf(email)));
const deliver = () => createEventBus().drainAll(env.deps);
const save = async (b: Browser, extra: Record<string, string> = {}) => {
  const t = tokenOf(await (await b.get('/products/saral-sales/write')).text());
  env.clock.advance(4 * 60_000);
  return b.post('/products/saral-sales/write', { ...half, ...extra, t });
};

describe('a review draft', () => {
  it('saves without checking the form, and the form opens with it', async () => {
    const res = await save(neha);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/products/saral-sales/write');
    const page = await (await neha.get('/products/saral-sales/write')).text();
    expect(page).toContain('Draft saved. Only you can see it, and it stays for 30 days.');
    expect(page).toContain('value="Half a review, finished later"');
    expect(page).toContain('Delete draft');
    // The honesty tick is asked again.
    expect(page).not.toMatch(/id="honest"[^>]*checked/);
    const [d] = await draftsOf('neha@chaiwala.example');
    expect(d!.seconds).toBe(240);
    // The minutes already spent still count, so a draft sent quickly isn't read as typed too fast.
    expect(Number(tokenOf(page).split('.')[0])).toBe(env.deps.now().getTime() - 240_000);
    // Later visits say what it is, without the save message.
    const again = await (await neha.get('/products/saral-sales/write')).text();
    expect(again).toContain('Your draft from 21 Dec 2026 is back.');
    expect(again).not.toContain('Draft saved.');
  });

  it('shows no draft buttons to someone without one, other than Save draft', async () => {
    const page = await (await kabir.get('/products/saral-sales/write')).text();
    expect(page).toContain('Save draft');
    expect(page).not.toContain('Delete draft');
  });

  it('sends C11 once, 3 days after the last save', async () => {
    expect((await runHousekeeping(env.deps)).draftReminders).toBe(0);
    env.clock.advance(3 * DAY + 60_000);
    expect((await runHousekeeping(env.deps)).draftReminders).toBe(1);
    await deliver();
    const mail = env.mailer.lastTo('neha@chaiwala.example', 'C11')!;
    expect(mail.subject).toBe('Your Saral Sales review is saved as a draft');
    expect(mail.text).toContain('Hi Neha, your review of Saral Sales is saved, 11 words so far. We keep it until 20 Jan 2027 (UTC).');
    expect(mail.text).toContain('http://localhost/products/saral-sales/write');
    expect(mail.text).toContain('/emails/stop/');
    expect((await runHousekeeping(env.deps)).draftReminders).toBe(0);
    await deliver();
    expect(env.mailer.sent.filter((m) => m.kind === 'C11')).toHaveLength(1);
  });

  it('is not sent to someone who turned the reminder off', async () => {
    const off = await kabir.post('/account/emails', { replies: 'on' });
    expect(off.status).toBe(303);
    await save(kabir);
    env.clock.advance(3 * DAY + 60_000);
    expect((await runHousekeeping(env.deps)).draftReminders).toBe(1);
    await deliver();
    expect(env.mailer.lastTo('kabir@chaiwala.example', 'C11')).toBeUndefined();
  });

  it('goes when they delete it', async () => {
    const res = await kabir.post('/products/saral-sales/write', { intent: 'discard' });
    expect(res.status).toBe(303);
    expect(await (await kabir.get('/products/saral-sales/write')).text()).toContain('Draft deleted.');
    expect(await draftsOf('kabir@chaiwala.example')).toHaveLength(0);
  });

  it('goes when the review is sent', async () => {
    const t = tokenOf(await (await neha.get('/products/saral-sales/write')).text());
    expect((await neha.post('/products/saral-sales/write', { ...valid, t })).status).toBe(303);
    expect(await draftsOf('neha@chaiwala.example')).toHaveLength(0);
  });

  it('is deleted 30 days after the last save', async () => {
    const zoya = new Browser(env);
    await zoya.signIn('zoya@chaiwala.example', 'member', 'Zoya Khan');
    await save(zoya);
    env.clock.advance(29 * DAY);
    expect((await runHousekeeping(env.deps)).reviewDrafts).toBe(0);
    env.clock.advance(DAY + 60_000);
    expect((await runHousekeeping(env.deps)).reviewDrafts).toBe(1);
  });

  it('shows in the data download and goes when the account does', async () => {
    const ira = new Browser(env);
    await ira.signIn('ira@chaiwala.example', 'member', 'Ira Sen');
    await save(ira);
    const id = await idOf('ira@chaiwala.example');
    const [mine] = await draftsExport(env.deps.db, id);
    expect(mine).toMatchObject({ product: 'Saral Sales', saved: env.deps.now().toISOString(), reminded: null });
    expect(mine!.draft.title).toBe('Half a review, finished later');
    await env.deps.db.transaction((tx) => eraseAuthor(tx, id, false, env.deps.now()));
    expect(await draftsExport(env.deps.db, id)).toEqual([]);
  });
});
