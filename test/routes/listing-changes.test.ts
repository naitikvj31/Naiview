/** G13: a business asks to rename its product or move it to another category; the desk approves or refuses. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { forgetChangeAsker } from '../../src/modules/catalog';
import { categories, listingChanges, listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const OWNER = 'riya@patangcrm.example';
const ADMIN = 'asha@patangcrm.example';
const EDITOR = 'kunal@patangcrm.example';
const PAGE = '/business/listings/patang-crm/change';

let env: TestEnv;
let owner: Browser;
let admin: Browser;
let editor: Browser;
let desk: Browser;

const listing = async () => (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
const categoryId = async (slug: string) => (await env.deps.db.select({ id: categories.id }).from(categories).where(eq(categories.slug, slug)))[0]!.id;
const g13 = (to: string) => env.mailer.sent.filter((m) => m.to === to && m.kind === 'G13');
const drain = () => createEventBus().drainAll(env.deps);
const openChange = async () => (await env.deps.db.select().from(listingChanges).where(eq(listingChanges.status, 'open')))[0]!;
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const audits = async (action: string) => env.deps.db.select().from(auditLog).where(eq(auditLog.action, action));

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn(OWNER, 'business', 'Riya Kapoor');
  admin = new Browser(env);
  await admin.signIn(ADMIN, 'business', 'Asha Menon');
  editor = new Browser(env);
  await editor.signIn(EDITOR, 'business', 'Kunal Shah');
  const vendorId = (await listing()).vendorId!;
  await env.deps.db.insert(vendorMembers).values([
    { vendorId, userId: await idOf(ADMIN), role: 'admin', status: 'active' },
    { vendorId, userId: await idOf(EDITOR), role: 'editor', status: 'active' },
  ]);
  desk = await deskBrowser(env, 'farah', 'Farah Khan', 'trust_lead');
});
afterAll(() => env.close());

describe('listing name and category changes', () => {
  it('lets owners and admins ask, one request at a time, and shows it waiting', async () => {
    expect((await editor.get(PAGE)).status).toBe(404);
    expect(await (await editor.get('/business/listings/patang-crm/details')).text()).toContain('Our team checks these three, so they can’t be changed here.');
    const page = await (await owner.get(PAGE)).text();
    expect(page).toContain('Change the name or category');
    expect(page).toContain('Ask to change the name');
    expect(page).toContain('Moving clears your promises');

    const short = await owner.post(PAGE, { what: 'name', name: 'Patang One', reason: 'New name' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Say why in 20 to 300 characters.');
    const same = await owner.post(PAGE, { what: 'name', name: 'Patang CRM', reason: 'We want the same name, as a test of the rules.' });
    expect(await same.text()).toContain('That’s its name now.');

    const sent = await owner.post(PAGE, { what: 'name', name: 'Patang One', reason: 'We renamed the product in March; see patangcrm.example/news for the launch.' });
    expect(sent.status).toBe(303);
    expect(sent.headers.get('location')).toBe(`${PAGE}?done=sent`);
    const waiting = await (await owner.get(`${PAGE}?done=sent`)).text();
    expect(waiting).toContain('Sent. We’ll email you when our team decides.');
    expect(waiting).toContain('Name from Patang CRM to Patang One');
    expect(waiting).not.toContain('Ask to change the category');

    // A second request waits for the first.
    const second = await admin.post(PAGE, { what: 'category', category: await categoryId('accounting'), reason: 'Most of our customers use it for GST invoices now.' });
    expect(second.status).toBe(409);
    expect(await second.text()).toContain('Name from Patang CRM to Patang One');
    expect(await (await editor.get('/business/listings/patang-crm/details')).text()).toContain('Our team is checking a request to change the name from Patang CRM to Patang One.');
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain('See the request');
    expect(await audits('listing.change_asked')).toHaveLength(1);
  });

  it('keeps the desk queue to the catalog team', async () => {
    const mod = await deskBrowser(env, 'mohan', 'Mohan Das', 'moderator');
    expect((await mod.get('/listing-changes')).status).toBe(403);
    const list = await (await desk.get('/listing-changes')).text();
    expect(list).toContain('Name: Patang CRM to Patang One');
    expect(list).toMatch(/Listing changes<\/span>\s*<span[^>]*>1</);
  });

  it('approves a new name: same address, new name on the page, and an email to the person who asked', async () => {
    const id = (await openChange()).id;
    const detail = await (await desk.get(`/listing-changes/${id}`)).text();
    expect(detail).toContain('We renamed the product in March');
    expect(detail).toContain('The web address stays the same');
    const res = await desk.post(`/listing-changes/${id}/approve`, {});
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/listing-changes?done=approved');
    await drain();
    const l = await listing();
    expect(l.name).toBe('Patang One');
    expect(l.slug).toBe('patang-crm');
    expect(await (await new Browser(env).get('/products/patang-crm/reviews')).text()).toContain('Patang One');
    const [mail] = g13(OWNER);
    expect(mail!.subject).toBe('Your change to Patang One is live');
    expect(mail!.text).toContain('we changed the name of your product from Patang CRM to Patang One');
    expect(mail!.text).toContain('Its web address stays the same, so links to it keep working.');
    expect(await (await owner.get(PAGE)).text()).toContain('we changed the name from Patang CRM to Patang One.');
    expect(await audits('listing.change_decided')).toHaveLength(1);
    // Decided once: the request is gone from the queue.
    expect((await desk.post(`/listing-changes/${id}/approve`, {})).status).toBe(404);
  });

  it('refuses a move with the reason, then moves the product and clears its promises when asked again', async () => {
    const accounting = await categoryId('accounting');
    expect((await admin.post(PAGE, { what: 'category', category: accounting, reason: 'Most of our customers use it for GST invoices now.' })).status).toBe(303);
    const first = (await openChange()).id;
    const tooShort = await desk.post(`/listing-changes/${first}/refuse`, { answer: 'No.' });
    expect(tooShort.status).toBe(422);
    env.clock.advance(60_000);
    expect((await desk.post(`/listing-changes/${first}/refuse`, { answer: 'because most of its reviews are about sales pipelines.' })).status).toBe(303);
    await drain();
    const [no] = g13(ADMIN);
    expect(no!.subject).toBe('We can’t change the category of Patang One');
    expect(no!.text).toContain('from CRM software to Accounting software, because most of its reviews are about sales pipelines.');
    expect((await listing()).primaryCategoryId).toBe(await categoryId('crm'));
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain('we didn’t change the category from CRM software to Accounting software');

    env.clock.advance(60_000);
    expect((await admin.post(PAGE, { what: 'category', category: accounting, reason: 'Our new invoicing tools are now most of what customers use.' })).status).toBe(303);
    expect((await desk.post(`/listing-changes/${(await openChange()).id}/approve`, {})).status).toBe(303);
    await drain();
    const l = await listing();
    expect(l.primaryCategoryId).toBe(accounting);
    expect(l.promises).toEqual([]);
    const yes = g13(ADMIN)[1]!;
    expect(yes.subject).toBe('Your change to Patang One is live');
    expect(yes.text).toContain('we changed the category of Patang One from CRM software to Accounting software');
    expect(yes.text).toContain('make yours again for the new one');
    const visitor = new Browser(env);
    expect(await (await visitor.get('/categories/accounting')).text()).toContain('Patang One');
    expect(await (await visitor.get('/categories/crm')).text()).not.toContain('Patang One');
  });

  it('only refuses a request for a listing that is no longer claimed', async () => {
    // Three tries a day per listing; this one is the next day's first. Desk sign-ins don't last a day.
    env.clock.advance(86_400_000);
    const desk = await deskBrowser(env, 'tara', 'Tara Menon', 'trust_lead');
    expect((await owner.post(PAGE, { what: 'name', name: 'Patang Two', reason: 'Another rename, to test what the desk can do.' })).status).toBe(303);
    const id = (await openChange()).id;
    await env.deps.db.update(listings).set({ state: 'suspended' }).where(eq(listings.slug, 'patang-crm'));
    const detail = await (await desk.get(`/listing-changes/${id}`)).text();
    expect(detail).toContain('The listing is suspended now, so the change can only be refused.');
    expect(detail).not.toContain('Approve the change');
    expect((await desk.post(`/listing-changes/${id}/approve`, {})).status).toBe(422);
    expect((await listing()).name).toBe('Patang One');
    await env.deps.db.update(listings).set({ state: 'claimed' }).where(eq(listings.slug, 'patang-crm'));
    expect((await desk.post(`/listing-changes/${id}/refuse`, { answer: 'it was only a test of the rules' })).status).toBe(303);
  });

  it('keeps requests when the account goes, without the person', async () => {
    expect(await forgetChangeAsker(env.deps.db, await idOf(OWNER))).toBe(2);
    const rows = await env.deps.db.select().from(listingChanges).where(and(eq(listingChanges.listingId, (await listing()).id), eq(listingChanges.what, 'name')));
    expect(rows.map((r) => r.askedBy)).toEqual([null, null]);
  });
});
