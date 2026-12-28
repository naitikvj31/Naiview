/** The business sanction ladder: a warning and a strike at once, collection closed and a consumer alert after a second trust lead. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { sanctions, vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const OWNER = 'riya@patangcrm.example';
const ADMIN = 'asha@patangcrm.example';
const EDITOR = 'dev@patangcrm.example';
const FINDING = 'Your December invites went only to customers who rated you 4 or 5 in your own survey.';
const ALERT = 'On 21 Dec 2026, NaiView found that Patang Labs broke the review guidelines. Read its reviews with care.';
let env: TestEnv;
let senior: Browser;
let lead: Browser;
let lead2: Browser;
let owner: Browser;
let patang: typeof listings.$inferSelect;

const drain = () => createEventBus().drainAll(env.deps);
const caseOf = (res: Response) => /\/sanctions\/(S-[0-9A-Z]{6})/.exec(res.headers.get('location') ?? '')?.[1] ?? '';
const open = (b: Browser, form: Record<string, string>) => b.post('/sanctions', { product: '/products/patang-crm', finding: FINDING, reviews: '', reason: '', ...form });
const liveReview = async (slug: string) => {
  const [l] = await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, slug));
  return (await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, l!.id), eq(reviews.status, 'published'))).limit(1))[0]!;
};

async function joinTeam(email: string, role: 'admin' | 'editor') {
  const b = new Browser(env);
  await b.signIn(email, 'business', 'Team Person');
  const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email)));
  await env.deps.db.insert(vendorMembers).values({ vendorId: patang.vendorId!, userId: u!.id, role, status: 'active' });
}

beforeAll(async () => {
  env = await makeEnv();
  patang = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
  senior = await deskBrowser(env, 'sana', 'Sana Mirza', 'senior_moderator');
  lead = await deskBrowser(env, 'farah', 'Farah Khan', 'trust_lead');
  lead2 = await deskBrowser(env, 'kabir', 'Kabir Rao', 'trust_lead');
  await joinTeam(ADMIN, 'admin');
  await joinTeam(EDITOR, 'editor');
  owner = new Browser(env);
  await owner.signIn(OWNER, 'business');
});
afterAll(() => env.close());

describe('business sanctions', () => {
  it('are for senior moderators and trust leads', async () => {
    const mod = await deskBrowser(env, 'omar', 'Omar Siddiqui', 'moderator');
    const admin = await deskBrowser(env, 'meera', 'Meera Iyer', 'admin');
    expect((await mod.get('/sanctions')).status).toBe(403);
    expect((await admin.get('/sanctions/new')).status).toBe(403);
    const page = await (await senior.get('/sanctions')).text();
    expect(page).toContain('href="/sanctions"');
    expect(page).toContain('Open a sanction');
  });

  it('checks the form, and starts the ladder at a warning or strike', async () => {
    const bad = await senior.post('/sanctions', { product: '', step: 'ban', finding: 'too short', reviews: 'nope', reason: '' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Enter the product’s page address');
    expect(html).toContain('Choose a step.');
    expect(html).toContain('Write what you found in at least 20 characters.');
    expect(html).toContain('Enter review IDs like R-AB12CD34');
    const early = await open(senior, { step: 'closed' });
    expect(early.status).toBe(422);
    expect(await early.text()).toContain('Start with a warning or a strike: Patang Labs has nothing on record now.');
    const notStrike = await open(senior, { step: 'warning', reviews: 'R-AB12CD34', reason: 'fake' });
    expect(await notStrike.text()).toContain('Only a strike removes reviews.');
    expect(await env.deps.db.select().from(sanctions)).toEqual([]);
  });

  it('gives a warning at once, emails the owner and admins, and shows it on the dashboard', async () => {
    const res = await open(senior, { step: 'warning' });
    expect(res.status).toBe(303);
    const id = caseOf(res);
    expect(res.headers.get('location')).toBe(`/sanctions/${id}?done=opened`);
    const [s] = await env.deps.db.select().from(sanctions).where(eq(sanctions.caseId, id));
    // The capital and full stop go: the email puts it after “we found that”.
    expect(s).toMatchObject({ step: 'warning', status: 'active', finding: FINDING.slice(0, 1).toLowerCase() + FINDING.slice(1, -1), until: new Date(env.clock.now.getTime() + 365 * DAY) });
    await drain();
    for (const to of [OWNER, ADMIN]) {
      const g14 = env.mailer.lastTo(to, 'G14')!;
      expect(g14.subject).toBe('A warning about how Patang Labs collects reviews');
      expect(g14.text).toContain('we found that your December invites went only to customers who rated you 4 or 5 in your own survey.');
      expect(g14.text).toContain(`Reply to this email within 30 days with case ${id}`);
      expect(g14.text).not.toContain('/appeals/new');
    }
    expect(env.mailer.lastTo(EDITOR, 'G14')).toBeUndefined();
    const dash = await (await owner.get('/business/listings/patang-crm')).text();
    expect(dash).toContain('A warning, on record until 21 Dec 2027');
    expect(dash).toContain(`Case ${id}. Think we got this wrong? Reply to our email about it by 20 Jan 2027.`);
    expect(await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'sanction.opened'), eq(auditLog.target, `vendor:${patang.vendorId}`)))).toHaveLength(1);
  });

  it('gives a strike that removes only the business’s own reviews', async () => {
    const theirs = await liveReview('meghdoot-crm');
    const other = await open(senior, { step: 'strike', reviews: `R-${theirs.publicId.toUpperCase()}`, reason: 'incentive_hidden' });
    expect(other.status).toBe(422);
    expect(await other.text()).toContain(`R-${theirs.publicId.toUpperCase()} isn’t a review of Patang Labs’s products.`);
    const mine = await liveReview('patang-crm');
    const res = await open(senior, { step: 'strike', finding: 'customers were offered a $10 gift card for a 5-star review', reviews: `r-${mine.publicId}`, reason: 'incentive_hidden' });
    expect(res.status).toBe(303);
    const [after] = await env.deps.db.select().from(reviews).where(eq(reviews.id, mine.id));
    expect(after!.status).toBe('removed');
    expect(after!.publicNote).toBe('A review was removed here on 21 Dec 2026 because the writer got something for it and didn’t say so.');
    await drain();
    const g15 = env.mailer.lastTo(ADMIN, 'G15')!;
    expect(g15.subject).toBe('A strike for Patang Labs');
    expect(g15.text).toContain('Removed 1 review, each with a public note');
    expect(g15.text).toContain('21 Dec 2027');
  });

  it('closes review collection only once a second trust lead approves', async () => {
    const sent = await owner.post('/business/listings/patang-crm/invites', { first_name: 'Asha', email: 'asha@buyer.example', days: '14', consent: 'yes' });
    expect(sent.status).toBe(303);
    await drain();
    const code = /\/r\/([A-Za-z0-9_-]+)/.exec(env.mailer.lastTo('asha@buyer.example', 'E01')!.text)![1]!;
    const res = await open(senior, { step: 'closed', finding: 'five new accounts reviewed you from your own office network' });
    const id = caseOf(res);
    expect(res.headers.get('location')).toBe(`/sanctions/${id}?done=waiting`);
    expect((await senior.post(`/sanctions/${id}/approve`, {})).status).toBe(403);
    expect(await (await lead.get('/approvals')).text()).toContain('Review collection closed for a year: Patang Labs');
    // Nothing changes while it waits.
    expect((await new Browser(env).get(`/r/${code}`)).status).toBe(200);
    expect((await lead.post(`/sanctions/${id}/approve`, {})).headers.get('location')).toBe(`/sanctions/${id}?done=approved`);
    expect((await lead.post(`/sanctions/${id}/approve`, {})).headers.get('location')).toBe(`/sanctions/${id}?done=gone`);
    await drain();
    const g17 = env.mailer.lastTo(OWNER, 'G17')!;
    expect(g17.subject).toBe('Review collection for Patang Labs is closed until 21 Dec 2027 (UTC)');
    expect(g17.text).toContain('Patang Labs already has a case on record');

    const base = '/business/listings/patang-crm/invites';
    expect(await (await owner.get(base)).text()).toContain('Review collection is closed until 21 Dec 2027');
    const refused = await owner.post(base, { first_name: 'Ravi', email: 'ravi@buyer.example', days: '14', consent: 'yes' });
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain('Review collection is closed until 21 Dec 2027');
    const landing = await new Browser(env).get(`/r/${code}`);
    expect(landing.status).toBe(410);
    expect(await landing.text()).toContain('This link doesn’t work now');
    const qr = await new Browser(env).get('/w/patang-crm');
    expect(qr.headers.get('location')).toBe('/products/patang-crm/reviews');
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain('Review collection is closed until 21 Dec 2027');
    // Published reviews and the write form stay.
    expect((await new Browser(env).get('/products/patang-crm/reviews')).status).toBe(200);
  });

  it('can be taken back before approval, and then nothing reaches the business', async () => {
    const id = caseOf(await open(senior, { step: 'alert' }));
    const before = env.mailer.sent.length;
    expect((await senior.post(`/sanctions/${id}/send-back`, {})).headers.get('location')).toBe(`/sanctions/${id}?done=sent-back`);
    await drain();
    expect(env.mailer.sent.slice(before).filter((m) => m.kind.startsWith('G'))).toEqual([]);
    expect((await env.deps.db.select().from(sanctions).where(eq(sanctions.caseId, id)))[0]!.status).toBe('sent_back');
    expect(await (await lead.get('/approvals')).text()).not.toContain(id);
  });
  it('shows a consumer alert on the product page for 90 days, then takes it down', async () => {
    const res = await open(lead, { step: 'alert', finding: 'reviews of Patang CRM were bought again after your strike' });
    const id = caseOf(res);
    expect((await lead.post(`/sanctions/${id}/approve`, {})).headers.get('location')).toBe(`/sanctions/${id}?done=same-person`);
    expect(await (await new Browser(env).get('/products/patang-crm/reviews')).text()).not.toContain('Consumer alert');
    expect((await lead2.post(`/sanctions/${id}/approve`, {})).status).toBe(303);
    const page = await (await new Browser(env).get('/products/patang-crm/reviews')).text();
    expect(page).toContain('Consumer alert');
    expect(page).toContain(ALERT);
    await drain();
    const g18 = env.mailer.lastTo(OWNER, 'G18')!;
    expect(g18.subject).toBe('A consumer alert is now on your NaiView page');
    expect(g18.text).toContain('the Patang CRM page shows this alert until 21 Mar 2027 (UTC)');
    expect(g18.text).toContain(ALERT);

    env.clock.advance(91 * DAY);
    expect((await runHousekeeping(env.deps)).sanctionsEnded).toBe(1);
    expect((await env.deps.db.select().from(sanctions).where(eq(sanctions.caseId, id)))[0]!.status).toBe('ended');
    expect((await env.deps.db.select({ alert: listings.alert }).from(listings).where(eq(listings.id, patang.id)))[0]!.alert).toBeNull();
    expect(await (await new Browser(env).get('/products/patang-crm/reviews')).text()).not.toContain('Consumer alert');
    expect((await runHousekeeping(env.deps)).sanctionsEnded).toBe(0);
  });

});
