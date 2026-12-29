/** In-app notifications (R05): the news the emails carry, under Your account, once each, for that person only. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { accountExport } from '../../src/modules/identity';
import { notifications, users } from '../../src/modules/identity/tables';
import { reviewQueue, reviews } from '../../src/modules/reviews/tables';
import { emit } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const EMAIL = 'tara.notes@lotusretail.example';
const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '4', part_ease_of_use: '4', part_support: '3', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
  title: 'Every enquiry now has an owner and a reminder',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'The export loses formatting every time, and the mobile app is slow to open on older phones in our shop.',
  problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};

let env: TestEnv;
let tara: Browser;
let id = '';

const deliver = () => createEventBus().drainAll(env.deps);
const userId = async () => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', EMAIL))))[0]!.id;
const notesPage = async (b: Browser, q = '') => (await b.get(`/account/notifications${q}`)).text();

beforeAll(async () => {
  env = await makeEnv();
  tara = new Browser(env);
  await tara.signIn(EMAIL, 'member', 'Tara Bose');
  const page = await (await tara.get('/products/saral-sales/write')).text();
  const t = /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
  env.clock.advance(6 * 60_000);
  const res = await tara.post('/products/saral-sales/write', { ...valid, t });
  id = res.headers.get('location')!.split('/').pop()!;
  await deliver();
});
afterAll(() => env.close());

describe('notifications', () => {
  it('starts empty, and only for a signed-in person', async () => {
    expect((await new Browser(env).get('/account/notifications')).status).toBe(303);
    expect(await notesPage(tara)).toContain('Nothing here yet.');
    const account = await (await tara.get('/account')).text();
    expect(account).toContain('href="/account/notifications"');
    expect(account).not.toContain('Notifications, ');
  });

  it('tells the writer what a moderator asked, linking to the fix', async () => {
    const mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
    expect((await mod.post(`/reviews/${id}/take`, {})).status).toBe(303);
    const decided = await mod.post(`/reviews/${id}/decide`, { intent: 'send', action: 'fix', proof: 'none', fixReason: 'personal_info', note: 'Please take out the shop’s phone number.' });
    expect(decided.status, await decided.clone().text()).toBe(303);
    await deliver();
    const html = await notesPage(tara);
    expect(html).toContain(`<a href="/account/reviews/${id}/fix" class="grow strong">One thing to fix in your Saral Sales review.`);
    expect(html).toContain('<span class="chip chip-teal">New</span>');
    expect(html).toContain('aria-label="Account notifications">');
    expect(await (await tara.get('/account')).text()).toContain('Notifications, 1 new');
  });

  it('says when the review is live, once even when the event runs twice', async () => {
    const [row] = await env.deps.db.select().from(reviews).where(eq(reviews.publicId, id));
    await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.deps.now() }).where(eq(reviews.id, row!.id));
    await env.deps.db.delete(reviewQueue).where(eq(reviewQueue.reviewId, row!.id));
    for (let i = 0; i < 2; i++) {
      await env.deps.db.transaction((tx) => emit(tx, 'review.published', { reviewId: row!.id }, env.deps.now()));
      await deliver();
    }
    const html = await notesPage(tara, '?show=reviews');
    expect(html.match(/Your review of Saral Sales is live\./g)).toHaveLength(1);
    expect(html).toContain(`href="/products/saral-sales/reviews#r-${id}"`);
    expect(html).toContain('aria-current="page">Reviews</a>');
  });

  it('shows a sign-in from a new browser under Account, never to anyone else', async () => {
    const phone = new Browser(env);
    await phone.signIn(EMAIL, 'member', 'Tara Bose');
    await deliver();
    const account = await notesPage(tara, '?show=account');
    expect(account).toMatch(/New sign-in from [^<]+, /);
    expect(account).not.toContain('Saral Sales');

    const other = new Browser(env);
    await other.signIn('dev.notes@lotusretail.example', 'member', 'Dev Rao');
    const theirs = await notesPage(other);
    expect(theirs).toContain('Nothing here yet.');
    expect(theirs).not.toContain('Saral Sales');
  });

  it('marks all as read, keeps them in the data download, and deletes them after 6 months', async () => {
    const res = await tara.post('/account/notifications/read', {});
    expect(res.headers.get('location')).toBe('/account/notifications');
    const html = await notesPage(tara);
    expect(html).toContain('All marked as read.');
    expect(html).not.toContain('chip-teal">New');
    expect(html).not.toContain('Mark all as read');
    expect(await (await tara.get('/account')).text()).not.toContain('Notifications, ');

    const me = await userId();
    const data = await accountExport(env.deps, me);
    expect(data!.notifications.map((n) => n.text)).toContain('Your review of Saral Sales is live.');
    expect(data!.notifications.every((n) => n.read)).toBe(true);

    env.clock.advance(181 * DAY);
    const counts = await runHousekeeping(env.deps);
    expect(counts.notifications).toBeGreaterThanOrEqual(3);
    expect(await env.deps.db.select().from(notifications).where(eq(notifications.userId, me))).toHaveLength(0);
  });
});
