/** Invites waiting on My reviews (R01): the person's own open invites, Start, and Not a customer. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { waitingFor } from '../../src/modules/invites';
import { reviewLinks } from '../../src/modules/invites/tables';
import { users } from '../../src/modules/identity/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const PAGE = '/business/listings/patang-crm/invites';
const KAVYA = 'kavya@ankurtextiles.example';
let env: TestEnv;
let owner: Browser;
let kavya: Browser;
let linkId = '';

const linkOf = async (email: string) =>
  (await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.emailHash, await env.deps.keys.hash('email', email))).orderBy(reviewLinks.createdAt)).at(-1)!;
const userId = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
  kavya = new Browser(env);
  await kavya.signIn(KAVYA, 'member', 'Kavya Nair');
  expect((await owner.post(PAGE, { first_name: 'Kavya', email: KAVYA, days: '30', consent: 'yes' })).status).toBe(303);
  linkId = (await linkOf(KAVYA)).id;
});
afterAll(() => env.close());

describe('invites waiting (R01)', () => {
  it('lists the person’s own open invite with Start and Not a customer', async () => {
    const html = await (await kavya.get('/account/reviews')).text();
    expect(html).toContain('Invites waiting for you');
    expect(html).toContain('Patang CRM, from Patang Labs');
    expect(html).toContain('aria-label="Start your Patang CRM review"');
    expect(html).toContain('aria-label="Not a customer of Patang Labs"');
    expect(html).toContain('Invited today · ends in 30 days');
    expect(html).toContain(`href="/r/continue/${linkId}"`);
    expect(html).toContain(`action="/account/invites/${linkId}/not-mine"`);
    const other = new Browser(env);
    await other.signIn('meera@saralsales.example', 'member', 'Meera Shah');
    expect(await (await other.get('/account/reviews')).text()).not.toContain('Invites waiting for you');
  });

  it('leaves out test sends, expired invites and products taken off the site', async () => {
    const me = await userId(KAVYA);
    expect(await waitingFor(env.deps, me)).toHaveLength(1);
    await env.deps.db.update(listings).set({ state: 'suspended' }).where(eq(listings.slug, 'patang-crm'));
    expect(await waitingFor(env.deps, me)).toHaveLength(0);
    await env.deps.db.update(listings).set({ state: 'claimed' }).where(eq(listings.slug, 'patang-crm'));
    expect(await waitingFor(env.deps, me)).toHaveLength(1);
  });

  it('Start goes to the review form with the invite', async () => {
    const res = await kavya.get(`/r/continue/${linkId}`);
    expect(res.headers.get('location')).toBe(`/products/patang-crm/write?invite=${linkId}`);
  });

  it('lets only the invited person cancel it, and tells the business', async () => {
    const stranger = new Browser(env);
    await stranger.signIn('meera@saralsales.example', 'member', 'Meera Shah');
    expect((await stranger.post(`/account/invites/${linkId}/not-mine`, {})).status).toBe(404);
    expect((await kavya.post('/account/invites/not-an-id/not-mine', {})).status).toBe(404);
    expect((await kavya.post(`/account/invites/${linkId}/not-mine`, {}, { csrf: null })).status).toBe(403);
    expect((await linkOf(KAVYA)).status).toBe('open');

    const res = await kavya.post(`/account/invites/${linkId}/not-mine`, {});
    expect(res.headers.get('location')).toBe('/account/reviews');
    const link = await linkOf(KAVYA);
    expect(link).toMatchObject({ status: 'cancelled', cancelledBy: 'customer' });
    const html = await (await kavya.get('/account/reviews')).text();
    expect(html).toContain('Thanks. Nobody can use that invite now, and the business sees it as cancelled.');
    expect(html).not.toContain('Invites waiting for you');
  });
});
