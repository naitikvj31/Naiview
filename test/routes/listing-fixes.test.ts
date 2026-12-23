/** Suggested fixes (K06, G11, G12): a buyer flags a wrong fact, the business fixes or answers, the desk checks the source. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listingFixes, listings } from '../../src/modules/catalog/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const SUGGEST = '/account/suggestions';
const OWNER = 'riya@patangcrm.example';
const SOURCE = 'https://patangcrm.example/pricing';
let env: TestEnv;
let buyer: Browser;
let owner: Browser;
let ref = '';

const fixOf = async (r: string) => (await env.deps.db.select().from(listingFixes).where(eq(listingFixes.ref, r)))[0]!;

beforeAll(async () => {
  env = await makeEnv();
  buyer = new Browser(env);
  await buyer.signIn('kavya@ankurtextiles.example', 'member', 'Kavya Nair');
  owner = new Browser(env);
  await owner.signIn(OWNER, 'business');
});
afterAll(() => env.close());

describe('a buyer suggests a fix', () => {
  it('opens the form from the product page with the product chosen', async () => {
    const product = await (await buyer.get('/products/patang-crm/reviews')).text();
    expect(product).toContain(`href="${SUGGEST}?fix=patang-crm#fix"`);
    const html = await (await buyer.get(`${SUGGEST}?fix=patang-crm`)).text();
    expect(html).toContain('Suggest a fix to a listing');
    expect(html).toContain('<option value="patang-crm" selected');
    expect(html).toContain('action="/account/suggestions/fix"');
  });

  it('checks every field and says what is wrong', async () => {
    const res = await buyer.post(`${SUGGEST}/fix`, { product: 'patang-crm', field: 'price', value: 'cheap', source: 'patangcrm.example/pricing' });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Enter the price in US dollars, like 6 or 6.50.');
    expect(html).toContain('Paste the link where you saw it, starting with https://');
    const none = await (await buyer.post(`${SUGGEST}/fix`, { product: 'no-such-product', field: 'odd', value: 'x', source: SOURCE })).text();
    expect(none).toContain('Choose the product.');
    expect(none).toContain('Choose what is wrong.');
  });

  it('sends it to the business with 7 days to answer, and takes one per part of the page', async () => {
    const res = await buyer.post(`${SUGGEST}/fix`, { product: 'patang-crm', field: 'price', value: '15', source: SOURCE });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${SUGGEST}?done=fix`);
    expect(await (await buyer.get(`${SUGGEST}?done=fix`)).text()).toContain('Sent. The business has 7 days to fix it; then we check your source.');
    const [row] = await env.deps.db.select().from(listingFixes);
    ref = row!.ref;
    expect(row!.suggested).toBe('$15');
    expect(row!.dueAt.getTime() - row!.createdAt.getTime()).toBe(7 * 86_400_000);
    const mail = env.mailer.lastTo(OWNER, 'G11');
    expect(mail?.text).toContain('patangcrm.example/pricing');
    expect(mail?.text).toContain(`/business/listings/patang-crm/fixes/${ref}`);
    expect(mail?.text).not.toContain('Kavya');
    const again = await buyer.post(`${SUGGEST}/fix`, { product: 'patang-crm', field: 'price', value: '16', source: SOURCE });
    expect(again.status).toBe(422);
    expect(await again.text()).toContain('You already sent a fix for this part of the page.');
  });

  it('goes straight to the desk when nobody has claimed the listing', async () => {
    const [free] = await env.deps.db.select().from(listings).where(eq(listings.state, 'unclaimed')).limit(1);
    const res = await buyer.post(`${SUGGEST}/fix`, { product: free!.slug, field: 'company', value: 'Founded in 2015', source: 'https://example.com/about' });
    expect(res.headers.get('location')).toBe(`${SUGGEST}?done=fix-desk`);
    const [row] = await env.deps.db.select().from(listingFixes).where(eq(listingFixes.listingId, free!.id));
    expect(row!.dueAt.getTime()).toBe(row!.createdAt.getTime());
  });
});

describe('the business answers', () => {
  const page = () => `/business/listings/patang-crm/fixes/${ref}`;

  it('shows it on the dashboard and its own page, never naming the buyer, and only to the team', async () => {
    const dash = await (await owner.get('/business/listings/patang-crm')).text();
    expect(dash).toContain('1 buyer says a fact on your page is wrong');
    expect(dash).toContain('href="/business/listings/patang-crm/fixes"');
    expect(await (await owner.get('/business/listings/patang-crm/fixes')).text()).toContain(`href="${page()}"`);
    const html = await (await owner.get(page())).text();
    expect(html).toContain('A buyer suggested a fix');
    expect(html).toContain('$15');
    expect(html).not.toContain('Kavya');
    const other = new Browser(env);
    await other.signIn('arvind@meghdoot.example', 'business');
    expect((await other.get(page())).status).toBe(404);
    expect((await buyer.get(page())).status).toBe(404);
  });

  it('needs a reason to say it is right, then sends it to the desk', async () => {
    const short = await owner.post(`${page()}/kept`, { answer: 'It is right.' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Say why it’s right in 20 to 300 characters.');
    const res = await owner.post(`${page()}/kept`, { answer: 'The $15 plan is our yearly price; monthly is still $12 per user.' });
    expect(res.status).toBe(303);
    expect((await fixOf(ref)).status).toBe('kept');
    expect(await (await owner.get(`${page()}?done=kept`)).text()).toContain('Sent. The desk checks the buyer’s source against your reason.');
    expect((await owner.post(`${page()}/fixed`, {})).status).toBe(409);
  });
});

describe('the desk checks the source', () => {
  it('lists what waits, for trust leads and admins only', async () => {
    const lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
    const list = await (await lead.get('/listing-fixes')).text();
    expect(list).toContain('Listing fixes');
    expect(list).toContain(`href="/listing-fixes/${ref}"`);
    expect(list).toContain('Business says it’s right');
    expect(await (await lead.get('/my-work')).text()).toContain(`Listing fix ${ref} for Patang CRM`);
    const mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
    expect((await mod.get('/listing-fixes')).status).toBe(403);
    const html = await (await lead.get(`/listing-fixes/${ref}`)).text();
    expect(html).toContain('The source is on the business’s own website.');
    expect(html).toContain('our yearly price');
  });

  it('puts a checked note on the product page and emails the business, until it updates its details', async () => {
    const lead = await deskBrowser(env, 'neha2', 'Neha Rao', 'trust_lead');
    const empty = await lead.post(`/listing-fixes/${ref}/right`, { note: '' });
    expect(empty.status).toBe(422);
    const res = await lead.post(`/listing-fixes/${ref}/right`, { note: 'Price: from $15 per user a month' });
    expect(res.status).toBe(303);
    expect((await fixOf(ref)).status).toBe('changed');
    expect((await lead.get(`/listing-fixes/${ref}`)).status).toBe(404);
    const product = await (await new Browser(env).get('/products/patang-crm/reviews')).text();
    expect(product).toContain('Checked by NaiView');
    expect(product).toContain('Price: from $15 per user a month');
    const mail = env.mailer.lastTo(OWNER, 'G12');
    expect(mail?.text).toContain('the buyer was right');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();

    const details = await (await owner.get('/business/listings/patang-crm/details')).text();
    const v = /name="v" value="(\d+)"/.exec(details)![1]!;
    const saved = await owner.post('/business/listings/patang-crm/details', [
      ['v', v], ['tagline', 'CRM for Indian sales teams that live on WhatsApp.'],
      ['plan_name', 'Starter'], ['plan_price', '15'], ['plan_unit', 'per user / month'], ['plan_best', 'Small teams'], ['plan_trial', '14'],
      ['features', 'Lead tracking'], ['integrations', ''], ['founded', '2018'], ['team', '51-200'], ['languages', 'English'], ['support', ''], ['colour', 'teal'], ['op', 'save'],
    ]);
    expect(saved.status).toBe(303);
    const after = await (await new Browser(env).get('/products/patang-crm/reviews')).text();
    expect(after).not.toContain('Checked by NaiView');
    const rows = await env.deps.db.select().from(listingFixes).where(and(eq(listingFixes.ref, ref), eq(listingFixes.noteShown, false)));
    expect(rows).toHaveLength(1);
  });

  it('closes a suggestion with no change when the page was right', async () => {
    const [free] = await env.deps.db.select().from(listingFixes).where(eq(listingFixes.field, 'company'));
    const lead = await deskBrowser(env, 'neha3', 'Neha Das', 'trust_lead');
    expect((await lead.post(`/listing-fixes/${free!.ref}/page`, {})).status).toBe(303);
    expect((await fixOf(free!.ref)).status).toBe('right');
    expect(await (await lead.get('/listing-fixes?done=page')).text()).toContain('Nothing to check.');
  });
});
