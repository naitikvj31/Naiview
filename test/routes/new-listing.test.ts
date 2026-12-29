/**
 * A business lists a product NaiView doesn't have (VendorOnboarding): a work email at the website's domain, a draft
 * nobody else can see, and a person on the desk who publishes it or turns it down with a reason.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runHousekeeping } from '../../src/app';
import { categories, listings } from '../../src/modules/catalog/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
let env: TestEnv;
let lead: Browser;
let mod: Browser;
let kosh: Browser;
let crm: string;

beforeAll(async () => {
  env = await makeEnv();
  [lead, mod] = [await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead'), await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator')];
  kosh = new Browser(env);
  await kosh.signIn('anil@koshledger.example', 'business', 'Anil Kumar');
  crm = (await env.deps.db.select({ id: categories.id }).from(categories).where(eq(categories.slug, 'crm')))[0]!.id;
});
afterAll(() => env.close());

const form = (o: Record<string, string> = {}) => ({ name: 'Kosh Ledger', company: 'Kosh Labs', website: 'https://www.koshledger.example/', category: crm, type: 'software', tagline: 'Sales ledger and follow-ups for small distributors.', ...o });
const text = async (b: Browser, path: string) => (await b.get(path)).text();
const listing = async (slug: string) => (await env.deps.db.select().from(listings).where(eq(listings.slug, slug)))[0];

describe('listing a new product', () => {
  it('asks a signed-out person to sign in as a business', async () => {
    const res = await new Browser(env).get('/business/new');
    expect(res.headers.get('location')).toMatch(/^\/signin\?as=business/);
  });

  it('offers it when claim search finds nothing, and fills in what it knows', async () => {
    const found = await text(kosh, '/business/claim?q=kosh');
    expect(found).toContain('href="/business/new"');
    expect(found).toContain('aria-label="Search listings"');
    const page = await text(kosh, '/business/new');
    expect(page).toContain('List a new product');
    expect(page).toContain('value="koshledger.example"');
    expect(page).toContain('value="Test Company"');
  });

  it('checks every field, and only takes a website on the work email’s domain', async () => {
    const empty = await kosh.post('/business/new', { name: '', company: '', website: '', category: '', type: '', tagline: '' });
    expect(empty.status).toBe(422);
    const html = await empty.text();
    for (const m of ['Use 2 to 60 characters.', 'Enter the website’s address, like patangcrm.in.', 'Choose a category.', 'Choose what it is.', 'Use 10 to 120 characters.']) expect(html).toContain(m);
    const other = await kosh.post('/business/new', form({ website: 'koshledger-india.example' }));
    expect(other.status).toBe(422);
    expect(await other.text()).toContain('Use a website on koshledger.example, the domain of your work email.');
    const contact = await kosh.post('/business/new', form({ tagline: 'Call 98765 43210 for a demo of our sales ledger.' }));
    expect(await contact.text()).toContain('Remove phone numbers, emails and links.');
    expect((await kosh.post('/business/new', form(), { csrf: 'wrong' })).status).toBe(403);
  });

  it('points to the claim when the product is already listed', async () => {
    const res = await kosh.post('/business/new', form({ name: 'patang crm' }));
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Patang CRM is already on NaiView');
    expect(html).toContain('href="/business/claim/patang-crm"');
  });

  it('keeps the new listing a draft nobody else can see or manage', async () => {
    const res = await kosh.post('/business/new', form());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/business?sent=kosh-ledger');
    const home = await text(kosh, '/business?sent=kosh-ledger');
    expect(home).toContain('Thanks. A person checks Kosh Ledger before it goes live');
    expect(home).toContain('Being checked');
    expect(home).not.toContain('href="/business/listings/kosh-ledger"');
    const l = (await listing('kosh-ledger'))!;
    expect(l.state).toBe('draft');
    expect(l.websiteDomain).toBe('koshledger.example');
    for (const path of ['/products/kosh-ledger/reviews', '/products/kosh-ledger/write', '/business/claim/kosh-ledger']) expect((await kosh.get(path)).status).toBe(404);
    for (const path of ['/business/listings/kosh-ledger', '/business/listings/kosh-ledger/invites', '/business/listings/kosh-ledger/links']) expect((await kosh.get(path)).status).toBe(404);
    expect(await text(new Browser(env), '/categories/crm')).not.toContain('Kosh Ledger');
    expect(await text(kosh, '/business/claim?q=kosh')).not.toContain('kosh-ledger');
    const again = await kosh.post('/business/new', form());
    expect(await again.text()).toContain('It’s waiting to be checked.');
  });

  it('lets a business already on NaiView add products only through its team', async () => {
    const stranger = new Browser(env);
    await stranger.signIn('dev@patangcrm.example', 'business', 'Dev Shah');
    const res = await stranger.post('/business/new', form({ name: 'Patang Payroll', website: 'patangcrm.example' }));
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Patang Labs is already on NaiView');
    const owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
    expect((await owner.post('/business/new', form({ name: 'Patang Payroll', website: 'patangcrm.example' }))).status).toBe(303);
  });

  it('holds at most three waiting per person', async () => {
    const b = new Browser(env);
    await b.signIn('ops@tikka.example', 'business', 'Tara Rao');
    for (const name of ['Tikka One', 'Tikka Two', 'Tikka Three']) expect((await b.post('/business/new', form({ name, website: 'tikka.example' }))).status).toBe(303);
    const res = await b.post('/business/new', form({ name: 'Tikka Four', website: 'tikka.example' }));
    expect(await res.text()).toContain('You have 3 listings waiting');
  });
});

describe('the desk checks new listings', () => {
  it('shows them waiting to the Trust lead and admins only', async () => {
    expect((await mod.get('/listings/kosh-ledger')).status).toBe(403);
    const list = await text(lead, '/listings');
    expect(list).toMatch(/New listings waiting \(\d+\)/);
    expect(list).toContain('href="/listings/kosh-ledger"');
    const page = await text(lead, '/listings/kosh-ledger');
    expect(page).toContain('Buyers can’t see it yet.');
    expect(page).toContain('Anil K');
    expect(page).toMatch(/a\*+@koshledger\.example/);
    expect(page).not.toContain('anil@koshledger.example');
    expect(page).toContain('Signed in with a work email at koshledger.example');
  });

  it('publishes one: live for buyers, managed by the business, and the business told', async () => {
    const before = env.mailer.sent.length;
    env.edge.purged.length = 0;
    const res = await lead.post('/listings/kosh-ledger/publish', {});
    expect(res.headers.get('location')).toBe('/listings?done=published&l=kosh-ledger');
    const l = (await listing('kosh-ledger'))!;
    expect(l.state).toBe('claimed');
    expect(l.claimedAt).not.toBeNull();
    expect(env.mailer.sent.slice(before).find((m) => m.to === 'anil@koshledger.example')?.kind).toBe('F02');
    expect(env.edge.purged.some((tags) => tags.includes('lists') && tags.includes(`l-${l.id}`))).toBe(true);
    expect((await new Browser(env).get('/products/kosh-ledger/reviews')).status).toBe(200);
    expect(await text(new Browser(env), '/categories/crm')).toContain('Kosh Ledger');
    expect((await kosh.get('/business/listings/kosh-ledger')).status).toBe(200);
    const page = await text(lead, '/listings/kosh-ledger');
    expect(page).toContain('Listed by Kosh Labs');
    expect(page).toContain('Checked and published by Neha Pillai');
    const [a] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'listing.published'));
    expect(a?.actorKind).toBe('staff');
  });
  it('turns one down with a reason the business sees, and deletes it 30 days later', async () => {
    const short = await lead.post('/listings/tikka-one/decline', { reason: 'no' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Finish the sentence for the business');
    const before = env.mailer.sent.length;
    const res = await lead.post('/listings/tikka-one/decline', { reason: 'Because its website doesn’t say what the product does.' });
    expect(res.headers.get('location')).toBe('/listings?done=declined&l=tikka-one');
    expect(await text(lead, res.headers.get('location')!)).toContain('Tikka One wasn’t added.');
    const mail = env.mailer.sent.slice(before).find((m) => m.to === 'ops@tikka.example');
    expect(mail?.kind).toBe('F22');
    expect(mail?.text).toContain('because its website doesn’t say what the product does.');
    expect((await lead.get('/listings/tikka-one')).status).toBe(404);
    expect((await lead.post('/listings/tikka-one/publish', {})).headers.get('location')).toBe('/listings');
    expect((await listing('tikka-one'))?.state).toBe('draft');

    env.clock.advance(31 * DAY);
    await runHousekeeping(env.deps);
    expect(await listing('tikka-one')).toBeUndefined();
    expect(await listing('tikka-two')).toBeDefined();
  });

});
