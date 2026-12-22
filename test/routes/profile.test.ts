/**
 * Public reviewer profile (B07): off until the member turns it on, shows only reviews written under the profile's name,
 * gets a new address each time it goes on, and disappears for a locked account.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { accountExport } from '../../src/modules/identity/service';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { Browser, makeEnv, metaOf, type TestEnv } from '../helpers';

let env: TestEnv;
let people = 0;

beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const form = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  part_ease_of_use: '4', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na',
  likes: 'The pipeline board shows every deal and its next step. Our team updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
  proof: 'none', outsideReward: 'no', honest: 'yes', intent: 'send', rating: '4', recommend: '8',
};

async function member(name: string) {
  const b = new Browser(env);
  const email = `member${++people}@members${people}.example`;
  await b.signIn(email, 'member', name);
  const [u] = await env.deps.db.select().from(users).where(eq(users.displayName, name));
  return { b, id: u!.id };
}

/** Writes a review under this display style, and publishes it. */
async function review(b: Browser, slug: string, display: string, title: string) {
  const page = await (await b.get(`/products/${slug}/write`)).text();
  const t = /name="t" value="([^"]+)"/.exec(page)![1]!;
  env.clock.advance(6 * 60_000);
  const res = await b.post(`/products/${slug}/write`, { ...form, t, display, title });
  expect(res.status).toBe(303);
  const publicId = res.headers.get('location')!.split('/').at(-1)!;
  await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.clock.now }).where(eq(reviews.publicId, publicId));
  return publicId;
}

const handleOf = async (id: string) => (await env.deps.db.select({ h: users.profileHandle }).from(users).where(eq(users.id, id)))[0]!.h;
const turn = (b: Browser, on: boolean) => b.post('/account/profile', { on: on ? 'yes' : 'no' });

describe('public reviewer profile', () => {
  let kavya: Awaited<ReturnType<typeof member>>;
  let handle: string;

  beforeAll(async () => {
    kavya = await member('Kavya Raman');
    await review(kavya.b, 'neev-crm', 'first_initial', 'Every enquiry has an owner now');
    await review(kavya.b, 'patang-crm', 'anonymous', 'What the reports plan costs us');
  });

  it('is off by default, and the account page says what turning it on shows', async () => {
    expect(await handleOf(kavya.id)).toBeNull();
    const page = await (await kavya.b.get('/account')).text();
    expect(page).toContain('Turn on my public profile');
    expect(page).toContain('Off. Turn it on to show your name as “Kavya R.”');
    for (const slug of ['neev-crm', 'patang-crm']) expect(await (await new Browser(env).get(`/products/${slug}/reviews`)).text()).not.toContain('/reviewers/');
  });

  it('turns on with a confirmed form only', async () => {
    expect((await kavya.b.post('/account/profile', { on: 'yes' }, { csrf: 'wrong' })).status).toBe(403);
    expect((await new Browser(env).post('/account/profile', { on: 'yes' })).headers.get('location')).toMatch(/^\/signin/);
    env.edge.purged.length = 0;
    const res = await turn(kavya.b, true);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/account#profile');
    handle = (await handleOf(kavya.id))!;
    expect(handle).toMatch(/^[0-9a-z]{10}$/);
    const page = await (await kavya.b.get('/account')).text();
    expect(page).toContain('Your public profile is on.');
    expect(page).toContain(`href="/reviewers/${handle}"`);
  });

  it('shows the reviews under its name only, and asks search engines not to list it', async () => {
    const res = await new Browser(env).get(`/reviewers/${handle}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const html = await res.text();
    expect(metaOf(html).robots).toBe('noindex, follow');
    expect(html).toContain('Kavya R.');
    expect(html).toContain('Every enquiry has an owner now');
    expect(html).not.toContain('What the reports plan costs us');
    expect(html).toContain('Reviews (1)');
    expect(html).not.toContain('members1.example');
    expect(html).toContain('href="/products/neev-crm/reviews"');
    expect(html).not.toContain('Manage my profile');
    expect(await (await kavya.b.get(`/reviewers/${handle}`)).text()).toContain('Manage my profile');
  });

  it('links the named review card on the product page, and never the anonymous one', async () => {
    await createEventBus().drainAll(env.deps);
    const [l] = await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, 'neev-crm'));
    expect(env.edge.purged.some((tags) => tags.includes(`l-${l!.id}`))).toBe(true);
    const html = await (await new Browser(env).get('/products/neev-crm/reviews')).text();
    expect(html.match(new RegExp(`/reviewers/${handle}`, 'g'))?.length).toBe(1);
    const card = html.slice(html.indexOf(`/reviewers/${handle}`) - 600, html.indexOf(`/reviewers/${handle}`) + 200);
    expect(card).toContain('Kavya R.');
    expect(await (await new Browser(env).get('/products/patang-crm/reviews')).text()).not.toContain('/reviewers/');
  });

  it('does not link a review written under another name', async () => {
    await review(kavya.b, 'taara-crm', 'full', 'Setup took one afternoon');
    const profile = await (await new Browser(env).get(`/reviewers/${handle}`)).text();
    expect(profile).not.toContain('Setup took one afternoon');
    expect(await (await new Browser(env).get('/products/taara-crm/reviews')).text()).not.toContain('/reviewers/');
  });

  it('is in the data download', async () => {
    const data = await accountExport(env.deps, kavya.id);
    expect(data?.account.publicProfile).toBe(`/reviewers/${handle}`);
  });

  it('turning it off breaks the old link, and turning it on again gives a new one', async () => {
    const old = handle;
    expect((await turn(kavya.b, false)).status).toBe(303);
    expect(await handleOf(kavya.id)).toBeNull();
    expect((await new Browser(env).get(`/reviewers/${old}`)).status).toBe(404);
    expect(await (await kavya.b.get('/account')).text()).toContain('Your public profile is off. Its link no longer works.');
    await turn(kavya.b, true);
    handle = (await handleOf(kavya.id))!;
    expect(handle).not.toBe(old);
    expect((await new Browser(env).get(`/reviewers/${old}`)).status).toBe(404);
    expect((await new Browser(env).get(`/reviewers/${handle}`)).status).toBe(200);
  });

  it('is gone while the account is locked', async () => {
    await env.deps.db.update(users).set({ state: 'suspended' }).where(eq(users.id, kavya.id));
    expect((await new Browser(env).get(`/reviewers/${handle}`)).status).toBe(404);
    await env.deps.db.update(users).set({ state: 'active' }).where(eq(users.id, kavya.id));
    expect((await new Browser(env).get(`/reviewers/${handle}`)).status).toBe(200);
  });

  it('answers 404 for addresses that are not a profile', async () => {
    for (const bad of ['abc', 'ABCDEFGHJK', '0000000000', '../account']) {
      expect((await new Browser(env).get(`/reviewers/${encodeURIComponent(bad)}`)).status).toBe(404);
    }
  });
});
