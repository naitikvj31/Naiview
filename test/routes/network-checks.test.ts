/**
 * Network checks on reviews (section 36): the business's own team network, a rival's, a review farm, data centres and
 * Tor. Each sends the review to a person with its reason; none rejects alone.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { teamNetworks } from '../../src/modules/trust/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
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
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};

/** A new person on this network writes a review; returns its reason codes. */
async function reviewFrom(headers: Record<string, string>, slug: string, rating: number, words = '') {
  const b = new Browser(env, headers);
  await b.signIn(`person${++people}@reviewers${people}.example`);
  const page = await (await b.get(`/products/${slug}/write`)).text();
  const t = /name="t" value="([^"]+)"/.exec(page)![1]!;
  env.clock.advance(6 * 60_000);
  const res = await b.post(`/products/${slug}/write`, { ...form, t, rating: String(rating), recommend: rating >= 4 ? '8' : '2', title: `Honest notes on this tool ${people} ${words}`.trim() });
  expect(res.status).toBe(303);
  const publicId = res.headers.get('location')!.split('/').at(-1)!;
  const [row] = await env.deps.db.select().from(reviews).where(eq(reviews.publicId, publicId));
  return row!.reasonCodes;
}

const vendorOf = async (slug: string) => (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, slug)))[0]!.v!;

describe('the business’s own network', () => {
  it('is noted when the team opens business pages, and a review of its product from it goes to a person', async () => {
    const office = { 'cf-connecting-ip': '198.51.100.20' };
    const owner = new Browser(env, office);
    await owner.signIn('riya@patangcrm.example', 'business');
    expect((await owner.get('/business')).status).toBe(200);
    const rows = await env.deps.db.select().from(teamNetworks).where(eq(teamNetworks.vendorId, await vendorOf('patang-crm')));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.networkHash).toBe(await env.deps.keys.hash('ip-prefix', '198.51.100.0/24'));

    // Someone else in the same office: not the same person, but a person should look.
    expect(await reviewFrom({ 'cf-connecting-ip': '198.51.100.77' }, 'patang-crm', 5)).toContain('R342_OWN_TEAM_NETWORK');
    // From anywhere else, nothing.
    expect(await reviewFrom({ 'cf-connecting-ip': '192.0.2.10' }, 'patang-crm', 5)).not.toContain('R342_OWN_TEAM_NETWORK');
  });

  it('flags a low review of a rival in the same category from that network, not a kind one', async () => {
    expect(await reviewFrom({ 'cf-connecting-ip': '198.51.100.78' }, 'taara-crm', 1)).toContain('R344_RIVAL_TEAM_NETWORK');
    expect(await reviewFrom({ 'cf-connecting-ip': '198.51.100.79' }, 'chakra-crm', 5)).not.toContain('R344_RIVAL_TEAM_NETWORK');
  });

  it('forgets a team network 30 days after it was last used', async () => {
    env.clock.advance(31 * DAY);
    expect((await runHousekeeping(env.deps)).teamNetworks).toBeGreaterThanOrEqual(1);
    expect(await env.deps.db.select().from(teamNetworks).where(eq(teamNetworks.vendorId, await vendorOf('patang-crm')))).toEqual([]);
    expect(await reviewFrom({ 'cf-connecting-ip': '198.51.100.80' }, 'patang-crm', 5)).not.toContain('R342_OWN_TEAM_NETWORK');
  });
});

describe('where the review comes from', () => {
  it('flags data centres and Tor from what Cloudflare reports', async () => {
    expect(await reviewFrom({ 'cf-connecting-ip': '192.0.2.30', 'x-test-asn': '16509' }, 'neev-crm', 4)).toContain('R330_HOSTING_NETWORK');
    expect(await reviewFrom({ 'cf-connecting-ip': '192.0.2.31', 'x-test-country': 'T1' }, 'neev-crm', 4)).toContain('R332_TOR');
    // A home or mobile network: nothing.
    expect(await reviewFrom({ 'cf-connecting-ip': '192.0.2.32', 'x-test-asn': '55836', 'x-test-country': 'IN' }, 'neev-crm', 4)).toEqual(
      expect.not.arrayContaining(['R330_HOSTING_NETWORK', 'R332_TOR']),
    );
  });

  it('flags the sixth account to review from one network in a day, whatever the product', async () => {
    const farm = (n: number) => ({ 'cf-connecting-ip': `203.0.114.${n}` });
    const slugs = ['meghdoot-crm', 'taara-crm', 'chakra-crm', 'neev-crm', 'patang-crm'];
    for (const [i, slug] of slugs.entries()) expect(await reviewFrom(farm(i + 1), slug, 5)).not.toContain('R322_NETWORK_BURST');
    expect(await reviewFrom(farm(9), 'meghdoot-crm', 5)).toContain('R322_NETWORK_BURST');
  });
});
