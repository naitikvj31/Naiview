/** “Used under a month” stops the form (C10): one reminder 30 days later, unless the review is written first. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { users } from '../../src/modules/identity/tables';
import { eraseAuthor, remindersExport } from '../../src/modules/reviews';
import { writeReminders } from '../../src/modules/reviews/tables';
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

const tooSoon = async (b: Browser, slug: string) => {
  const page = await (await b.get(`/products/${slug}/write`)).text();
  const t = /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
  return b.post(`/products/${slug}/write`, { ...valid, duration: 'lt1m', t });
};
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const deliver = () => createEventBus().drainAll(env.deps);

describe('a reminder to review', () => {
  it('is kept when the form stops at “Under 1 month”, once per product, and the form says so', async () => {
    const res = await tooSoon(neha, 'saral-sales');
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('We’ll email you once when it’s time.');
    env.clock.advance(2 * DAY);
    expect((await tooSoon(neha, 'saral-sales')).status).toBe(422);
    const rows = await env.deps.db.select().from(writeReminders).where(eq(writeReminders.userId, await idOf('neha@chaiwala.example')));
    expect(rows).toHaveLength(1);
    // Trying again doesn't move it.
    expect(rows[0]!.dueAt.getTime() - rows[0]!.stoppedAt.getTime()).toBe(30 * DAY);
    expect(rows[0]!.stoppedAt.getTime()).toBe(env.deps.now().getTime() - 2 * DAY);
  });

  it('is gone once they write the review anyway', async () => {
    await tooSoon(kabir, 'saral-sales');
    const page = await (await kabir.get('/products/saral-sales/write')).text();
    const t = /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
    env.clock.advance(6 * 60_000);
    expect((await kabir.post('/products/saral-sales/write', { ...valid, t })).status).toBe(303);
    expect(await env.deps.db.select().from(writeReminders).where(eq(writeReminders.userId, await idOf('kabir@chaiwala.example')))).toHaveLength(0);
  });

  it('sends C10 once, 30 days on, and then forgets it', async () => {
    expect((await runHousekeeping(env.deps)).writeReminders).toBe(0);
    env.clock.advance(29 * DAY);
    expect((await runHousekeeping(env.deps)).writeReminders).toBe(1);
    await deliver();
    const mail = env.mailer.lastTo('neha@chaiwala.example', 'C10')!;
    expect(mail.subject).toBe('You’ve used Saral Sales for a month now');
    expect(mail.text).toContain('Hi Neha, on 21 Dec 2026 (UTC) you wanted to review Saral Sales');
    expect(mail.text).toContain('http://localhost/products/saral-sales/write');
    expect(await env.deps.db.select().from(writeReminders)).toHaveLength(0);
    expect((await runHousekeeping(env.deps)).writeReminders).toBe(0);
    await deliver();
    expect(env.mailer.sent.filter((m) => m.kind === 'C10')).toHaveLength(1);
    expect(env.mailer.lastTo('kabir@chaiwala.example', 'C10')).toBeUndefined();
  });

  it('shows in the data download and goes when the account does', async () => {
    const zoya = new Browser(env);
    await zoya.signIn('zoya@chaiwala.example', 'member', 'Zoya Khan');
    await tooSoon(zoya, 'saral-sales');
    const id = await idOf('zoya@chaiwala.example');
    const [mine] = await remindersExport(env.deps.db, id);
    expect(mine).toEqual({ product: 'Saral Sales', stopped: env.deps.now().toISOString(), remindOn: new Date(env.deps.now().getTime() + 30 * DAY).toISOString() });
    await env.deps.db.transaction((tx) => eraseAuthor(tx, id, false, env.deps.now()));
    expect(await remindersExport(env.deps.db, id)).toEqual([]);
  });
});
