/** The Trust lead's catalog screens: a listing's standing and a category's needs (section 26; A07, A08, G19). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { categories, listings, needs } from '../../src/modules/catalog/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const OWNER = 'riya@patangcrm.example';
let env: TestEnv;
let lead: Browser;
let admin: Browser;
let mod: Browser;
let buyer: Browser;

beforeAll(async () => {
  env = await makeEnv();
  [lead, admin, mod] = [await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead'), await deskBrowser(env, 'dev', 'Dev Menon', 'admin'), await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator')];
  buyer = new Browser(env);
  await buyer.signIn('kavya@vidyacoaching.example');
});
afterAll(() => env.close());

const listing = async (slug: string) => (await env.deps.db.select().from(listings).where(eq(listings.slug, slug)))[0]!;
const page = async (b: Browser, path: string) => (await b.get(path)).text();
const setState = (b: Browser, slug: string, form: Record<string, string>) => b.post(`/listings/${slug}/state`, form);

describe('listings', () => {
  it('opens for the Trust lead and admins only', async () => {
    expect((await mod.get('/listings')).status).toBe(403);
    expect((await mod.post('/listings/patang-crm/state', { standing: 'suspended', reason: 'reviews of it were bought' })).status).toBe(403);
    expect((await admin.get('/')).status).toBe(200);
    const home = await page(lead, '/listings');
    expect(home).toContain('Every listing is live. Search to change one.');
    expect(home).toContain('href="/needs"');
    expect(await page(lead, '/listings?q=patang')).toContain('href="/listings/patang-crm"');
    expect((await lead.get('/listings/no-such-listing')).status).toBe(404);
  });

  it('suspends a listing: a notice on its page, out of lists, no new reviews, and the owner told why', async () => {
    const l = await listing('patang-crm');
    const before = await page(lead, '/listings/patang-crm');
    expect(before).toContain('Claimed by Patang Labs');
    // The desk has an address of its own, so the link goes to the public site.
    expect(before).toContain(`href="${env.deps.config.siteUrl}/products/patang-crm/reviews"`);

    const short = await setState(lead, 'patang-crm', { standing: 'suspended', reason: 'bad' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Finish the sentence for the owner');

    env.edge.purged.length = 0;
    const done = await setState(lead, 'patang-crm', { standing: 'suspended', reason: 'reviews of it were bought for the third time this year.' });
    expect(done.headers.get('location')).toBe('/listings/patang-crm?done=suspended');
    expect((await listing('patang-crm')).state).toBe('suspended');
    const g19 = env.mailer.lastTo(OWNER, 'G19')!;
    expect(g19.subject).toBe('We’ve suspended the Patang CRM page');
    expect(g19.text).toContain('because reviews of it were bought for the third time this year.');
    expect(g19.text).toMatch(/case S-[0-9A-Z]{6}/);
    expect(g19.text).not.toContain('/appeals/new');
    expect(env.edge.purged.some((tags) => tags.includes(`l-${l.id}`) && tags.includes('lists'))).toBe(true);

    const shown = await page(lead, '/listings/patang-crm?done=suspended');
    expect(shown).toContain('Patang CRM is suspended. Its owners have an email.');
    expect(shown).toContain('Suspended by Neha Pillai: reviews of it were bought for the third time this year');

    const res = await buyer.get('/products/patang-crm/reviews');
    expect(res.status).toBe(200);
    const pub = await res.text();
    expect(pub).toContain('This listing is under review');
    expect(pub).toContain('noindex, follow');
    expect(pub).not.toContain('href="/products/patang-crm/write"');
    expect(pub).not.toContain('href="/go/');
    expect((await buyer.get('/products/patang-crm/write')).status).toBe(404);
    expect(await page(buyer, '/categories/crm')).not.toContain('href="/products/patang-crm/reviews"');
    expect(await page(buyer, '/search?q=patang')).not.toContain('href="/products/patang-crm/reviews"');
    expect(await page(buyer, '/sitemaps/products-1.xml')).not.toContain('/products/patang-crm/');
    expect((await buyer.get('/badge/patang-crm/whatsapp-follow-ups.svg')).status).toBe(404);
    expect(await page(lead, '/listings')).toContain('href="/listings/patang-crm"');

    expect((await setState(lead, 'patang-crm', { standing: 'suspended', reason: 'reviews of it were bought again' })).status).toBe(422);
    expect((await setState(lead, 'patang-crm', { standing: 'live', note: 'Appeal accepted' })).headers.get('location')).toBe('/listings/patang-crm?done=live');
    expect((await listing('patang-crm')).state).toBe('claimed');
    expect(await page(lead, '/listings/patang-crm')).toContain('Live again, by Neha Pillai: Appeal accepted');
    expect(await page(buyer, '/products/patang-crm/reviews')).toContain('href="/products/patang-crm/write"');
  });

  it('keeps the page of a product no longer sold, with its reviews and a way to alternatives', async () => {
    const reviewsBefore = await page(buyer, '/products/taara-crm/reviews');
    const title = /class="review-title">([^<]+)</.exec(reviewsBefore)![1]!;
    await setState(lead, 'taara-crm', { standing: 'discontinued', note: 'The company closed it in December.' });
    expect((await listing('taara-crm')).state).toBe('discontinued');
    const res = await buyer.get('/products/taara-crm/reviews');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('No longer sold');
    expect(html).toContain('href="/products/taara-crm/alternatives"');
    expect(html).toContain(title);
    expect(html).toContain('noindex, follow');
    expect((await buyer.get('/products/taara-crm/alternatives')).status).toBe(200);
    // Not an owner's business: nobody gets an email, and the team note stays on the desk.
    expect(env.mailer.sent.some((m) => m.text.includes('The company closed it in December.'))).toBe(false);
    expect(await page(lead, '/listings/taara-crm')).toContain('Marked no longer sold by Neha Pillai: The company closed it in December.');
  });

  it('refuses a change without the form token, and shows a reason as text', async () => {
    expect((await lead.post('/listings/meghdoot-crm/state', { standing: 'discontinued' }, { csrf: null })).status).toBe(403);
    expect((await listing('meghdoot-crm')).state).toBe('claimed');
    await setState(lead, 'meghdoot-crm', { standing: 'suspended', reason: 'its reviews came from <script>alert(1)</script> staff' });
    expect(await page(lead, '/listings/meghdoot-crm')).not.toContain('<script>alert(1)');
    expect(env.mailer.lastTo('arvind@meghdoot.example', 'G19')!.html).not.toContain('<script>alert(1)');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});

describe('needs', () => {
  const crmId = async () => (await env.deps.db.select().from(categories).where(eq(categories.slug, 'crm')))[0]!.id;
  const crmNeeds = async () => env.deps.db.select().from(needs).where(eq(needs.categoryId, await crmId())).orderBy(needs.sort, needs.name);

  it('opens for the Trust lead and admins only', async () => {
    expect((await mod.get('/needs')).status).toBe(403);
    expect((await admin.get('/needs?category=crm')).status).toBe(200);
    expect((await lead.get('/needs?category=no-such')).status).toBe(404);
  });

  it('shows each need with its address, answers and promises, and offers delete only when unused', async () => {
    const html = await page(lead, '/needs?category=crm');
    expect(html).toContain('/categories/crm/best-for/whatsapp-follow-ups');
    expect(html).not.toContain('aria-label="Delete WhatsApp follow-ups"');
    expect(html).toContain('aria-label="Move WhatsApp follow-ups up"');
  });

  it('adds, renames, moves and deletes a need, keeping its address', async () => {
    expect((await lead.post('/needs?category=crm', { name: 'ab', phrase: 'x' })).status).toBe(422);
    const taken = await lead.post('/needs?category=crm', { name: 'Works with Tally', phrase: 'teams that use Tally' });
    expect(await taken.text()).toContain('already has a need with that name');

    env.edge.purged.length = 0;
    expect((await lead.post('/needs?category=crm', { name: 'Works with Zoho Books', phrase: 'teams that use Zoho Books' })).headers.get('location')).toBe('/needs?category=crm&done=added');
    expect(env.edge.purged).toContainEqual([`c-${await crmId()}`, 'lists']);
    let list = await crmNeeds();
    const zoho = list.at(-1)!;
    expect(zoho).toMatchObject({ slug: 'works-with-zoho-books', name: 'Works with Zoho Books' });
    expect((await buyer.get('/categories/crm/best-for/works-with-zoho-books')).status).toBe(200);

    const edit = await page(lead, `/needs?category=crm&edit=${zoho.id}`);
    expect(edit).toContain('Edit Works with Zoho Books');
    await lead.post(`/needs/${zoho.id}/edit`, { name: 'Zoho Books sync', phrase: 'teams on Zoho Books' });
    expect((await crmNeeds()).find((n) => n.id === zoho.id)).toMatchObject({ name: 'Zoho Books sync', slug: 'works-with-zoho-books' });

    const above = list.at(-2)!;
    expect((await lead.post(`/needs/${zoho.id}/up`, {})).headers.get('location')).toBe('/needs?category=crm&done=moved');
    list = await crmNeeds();
    expect(list.findIndex((n) => n.id === zoho.id)).toBeLessThan(list.findIndex((n) => n.id === above.id));

    expect((await lead.post(`/needs/${zoho.id}/delete`, {})).headers.get('location')).toBe('/needs?category=crm&done=deleted');
    expect((await crmNeeds()).some((n) => n.id === zoho.id)).toBe(false);
    expect((await buyer.get('/categories/crm/best-for/works-with-zoho-books')).status).toBe(404);
  });

  it('keeps a need someone promised, and stops at 8', async () => {
    const promised = (await crmNeeds()).find((n) => n.slug === 'whatsapp-follow-ups')!;
    expect((await lead.post(`/needs/${promised.id}/delete`, {})).headers.get('location')).toBe('/needs?category=crm&done=used');
    expect((await crmNeeds()).some((n) => n.id === promised.id)).toBe(true);

    const room = 8 - (await crmNeeds()).length;
    for (let i = 0; i < room; i++) await lead.post('/needs?category=crm', { name: `Extra need ${i + 1}`, phrase: `extra need ${i + 1}` });
    expect(await crmNeeds()).toHaveLength(8);
    expect(await page(lead, '/needs?category=crm')).not.toContain('Add need');
    const full = await lead.post('/needs?category=crm', { name: 'One too many', phrase: 'one too many' });
    expect(full.status).toBe(422);
    expect(await full.text()).toContain('This category has 8 needs.');
    expect(await crmNeeds()).toHaveLength(8);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});
