/**
 * Requests to a business (B04, H01, H03): a signed-in buyer asks for a demo or a pricing call; only the business's
 * owners and admins see who asked; the buyer can withdraw, and the details go after a year or with the account.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { eraseLeadsOf, leadsExport } from '../../src/modules/commerce';
import { leads } from '../../src/modules/commerce/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { listings } from '../../src/modules/catalog/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const OWNER = 'riya@patangcrm.example';
let env: TestEnv;
let people = 0;

beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const ask = { kind: 'demo', company: 'Lotus Prints', phone: '+91 98200 12345', message: 'How the WhatsApp inbox works for 6 people.', consent: 'yes' };

async function buyer(name = 'Kavya Raman') {
  const b = new Browser(env);
  const email = `buyer${++people}@buyers${people}.example`;
  await b.signIn(email, 'member', name);
  const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.displayName, name));
  return { b, email, id: u!.id };
}

async function owner() {
  const b = new Browser(env);
  await b.signIn(OWNER, 'business');
  return b;
}

const rowOf = async (publicId: string) => (await env.deps.db.select().from(leads).where(eq(leads.publicId, publicId)))[0]!;

describe('asking a business for a demo', () => {
  let kavya: Awaited<ReturnType<typeof buyer>>;
  let publicId: string;

  beforeAll(async () => {
    kavya = await buyer();
  });

  it('shows Ask for a demo only on a claimed page that takes requests', async () => {
    expect(await (await new Browser(env).get('/products/patang-crm/reviews')).text()).toContain('href="/products/patang-crm/demo"');
    expect(await (await new Browser(env).get('/products/neev-crm/reviews')).text()).not.toContain('/demo"');
    const unclaimed = await (await kavya.b.get('/products/neev-crm/demo')).text();
    expect(unclaimed).toContain('hasn’t claimed this page, so nobody would get your request');
  });

  it('asks a signed-out visitor to sign in first', async () => {
    const res = await new Browser(env).get('/products/patang-crm/demo');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/signin/);
  });

  it('shows what the business gets, and needs the box ticked and a real phone number', async () => {
    const page = await (await kavya.b.get('/products/patang-crm/demo')).text();
    expect(page).toContain('Ask Patang Labs for a demo');
    expect(page).toContain(kavya.email);
    expect(page).toContain('noindex');
    const res = await kavya.b.post('/products/patang-crm/demo', { ...ask, consent: '', phone: '12ab' });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Tick the box to share your details with them');
    expect(html).toContain('Enter a phone number with 7 to 15 digits');
    expect(await env.deps.db.select().from(leads)).toEqual([]);
  });

  it('sends the request: encrypted, H01 to the owner, H03 to the buyer', async () => {
    const res = await kavya.b.post('/products/patang-crm/demo', ask);
    expect(res.status).toBe(303);
    publicId = new URL(res.headers.get('location')!, 'http://x').searchParams.get('sent')!;
    const row = await rowOf(publicId);
    expect(row.status).toBe('new');
    expect(row.detailsEnc).not.toContain(kavya.email);
    expect(row.detailsEnc).not.toContain('Lotus');
    await deliver();
    const h01 = env.mailer.lastTo(OWNER, 'H01');
    expect(h01?.subject).toBe('New request for Patang CRM: product demo');
    expect(h01?.text).toContain('Kavya Raman asked for a product demo of Patang CRM');
    expect(h01?.text).toContain(`/business/listings/patang-crm/leads/${publicId}`);
    expect(h01?.text).not.toContain(kavya.email);
    const h03 = env.mailer.lastTo(kavya.email, 'H03');
    expect(h03?.subject).toBe('Patang Labs has your request about Patang CRM');
    const mine = await (await kavya.b.get(`/account/requests?sent=${publicId}`)).text();
    expect(mine).toContain('Request sent. Patang Labs has it, and we emailed you a copy.');
    expect(mine).toContain('Sent');
  });

  it('doesn’t take a second request to the same business within 30 days', async () => {
    const again = await kavya.b.get('/products/patang-crm/demo');
    expect(await again.text()).toContain('You already asked Patang Labs');
    const res = await kavya.b.post('/products/patang-crm/demo', ask);
    expect(await res.text()).toContain('You already asked Patang Labs');
    expect((await env.deps.db.select().from(leads).where(eq(leads.buyerId, kavya.id))).length).toBe(1);
  });

  it('shows the owner who asked, and the buyer only whether they replied', async () => {
    const riya = await owner();
    const list = await (await riya.get('/business/listings/patang-crm/leads')).text();
    expect(list).toContain('Kavya Raman');
    expect(list).toContain('Lotus Prints');
    const detail = await (await riya.get(`/business/listings/patang-crm/leads/${publicId}`)).text();
    expect(detail).toContain(`mailto:${kavya.email}`);
    expect(detail).toContain('tel:+919820012345');
    expect(detail).toContain('How the WhatsApp inbox works for 6 people.');
    const saved = await riya.post(`/business/listings/patang-crm/leads/${publicId}/status`, { status: 'qualified' });
    expect(saved.status).toBe(303);
    expect((await rowOf(publicId)).status).toBe('qualified');
    expect((await riya.post(`/business/listings/patang-crm/leads/${publicId}/status`, { status: 'withdrawn' })).status).toBe(404);
    const mine = await (await kavya.b.get('/account/requests')).text();
    expect(mine).toContain('Replied');
    expect(mine).not.toContain('Qualified');
    // The owner can't ask their own business.
    expect(await (await riya.get('/products/patang-crm/demo')).text()).toContain('This is your business’s page');
  });

  it('shows an editor only what is theirs, and an analyst counts only', async () => {
    const dev = new Browser(env);
    await dev.signIn('dev@patangcrm.example', 'business', 'Dev Mehta');
    const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.displayName, 'Dev Mehta'));
    const [l] = await env.deps.db.select({ vendorId: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm'));
    await env.deps.db.insert(vendorMembers).values({ vendorId: l!.vendorId!, userId: u!.id, role: 'editor', status: 'active' }).onConflictDoUpdate({ target: [vendorMembers.vendorId, vendorMembers.userId], set: { role: 'editor', status: 'active' } });
    const page = await (await dev.get('/business/listings/patang-crm/leads')).text();
    expect(page).toContain('You see the requests given to you');
    expect(page).not.toContain('Kavya Raman');
    expect((await dev.get(`/business/listings/patang-crm/leads/${publicId}`)).status).toBe(404);
    expect((await dev.post('/business/listings/patang-crm/leads/pause', { paused: 'yes' })).status).toBe(404);
    await env.deps.db.update(vendorMembers).set({ role: 'analyst' }).where(eq(vendorMembers.userId, u!.id));
    const counts = await (await dev.get('/business/listings/patang-crm/leads')).text();
    expect(counts).toContain('Your role shows counts');
    expect(counts).not.toContain('Kavya Raman');
  });

  it('stops and restarts requests, and the product page follows', async () => {
    const riya = await owner();
    expect((await riya.post('/business/listings/patang-crm/leads/pause', { paused: 'yes' })).headers.get('location')).toBe('/business/listings/patang-crm/leads?done=paused');
    await deliver();
    expect(await (await new Browser(env).get('/products/patang-crm/reviews')).text()).not.toContain('/products/patang-crm/demo');
    const other = await buyer('Mohan Das');
    expect(await (await other.b.get('/products/patang-crm/demo')).text()).toContain('isn’t taking requests on NaiView right now');
    expect((await other.b.post('/products/patang-crm/demo', ask)).status).toBe(200);
    await riya.post('/business/listings/patang-crm/leads/pause', { paused: 'no' });
    await deliver();
    expect(await (await new Browser(env).get('/products/patang-crm/reviews')).text()).toContain('/products/patang-crm/demo');
  });

  it('withdrawing deletes the details at once; the business keeps only that it came', async () => {
    const res = await kavya.b.post(`/account/requests/${publicId}/withdraw`, {});
    expect(res.headers.get('location')).toBe('/account/requests?withdrawn=1');
    const row = await rowOf(publicId);
    expect(row.status).toBe('withdrawn');
    expect(row.detailsEnc).toBeNull();
    const riya = await owner();
    expect(await (await riya.get('/business/listings/patang-crm/leads')).text()).toContain('Withdrawn by the buyer');
    expect(await (await riya.get(`/business/listings/patang-crm/leads/${publicId}`)).text()).toContain('their details are deleted');
    expect((await riya.post(`/business/listings/patang-crm/leads/${publicId}/status`, { status: 'won' })).status).toBe(404);
    expect((await kavya.b.post(`/account/requests/${publicId}/withdraw`, {})).status).toBe(404);
  });

  it('limits a buyer to 5 requests a day', async () => {
    const asha = await buyer('Asha Pillai');
    for (let i = 0; i < 5; i++) {
      const res = await asha.b.post('/products/meghdoot-crm/demo', ask);
      expect(res.status).toBe(303);
      const id = new URL(res.headers.get('location')!, 'http://x').searchParams.get('sent')!;
      await asha.b.post(`/account/requests/${id}/withdraw`, {});
    }
    expect((await asha.b.post('/products/meghdoot-crm/demo', ask)).status).toBe(429);
  });

  it('wipes details after a year, exports them, and erases them with the account', async () => {
    const neha = await buyer('Neha Joshi');
    await neha.b.post('/products/saral-books/demo', { ...ask, kind: 'pricing' });
    const [mine] = await leadsExport(env.deps, neha.id);
    expect(mine).toMatchObject({ product: 'Saral Books', kind: 'Pricing call', status: 'new', details: { name: 'Neha Joshi', email: neha.email } });
    await env.deps.db.transaction((tx) => eraseLeadsOf(tx, neha.id, env.clock.now));
    expect(await leadsExport(env.deps, neha.id)).toEqual([]);
    const left = (await env.deps.db.select().from(leads).where(eq(leads.listingId, (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, 'saral-books')))[0]!.id)))[0]!;
    expect(left.buyerId).toBeNull();
    expect(left.detailsEnc).toBeNull();

    const ravi = await buyer('Ravi Kumar');
    await ravi.b.post('/products/saral-books/demo', ask);
    env.clock.advance(366 * DAY);
    expect((await runHousekeeping(env.deps)).leadDetails).toBe(1);
    expect((await leadsExport(env.deps, ravi.id))[0]!.details).toBeNull();
  });
});
