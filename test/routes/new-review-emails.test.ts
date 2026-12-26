/** G01: a new review goes to the owners and admins unless they stop it, and to other teammates who turn it on. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { emit } from '../../src/platform/store';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '4', part_ease_of_use: '4', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
  title: 'Follow-ups on WhatsApp without copying numbers',
  likes: 'Every enquiry lands with an owner and a reminder. Our team of six answers leads from the phone after each visit.',
  dislikes: 'The export loses formatting every time, so the monthly report takes longer than it should for us.',
  problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
  proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};
const OWNER = 'riya@patangcrm.example';
const ADMIN = 'asha@patangcrm.example';
const EDITOR = 'kunal@patangcrm.example';
const ANALYST = 'neel@patangcrm.example';

let env: TestEnv;
let editor: Browser;
let analyst: Browser;
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const g01 = (email: string) => env.mailer.sent.filter((m) => m.kind === 'G01' && m.to === email);

/** A review written through the form, then published the way a moderator's decision does. */
async function publish(email: string, name: string, title: string): Promise<string> {
  const w = new Browser(env);
  await w.signIn(email, 'member', name);
  const page = await (await w.get('/products/patang-crm/write')).text();
  const t = /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
  env.clock.advance(6 * 60_000);
  const res = await w.post('/products/patang-crm/write', { ...valid, title, t });
  expect(res.status).toBe(303);
  const publicId = res.headers.get('location')!.split('/').pop()!;
  await createEventBus().drainAll(env.deps);
  const [r] = await env.deps.db.select().from(reviews).where(eq(reviews.publicId, publicId));
  if (r!.status !== 'published') {
    await env.deps.db.update(reviews).set({ status: 'published', publishedAt: env.deps.now() }).where(eq(reviews.id, r!.id));
    await emit(env.deps.db, 'review.published', { reviewId: r!.id, listingId: r!.listingId }, env.deps.now());
  }
  await createEventBus().drainAll(env.deps);
  return publicId;
}

beforeAll(async () => {
  env = await makeEnv();
  const owner = new Browser(env);
  await owner.signIn(OWNER, 'business', 'Riya Kapoor');
  const admin = new Browser(env);
  await admin.signIn(ADMIN, 'business', 'Asha Menon');
  editor = new Browser(env);
  await editor.signIn(EDITOR, 'business', 'Kunal Shah');
  analyst = new Browser(env);
  await analyst.signIn(ANALYST, 'business', 'Neel Iyer');
  const [l] = await env.deps.db.select({ vendorId: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm'));
  await env.deps.db.insert(vendorMembers).values([
    { vendorId: l!.vendorId!, userId: await idOf(ADMIN), role: 'admin', status: 'active' },
    { vendorId: l!.vendorId!, userId: await idOf(EDITOR), role: 'editor', status: 'active' },
    { vendorId: l!.vendorId!, userId: await idOf(ANALYST), role: 'analyst', status: 'active' },
  ]);
  // Even turned on, it stays off for a role that can't reply.
  await env.deps.db.update(users).set({ reviewEmails: true }).where(eq(users.id, await idOf(ANALYST)));
});
afterAll(() => env.close());

describe('new review emails', () => {
  it('go to the owner and the admin, with the review and a reply link, but not to an editor who hasn’t asked', async () => {
    const id = await publish('tara@lotusretail.example', 'Tara Bose', valid.title);
    const [mail] = g01(OWNER);
    expect(mail!.subject).toBe('New 4-star review of Patang CRM');
    expect(mail!.text).toContain(valid.title);
    expect(mail!.text).toContain('Every enquiry lands with an owner and a reminder.');
    expect(mail!.text).toContain('Manager · 11–50 people');
    expect(mail!.text).toContain(`/business/listings/patang-crm/reviews/${id}/reply`);
    expect(mail!.text).toContain('/emails/stop/');
    expect(g01(ADMIN)).toHaveLength(1);
    expect(g01(EDITOR)).toHaveLength(0);
    expect(g01(ANALYST)).toHaveLength(0);
  });

  it('can be turned on by an editor in their account, and only people on a team see the choice', async () => {
    const page = await (await editor.get('/account')).text();
    expect(page).toContain('Email me about each new review of my business’s products');
    expect(page).not.toMatch(/id="f-reviews"[^>]*checked/);
    const buyer = new Browser(env);
    await buyer.signIn('neha@chaiwala.example', 'member', 'Neha Joshi');
    expect(await (await buyer.get('/account')).text()).not.toContain('new review of my business');
    expect(await (await analyst.get('/account')).text()).not.toContain('new review of my business');
    expect((await editor.post('/account/emails', { replies: 'yes', reviews: 'yes' })).status).toBe(303);
    expect(await (await editor.get('/account')).text()).toMatch(/id="f-reviews"[^>]*checked/);
    await publish('dev@lotusretail.example', 'Dev Rao', 'Leads stop slipping through for a field team');
    expect(g01(EDITOR)).toHaveLength(1);
    expect(g01(OWNER)).toHaveLength(2);
  });

  it('stops for one person with the link in its footer', async () => {
    const before = g01(ADMIN).length;
    const stop = /(\/emails\/stop\/[^\s)]+)/.exec(g01(ADMIN)[0]!.text)![1]!;
    const ask = await new Browser(env).get(stop);
    expect(ask.status).toBe(200);
    const html = await ask.text();
    expect(html).toContain('Stop new review emails?');
    expect(html).toContain('We email you each time a product of your business gets a new review.');
    const done = await new Browser(env).post(stop, {}, { csrf: null });
    expect(await done.text()).toContain('We won’t email you about new reviews.');
    await publish('meera@ankurtextiles.example', 'Meera Shah', 'Quick to set up for a small sales team');
    expect(g01(ADMIN)).toHaveLength(before);
    expect(g01(OWNER)).toHaveLength(3);
  });
});
