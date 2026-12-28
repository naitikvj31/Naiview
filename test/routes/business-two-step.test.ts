/** J08 for businesses: 7 days from joining a team to turn on two-step sign-in, then team changes and removal requests need a second step from the last 12 hours. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { reviews } from '../../src/modules/reviews/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const EMAIL = 'riya@patangcrm.example';
let env: TestEnv;
let owner: Browser;
let PAGE: string;
let REPORT: string;
let secret: Uint8Array<ArrayBuffer>;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn(EMAIL, 'business', 'Riya Kapoor');
  const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
  PAGE = `/business/team/${l!.vendorId}`;
  const [r] = await env.deps.db.select({ id: reviews.publicId }).from(reviews).where(and(eq(reviews.listingId, l!.id), eq(reviews.status, 'published'))).limit(1);
  REPORT = `/business/listings/patang-crm/reviews/${r!.id}/report`;
});
afterAll(() => env.close());

const joinedDaysAgo = async (days: number) => {
  const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', EMAIL)));
  await env.deps.db.update(vendorMembers).set({ createdAt: new Date(env.clock.now.getTime() - days * DAY) }).where(eq(vendorMembers.userId, u!.id));
};
const invite = (email: string) => owner.post(`${PAGE}/invite`, { first_name: 'Dev', email, role: 'editor' });
const code = () => hotp(secret, stepAt(env.clock.now.getTime()));

describe('before two-step sign-in is on', () => {
  it('gives 7 days from joining, with a reminder on the business home', async () => {
    await joinedDaysAgo(1);
    const home = await (await owner.get('/business')).text();
    expect(home).toContain('Turn on two-step sign-in by ');
    expect(home).toContain('After that, team changes and removal requests need it.');
    expect((await invite('dev1@patangcrm.example')).headers.get('location')).toBe(`${PAGE}?done=invited`);
  });

  it('after 7 days, asks to turn it on before a team change or a removal request', async () => {
    await joinedDaysAgo(8);
    expect(await (await owner.get('/business')).text()).toContain('Team changes and removal requests need it now.');
    expect((await invite('dev2@patangcrm.example')).headers.get('location')).toBe('/account/two-step?need=business');
    expect((await owner.post(REPORT, { reason: 'fake', details: 'x' })).headers.get('location')).toBe('/account/two-step?need=business');
    const page = await (await owner.get('/account/two-step?need=business')).text();
    expect(page).toContain('Team changes, security settings, webhooks and removal requests need two-step sign-in. Turn it on here, then try again.');
  });
});

describe('with two-step sign-in on', () => {
  it('goes ahead right after turning it on with an app', async () => {
    await owner.post('/account/two-step/start', { method: 'app' });
    const html = await (await owner.get('/account/two-step/app')).text();
    secret = fromBase32(/<code>([A-Z2-7 ]{39})<\/code>/.exec(html)![1]!.replace(/ /g, ''));
    await owner.post('/account/two-step/app', { code: await code() });
    expect((await owner.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=on');
    expect(await (await owner.get('/business')).text()).not.toContain('Turn on two-step sign-in');
    expect((await invite('dev3@patangcrm.example')).headers.get('location')).toBe(`${PAGE}?done=invited`);
  });

  it('asks for the second step again after 12 hours, then comes back to the page', async () => {
    env.clock.advance(13 * 3_600_000);
    const asked = await invite('dev4@patangcrm.example');
    expect(asked.headers.get('location')).toBe(`/account/two-step/check?do=recent&next=${encodeURIComponent(PAGE)}`);
    const page = await (await owner.get(asked.headers.get('location')!)).text();
    expect(page).toContain('Give your second step to make this change. It lasts 12 hours on this device.');
    expect(page).toContain(`<input type="hidden" name="next" value="${PAGE}"`);
    expect((await owner.post('/account/two-step/check', { do: 'recent', next: PAGE, code: '000000' === (await code()) ? '111111' : '000000' })).status).toBe(422);
    expect((await owner.post('/account/two-step/check', { do: 'recent', next: PAGE, code: await code() })).headers.get('location')).toBe(PAGE);
    expect((await invite('dev4@patangcrm.example')).headers.get('location')).toBe(`${PAGE}?done=invited`);
    // Past the second step, the form itself is checked.
    expect((await owner.post(REPORT, { reason: '', details: '' })).status).toBe(422);
  });

  it('never sends anyone to another site afterwards', async () => {
    env.clock.advance(13 * 3_600_000);
    expect((await owner.post(REPORT, {})).headers.get('location')).toBe(`/account/two-step/check?do=recent&next=${encodeURIComponent(REPORT)}`);
    env.clock.advance(31_000);
    expect((await owner.post('/account/two-step/check', { do: 'recent', next: 'https://evil.example/x', code: await code() })).headers.get('location')).toBe('/business');
  });
});
