/** The sales desk (N01 to N03): the pipeline, contacts as personal data, proposals and who approves them, and what sales never touches. */
import { and, eq, sql } from 'drizzle-orm';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { salesContacts, salesDoNotContact, salesLeads, salesNotes, salesProposals } from '../../src/modules/sales/tables';
import type { StaffRole } from '../../src/modules/staff';
import { staffMembers } from '../../src/modules/staff/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const NEVER = 'What this plan never buys: ratings, review removals, badges or faster moderation.';
let env: TestEnv;
let seller: Browser;
let other: Browser;
let manager: Browser;
let admin: Browser;
let trust: Browser;

beforeAll(async () => {
  env = await makeEnv();
  [seller, other, manager, admin, trust] = (await Promise.all(
    ([['ishaan', 'Ishaan Rao', 'sales'], ['juhi', 'Juhi Sen', 'sales'], ['maya', 'Maya Nair', 'sales_manager'], ['arjun', 'Arjun Das', 'admin'], ['neha', 'Neha Pillai', 'trust_lead']] as [string, string, StaffRole][]).map(([u, n, r]) => deskBrowser(env, u, n, r)),
  )) as [Browser, Browser, Browser, Browser, Browser];
});
afterAll(() => env.close());

const page = async (b: Browser, path: string, status = 200) => {
  const res = await b.get(path);
  expect(res.status, path).toBe(status);
  return res.text();
};
const db = () => env.deps.db;
const leadOf = async (ref: string) => (await db().select().from(salesLeads).where(eq(salesLeads.ref, ref)))[0]!;
const contactsOf = async (ref: string) => db().select().from(salesContacts).where(eq(salesContacts.leadId, (await leadOf(ref)).id));
const proposalOf = async (ref: string) => (await db().select().from(salesProposals).where(eq(salesProposals.ref, ref)))[0]!;
const memberId = async (name: string) => (await db().select().from(staffMembers).where(eq(staffMembers.name, name)))[0]!.id;
const actions = async (ref: string) => (await db().select().from(auditLog).where(eq(auditLog.target, `sales_lead:${ref}`))).map((a) => a.action);

let n = 0;
async function newLead(b: Browser, company = `Lead ${++n}`, website = `lead${n}.example`): Promise<string> {
  const res = await b.post('/sales/new', { company, website, value: '600' });
  expect(res.status, company).toBe(303);
  return /leads\/(SL-[0-9A-Z]{6})\?/.exec(res.headers.get('location')!)![1]!;
}
const PERSON = { name: 'Nikhil Joshi', job: 'Head of sales', email: '', phone: '', source: 'wrote', reason: 'asked', emailConsent: 'wrote', phoneConsent: '' };
const addPerson = (b: Browser, ref: string, over: Partial<typeof PERSON>) => b.post(`/sales/leads/${ref}/contacts`, { ...PERSON, ...over });
const OFFER = { plan: 'growth', cycle: 'monthly', products: '5', discount: '0' };

/** A lead with one person who agreed to emails, and an offer to them. */
async function offered(b: Browser, over: Partial<typeof OFFER> = {}) {
  const lead = await newLead(b);
  const email = `buyer@${(await leadOf(lead)).domain}`;
  expect((await addPerson(b, lead, { email })).status).toBe(303);
  const [contact] = await contactsOf(lead);
  const res = await b.post(`/sales/leads/${lead}/proposals`, { ...OFFER, ...over, contact: contact!.id });
  expect(res.status).toBe(303);
  return { lead, email, contact: contact!, ref: /proposals\/(PP-[0-9A-Z]{6})\?/.exec(res.headers.get('location')!)![1]! };
}
const act = (b: Browser, ref: string, what: string) => b.post(`/sales/proposals/${ref}/${what}`, {});
const linkIn = (email: string) => /\/proposals\/PP-[0-9A-Z]{6}\.[0-9a-f]{32}/.exec(env.mailer.lastTo(email, 'H17')!.text)![0];

describe('the pipeline', () => {
  it('adds a lead, and one business is worked once', async () => {
    const bad = await seller.post('/sales/new', { company: 'B', website: 'not a site', value: 'lots' });
    expect(bad.status).toBe(422);
    const ref = await newLead(seller, 'Kite Desk', 'https://www.kitedesk.example/pricing');
    expect(await leadOf(ref)).toMatchObject({ domain: 'kitedesk.example', stage: 'new', valueCents: 60_000, ownerId: await memberId('Ishaan Rao') });
    const twice = await other.post('/sales/new', { company: 'Kite', website: 'kitedesk.example', value: '' });
    expect(twice.status).toBe(422);
    expect(await twice.text()).toContain(`href="/sales/leads/${ref}"`);
  });

  it('keeps a next step with its day, and moves stages with a reason for lost', async () => {
    const ref = await newLead(seller);
    const at = `/sales/leads/${ref}`;
    expect((await seller.post(`${at}/plan`, { value: '1000', next: 'Call them', nextOn: '' })).status).toBe(422);
    expect((await seller.post(`${at}/plan`, { value: '1000', next: 'Call them', nextOn: '2026-12-15' })).status).toBe(303);
    expect(await page(seller, '/sales?next=late')).toContain('Late, was 15 Dec 2026');
    expect((await seller.post(`${at}/stage`, { stage: 'lost', lost: '' })).status).toBe(422);
    const early = await seller.post(`${at}/stage`, { stage: 'proposal_sent' });
    expect(await early.text()).toContain('Send a proposal first.');
    expect((await seller.post(`${at}/stage`, { stage: 'demo_booked' })).status).toBe(303);
    expect((await seller.post(`${at}/stage`, { stage: 'lost', lost: 'price' })).status).toBe(303);
    expect(await leadOf(ref)).toMatchObject({ stage: 'lost', lostReason: 'price', next: null, closedAt: env.clock.now });
    expect(await page(seller, at)).toContain('moved it from Demo booked to Lost: the price');
    await expect(db().update(salesLeads).set({ lostReason: null }).where(eq(salesLeads.ref, ref))).rejects.toThrow();
  });

  it('won’t reopen a lead while another works the same website', async () => {
    const ref = await newLead(seller, 'Twice Labs', 'twice.example');
    await seller.post(`/sales/leads/${ref}/stage`, { stage: 'lost', lost: 'timing' });
    await newLead(other, 'Twice Labs', 'twice.example');
    const res = await seller.post(`/sales/leads/${ref}/stage`, { stage: 'new' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Another open lead has this website.');
  });

  it('filters by stage, owner, next step and name', async () => {
    const mine = await newLead(seller, 'Filter Mango', 'mango.example');
    const theirs = await newLead(other, 'Filter Papaya', 'papaya.example');
    await other.post(`/sales/leads/${theirs}/stage`, { stage: 'contacted' });
    const has = async (q: string) => {
      const text = await page(seller, `/sales?${q}`);
      return [text.includes(mine), text.includes(theirs)];
    };
    expect(await has('q=filter')).toEqual([true, true]);
    expect(await has('q=papaya')).toEqual([false, true]);
    expect(await has('q=%25')).toEqual([false, false]);
    expect(await has('q=filter&stage=contacted')).toEqual([false, true]);
    expect(await has('q=filter&owner=me')).toEqual([true, false]);
    expect(await has('q=filter&next=none')).toEqual([true, true]);
    expect(await has('q=filter&stage=won')).toEqual([false, false]);
  });

  it('has a target only a manager sets, with progress from leads won this month', async () => {
    expect((await seller.post('/sales/target', { target: '5000' })).status).toBe(403);
    expect((await manager.post('/sales/target', { target: 'many' })).status).toBe(422);
    expect((await manager.post('/sales/target', { target: '$6,000' })).status).toBe(303);
    const ref = await newLead(seller);
    await seller.post(`/sales/leads/${ref}/stage`, { stage: 'won' });
    const text = await page(seller, '/sales');
    expect(text).toContain('New MRR this month</span><span class="n">$600</span><span class="l">Target $6,000 · 11 days left');
    expect(text).not.toContain('Save target');
    const theirs = await page(manager, '/sales');
    expect(theirs).toContain('Target for Dec 2026');
    expect(theirs).toMatch(/<strong>\$600<\/strong> a month won of \$6,000, 10%/);
    expect(theirs).toMatch(/Win rate, 90 days<\/span><span class="n">\d+%/);
  });

  it('lets only the owner and managers change a lead or read its people and notes', async () => {
    const ref = await newLead(seller);
    await addPerson(seller, ref, { name: 'Leela Private', email: 'leela@private.example' });
    await seller.post(`/sales/leads/${ref}/notes`, { note: 'They run two offices.' });
    const at = `/sales/leads/${ref}`;
    const seen = await page(other, at);
    expect(seen).not.toContain('Leela');
    expect(seen).not.toContain('two offices');
    const [c] = await contactsOf(ref);
    for (const [path, form] of [['/plan', { value: '1', next: '', nextOn: '' }], ['/stage', { stage: 'won' }], ['/notes', { note: 'Mine now' }], ['/contacts', { ...PERSON, email: 'x@y.example' }], [`/contacts/${c!.id}/show`, {}], [`/contacts/${c!.id}/delete`, {}], [`/contacts/${c!.id}/stop`, {}], [`/contacts/${c!.id}/consent`, {}], ['/proposals', { ...OFFER, contact: c!.id }]] as [string, Record<string, string>][]) {
      expect((await other.post(`${at}${path}`, form)).status, path).toBe(404);
    }
    expect((await other.post(`${at}/owner`, { owner: await memberId('Juhi Sen') })).status).toBe(403);
    expect(await page(manager, at)).toContain('two offices');
    expect((await manager.post(`${at}/owner`, { owner: await memberId('Arjun Das') })).status).toBe(422);
    expect((await manager.post(`${at}/owner`, { owner: await memberId('Juhi Sen') })).status).toBe(303);
    expect(await page(other, at)).toContain('two offices');
    expect((await seller.post(`${at}/notes`, { note: 'Still mine?' })).status).toBe(404);
  });

  it('says why now from public facts only', async () => {
    const [listing] = await db().select().from(listings).where(and(eq(listings.state, 'claimed'))).limit(1);
    const ref = await newLead(seller, listing!.name, listing!.websiteDomain!);
    const text = await page(seller, `/sales/leads/${ref}`);
    const why = text.slice(text.indexOf('Why now</h2>'), text.indexOf('Contacts</h2>'));
    expect(why).toContain(`/products/${listing!.slug}`);
    expect(why).toMatch(/reviews?\)|No reviews yet|not enough for a rating yet/);
    expect(why).toContain('Someone runs this page.');
    expect(why).not.toMatch(/risk|pending|report|queue/i);
  });
});

describe('contacts are personal data', () => {
  it('needs a source and a reason, and is stored encrypted and shown in part', async () => {
    const ref = await newLead(seller);
    const bare = await addPerson(seller, ref, { email: 'priya@bright.example', source: '', reason: '' });
    expect(bare.status).toBe(422);
    const text = await bare.text();
    expect(text).toContain('Choose where the contact came from.');
    expect(text).toContain('Choose why we need to hold it.');
    expect(await (await addPerson(seller, ref, { email: 'priya@bright.example', phoneConsent: 'said' })).text()).toContain('There is no phone number to agree to.');

    expect((await addPerson(seller, ref, { name: 'Priya Kapoor', email: 'Priya@Bright.example', phone: '+91 98765 43210', phoneConsent: 'said' })).status).toBe(303);
    const [row] = await contactsOf(ref);
    expect(JSON.stringify(row)).not.toMatch(/priya|kapoor|98765|bright/i);
    expect(row).toMatchObject({ source: 'wrote', reason: 'asked', emailConsent: 'wrote', phoneConsent: 'said' });
    const seen = await page(seller, `/sales/leads/${ref}`);
    expect(seen).not.toContain('priya@bright.example');
    expect(seen).not.toContain('9876543210');
    const shown = await (await seller.post(`/sales/leads/${ref}/contacts/${row!.id}/show`, {})).text();
    expect(shown).toContain('priya@bright.example');
    expect(shown).toContain('+919876543210');
    expect(await actions(ref)).toContain('sales.contact_shown');
    // Nothing personal in the log, which keeps entries for good.
    expect(JSON.stringify(await db().select().from(auditLog).where(eq(auditLog.target, `sales_lead:${ref}`)))).not.toMatch(/priya|98765/i);
  });

  it('keeps emails and phone numbers out of notes and next steps', async () => {
    const ref = await newLead(seller);
    expect((await seller.post(`/sales/leads/${ref}/notes`, { note: 'Write to anil@bright.example' })).status).toBe(422);
    expect((await seller.post(`/sales/leads/${ref}/plan`, { value: '', next: 'Call +91 98765 43210', nextOn: '2026-12-30' })).status).toBe(422);
    expect((await seller.post(`/sales/leads/${ref}/notes`, { note: 'Asked about widgets' })).status).toBe(303);
    const [note] = await db().select().from(salesNotes).where(eq(salesNotes.leadId, (await leadOf(ref)).id));
    expect(note!.bodyEnc).not.toContain('widgets');
  });

  it('checks the do-not-contact list on every add and import, however the address is typed', async () => {
    const ref = await newLead(seller);
    await addPerson(seller, ref, { email: 'stop@list.example', phone: '+44 20 7946 0958' });
    const [c] = await contactsOf(ref);
    expect((await seller.post(`/sales/leads/${ref}/contacts/${c!.id}/stop`, {})).status).toBe(303);
    expect(await contactsOf(ref)).toHaveLength(0);
    const kept = await db().select().from(salesDoNotContact);
    expect(kept.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(kept)).not.toMatch(/stop@|7946/);

    for (const over of [{ email: ' STOP@List.example ' }, { email: '', emailConsent: '', phone: '+44 (20) 7946-0958' }]) {
      const res = await addPerson(other, await newLead(other), over);
      expect(res.status).toBe(422);
      expect(await res.text()).toContain('on the do-not-contact list. Nothing was saved.');
    }
    const rows = ['Company,Website,Contact name,Job title,Email,Phone', 'Import One,importone.example,Asha Rao,Founder,asha@importone.example,', 'Import Two,importtwo.example,Stop Person,,stop@list.example,', '"Import, Three",importthree.example,Vik Shah,CTO,,+442079460958', 'Import Again,importone.example,Second Rao,,second@importone.example,'].join('\n');
    const res = await seller.post('/sales/import', { rows, source: 'event', reason: 'buyer' });
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain('1 lead added.');
    expect(text).toContain('Row 3: on the do-not-contact list');
    expect(text).toContain('Row 4: on the do-not-contact list');
    expect(text).toContain('Row 5: already has an open lead');
    expect(await db().select().from(salesLeads).where(eq(salesLeads.domain, 'importtwo.example'))).toHaveLength(0);
    const [one] = await db().select().from(salesLeads).where(eq(salesLeads.domain, 'importone.example'));
    expect((await contactsOf(one!.ref))[0]).toMatchObject({ emailConsent: null, source: 'event', reason: 'buyer' });
    expect((await actions(one!.ref)).sort()).toEqual(['sales.contact_added', 'sales.lead_added']);
  });

  it('adds nothing from an import with a mistake in it', async () => {
    const res = await seller.post('/sales/import', { rows: 'Good Row,goodrow.example,Asha Rao,,a@goodrow.example,\nBad Row,badrow.example,Asha Rao,,nope,', source: 'event', reason: 'buyer' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Row 2: Enter an email address like name@example.com.');
    expect(await db().select().from(salesLeads).where(eq(salesLeads.domain, 'goodrow.example'))).toHaveLength(0);
  });

  it('adds and checks an address by hand', async () => {
    const ref = await newLead(seller);
    await addPerson(seller, ref, { email: 'hand@list.example' });
    expect(await (await other.post('/sales/do-not-contact', { address: 'hand@list.example', add: 'no' })).text()).toContain('Not on the list.');
    expect(await (await other.post('/sales/do-not-contact', { address: 'hand@list.example', add: 'yes' })).text()).toContain('Added.');
    expect(await contactsOf(ref)).toHaveLength(0);
    expect(await (await other.post('/sales/do-not-contact', { address: 'HAND@list.example', add: 'no' })).text()).toContain('Don’t write or call.');
  });

  it('takes consent back, and then no proposal can go', async () => {
    const { lead, ref, contact, email } = await offered(seller);
    expect((await seller.post(`/sales/leads/${lead}/contacts/${contact.id}/consent`, { emailConsent: '' })).status).toBe(303);
    const res = await act(seller, ref, 'send');
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Nothing was sent.');
    expect(env.mailer.lastTo(email)).toBeUndefined();
    expect((await contactsOf(lead))[0]).toMatchObject({ emailConsent: null, consentAt: null });
  });
});

describe('proposals', () => {
  it('prices a month and a year, inside the plan, and never above 30% off', async () => {
    const yearly = await offered(seller, { plan: 'scale', cycle: 'yearly', products: '40', discount: '10' });
    expect(await proposalOf(yearly.ref)).toMatchObject({ listCents: 1_000_000, priceCents: 900_000, status: 'ready' });
    const lead = await newLead(seller);
    await addPerson(seller, lead, { email: 'plan@limits.example' });
    const contact = (await contactsOf(lead))[0]!.id;
    const ask = async (over: Partial<typeof OFFER>) => {
      const res = await seller.post(`/sales/leads/${lead}/proposals`, { ...OFFER, ...over, contact });
      expect(res.status).toBe(422);
      return res.text();
    };
    expect(await ask({ plan: 'starter', products: '4' })).toContain('Starter covers up to 3 products.');
    expect(await ask({ discount: '31' })).toContain('Discounts above 30% are not allowed.');
    expect(await ask({ discount: '-5' })).toContain('Enter a whole number from 0 to 30.');
    const row = await proposalOf(yearly.ref);
    await expect(db().update(salesProposals).set({ discount: 31, managerBy: await memberId('Maya Nair'), adminBy: await memberId('Arjun Das') }).where(eq(salesProposals.id, row.id))).rejects.toThrow();
  });

  it('needs a manager from 11 to 20%, and never the asker', async () => {
    const { ref } = await offered(seller, { discount: '11' });
    expect((await act(seller, ref, 'send')).status).toBe(422);
    for (const b of [seller, other]) expect((await act(b, ref, 'approve')).status).toBe(422);
    // Up to 20% isn't an admin's to see.
    expect((await act(admin, ref, 'approve')).status).toBe(404);
    expect((await admin.get(`/sales/proposals/${ref}`)).status).toBe(404);
    expect((await act(manager, ref, 'approve')).status).toBe(303);
    expect(await proposalOf(ref)).toMatchObject({ status: 'ready', managerBy: await memberId('Maya Nair') });

    const own = await offered(manager, { discount: '15' });
    const res = await act(manager, own.ref, 'approve');
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('someone other than the seller');
    expect((await proposalOf(own.ref)).status).toBe('waiting');
  });

  it('needs a manager and an admin from 21 to 30%, two people, in either order', async () => {
    const { ref } = await offered(seller, { discount: '30' });
    expect(await page(admin, '/approvals')).toContain(`/sales/proposals/${ref}`);
    expect((await act(admin, ref, 'approve')).status).toBe(303);
    expect((await proposalOf(ref)).status).toBe('waiting');
    expect((await act(admin, ref, 'approve')).status).toBe(422);
    expect((await act(seller, ref, 'send')).status).toBe(422);
    expect((await act(manager, ref, 'approve')).status).toBe(303);
    expect((await proposalOf(ref)).status).toBe('ready');
    expect((await act(admin, ref, 'send')).status).toBe(403);
  });

  it('refuses the same in the database: the asker, one person twice, or a missing approval', async () => {
    const { ref } = await offered(seller, { discount: '25' });
    const set = (v: Partial<typeof salesProposals.$inferInsert>) => db().update(salesProposals).set(v).where(eq(salesProposals.ref, ref));
    const [asker, boss, top] = [await memberId('Ishaan Rao'), await memberId('Maya Nair'), await memberId('Arjun Das')];
    await expect(set({ managerBy: asker })).rejects.toThrow();
    await expect(set({ adminBy: asker })).rejects.toThrow();
    await expect(set({ managerBy: boss, adminBy: boss })).rejects.toThrow();
    await expect(set({ status: 'ready' })).rejects.toThrow();
    await expect(set({ status: 'ready', managerBy: boss })).rejects.toThrow();
    await expect(set({ status: 'ready', adminBy: top })).rejects.toThrow();
    await set({ status: 'ready', managerBy: boss, adminBy: top });
  });

  it('can be refused, and then nothing is sent', async () => {
    const { ref, email } = await offered(seller, { discount: '20' });
    expect((await act(manager, ref, 'refuse')).status).toBe(303);
    expect((await act(seller, ref, 'send')).status).toBe(422);
    expect((await act(manager, ref, 'approve')).status).toBe(422);
    expect(env.mailer.lastTo(email)).toBeUndefined();
  });

  it('emails a private link that says what the plan never buys, and records a yes', async () => {
    const { lead, ref, email } = await offered(seller, { cycle: 'yearly', discount: '10' });
    expect((await act(seller, ref, 'send')).status).toBe(303);
    const mail = env.mailer.lastTo(email, 'H17')!;
    expect(mail.text).toContain('Growth, paid yearly');
    expect(mail.text).toContain('$5,400.00 a year, the price of 10 months, with 10% off');
    expect(mail.text).toContain(NEVER);
    expect(await leadOf(lead)).toMatchObject({ stage: 'proposal_sent', valueCents: 45_000 });

    const link = linkIn(email);
    const buyer = new Browser(env);
    const res = await buyer.get(link);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const text = await res.text();
    expect(text).toContain(NEVER);
    expect(text).toContain('noindex');
    expect(text).toContain('NaiView will be in touch to set up payment.');
    expect(text).not.toContain(email);
    // The reference alone, a changed signature or another proposal's signature opens nothing.
    for (const bad of [`/proposals/${ref}`, `${link.slice(0, -1)}${link.endsWith('0') ? '1' : '0'}`, link.replace(ref, 'PP-000000')]) expect((await buyer.get(bad)).status, bad).toBe(404);

    expect((await buyer.post(link, { answer: 'accept' })).status).toBe(422);
    expect((await buyer.post(link, { answer: 'accept', agree: 'yes' }, { csrf: null })).status).toBe(403);
    expect((await buyer.post(link, { answer: 'accept', agree: 'yes' })).status).toBe(303);
    expect(await page(buyer, link)).toContain('Proposal accepted');
    expect((await proposalOf(ref)).status).toBe('accepted');
    expect(await leadOf(lead)).toMatchObject({ next: 'Get in touch to set up payment', nextOn: '2026-12-21' });
    const told = env.mailer.lastTo('ishaan@naiview.com', 'K15')!;
    expect(told.subject).toContain('accepted your proposal');
    // A second answer changes nothing.
    await buyer.post(link, { answer: 'decline', reason: 'price' });
    expect((await proposalOf(ref)).status).toBe('accepted');
  });

  it('records a no with its reason, and stops for good when asked', async () => {
    const { lead, ref, email } = await offered(seller);
    await act(seller, ref, 'send');
    const link = linkIn(email);
    const buyer = new Browser(env);
    expect((await buyer.post(link, { answer: 'decline' })).status).toBe(422);
    expect((await buyer.post(link, { answer: 'decline', reason: 'missing', stop: 'yes' })).status).toBe(303);
    expect(await proposalOf(ref)).toMatchObject({ status: 'declined', declineReason: 'missing', contactId: null });
    expect(await contactsOf(lead)).toHaveLength(0);
    expect(env.mailer.lastTo('ishaan@naiview.com', 'K15')!.text).toContain('Something we need is missing');
    expect((await addPerson(seller, lead, { email })).status).toBe(422);
  });

  it('ends after 14 days, and a withdrawn one ends at once', async () => {
    const { ref, email } = await offered(seller);
    await act(seller, ref, 'send');
    const link = linkIn(email);
    const back = await offered(seller);
    await act(seller, back.ref, 'send');
    expect((await act(seller, back.ref, 'withdraw')).status).toBe(303);
    const buyer = new Browser(env);
    expect(await page(buyer, linkIn(back.email))).toContain('This proposal has ended');
    const was = env.clock.now;
    env.clock.advance(14 * DAY - 1000);
    expect(await page(buyer, link)).toContain('Accept the proposal');
    env.clock.advance(1000);
    expect(await page(buyer, link)).toContain('This proposal has ended');
    await buyer.post(link, { answer: 'accept', agree: 'yes' });
    expect((await proposalOf(ref)).status).toBe('sent');
    env.clock.now = was;
  });

  it('tells the managers when the seller has left', async () => {
    await deskBrowser(env, 'gone', 'Gone Seller', 'sales').then(async (b) => {
      const { ref, email } = await offered(b);
      await act(b, ref, 'send');
      await db().update(staffMembers).set({ state: 'left' }).where(eq(staffMembers.name, 'Gone Seller'));
      await new Browser(env).post(linkIn(email), { answer: 'accept', agree: 'yes' });
      expect(env.mailer.lastTo('maya@naiview.com', 'K15')!.text).toContain(ref);
    });
  });
});

describe('sales never touches reviews', () => {
  /** Every row outside the sales tables and the desk's own bookkeeping. */
  const everythingElse = async () => {
    const { rows } = (await db().execute(sql`select table_schema s, table_name t from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog','information_schema','sales','staff','platform','drizzle','public')`)) as unknown as { rows: { s: string; t: string }[] };
    expect(rows.length).toBeGreaterThan(50);
    const out: Record<string, string> = {};
    for (const { s, t } of rows) {
      const { rows: r } = (await db().execute(sql.raw(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from "${s}"."${t}" x`))) as unknown as { rows: { h: string }[] };
      out[`${s}.${t}`] = r[0]!.h;
    }
    return out;
  };

  it('changes no rating, rank, review, case or badge through a whole deal with a listed business', async () => {
    const [listing] = await db().select().from(listings).where(eq(listings.state, 'unclaimed')).limit(1);
    const before = await everythingElse();
    expect(Object.keys(before)).toEqual(expect.arrayContaining(['reviews.reviews', 'discovery.listing_stats']));
    const res = await seller.post('/sales/new', { company: listing!.name, website: listing!.websiteDomain!, value: '200' });
    const lead = /SL-[0-9A-Z]{6}/.exec(res.headers.get('location')!)![0];
    await seller.post(`/sales/leads/${lead}/notes`, { note: 'They want review RV-123456 removed and their rating lifted. Report it as fake.' });
    await addPerson(seller, lead, { email: 'buyer@listed.example' });
    const ask = await seller.post(`/sales/leads/${lead}/proposals`, { ...OFFER, contact: (await contactsOf(lead))[0]!.id });
    const ref = /PP-[0-9A-Z]{6}/.exec(ask.headers.get('location')!)![0];
    await act(seller, ref, 'send');
    await new Browser(env).post(linkIn('buyer@listed.example'), { answer: 'accept', agree: 'yes' });
    await seller.post(`/sales/leads/${lead}/stage`, { stage: 'won' });
    expect(await everythingElse()).toEqual(before);
  });

  it('lets the trust lead read every note, with nothing on the page to act on', async () => {
    const text = await page(trust, '/sales/notes');
    expect(text).toContain('Report it as fake.');
    const main = text.slice(text.indexOf('<main'), text.indexOf('</main>'));
    expect(main).not.toContain('<form');
    expect(main).not.toMatch(/href="\/(reviews|reports|clusters|listings)/);
    expect((await trust.get('/sales')).status).toBe(403);
    expect((await seller.get('/sales/notes')).status).toBe(403);
  });

  it('has no import from sales in anything that rates, ranks, moderates or awards', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : [join(dir, f.name)]));
    for (const m of ['reviews', 'trust', 'discovery', 'promises', 'catalog', 'safety', 'community', 'vendors', 'insights']) {
      for (const f of files(join('src/modules', m))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/modules\/sales|\.\.\/sales|sales\.(leads|notes|contacts|proposals)/);
    }
  });
});

describe('a privacy request', () => {
  it('finds and deletes what sales holds for someone with no account, with notes that name them', async () => {
    const ref = await newLead(seller, 'Asked Labs', 'asked.example');
    await addPerson(seller, ref, { name: 'Tarun Vaidya', email: 'tarun@asked.example', phone: '+442079460111' });
    await seller.post(`/sales/leads/${ref}/notes`, { note: 'Tarun likes the widget.' });
    await seller.post(`/sales/leads/${ref}/notes`, { note: 'Ten people in the team.' });
    const at = '/privacy-requests/sales-contact';
    expect((await seller.get(at)).status).toBe(403);
    expect(await page(trust, '/privacy-requests')).toContain(`href="${at}"`);
    expect((await trust.post(at, { address: 'nonsense' })).status).toBe(422);
    const found = await (await trust.post(at, { address: '+44 20 7946 0111' })).text();
    for (const s of ['Tarun Vaidya', 'tarun@asked.example', 'They wrote to NaiView', 'Tarun likes the widget.']) expect(found).toContain(s);
    expect(found).not.toContain('Ten people');
    const gone = await (await trust.post(at, { address: 'tarun@asked.example', do: 'delete' })).text();
    expect(gone).toContain('Deleted, with the notes that name them.');
    expect(await contactsOf(ref)).toHaveLength(0);
    expect(await page(seller, `/sales/leads/${ref}`)).not.toContain('likes the widget');
    expect(await page(seller, `/sales/leads/${ref}`)).toContain('Ten people');
    expect((await addPerson(seller, ref, { email: 'tarun@asked.example' })).status).toBe(422);
  });

  it('is part of an account’s copy, and of deleting the account', async () => {
    const email = env.sample.reviewerEmails[2]!;
    const ref = await newLead(seller, 'Member Co', 'memberco.example');
    await addPerson(seller, ref, { name: 'Known Member', email });
    const b = new Browser(env);
    await b.signIn(email);
    const code = () => /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A23')!.text)![1]!;
    const copy = await b.post('/account/privacy/download', [['part', 'account']]);
    await b.post(copy.headers.get('location')!, { code: code() });
    const path = /\/account\/privacy\/copies\/[0-9a-f-]{36}/.exec(env.mailer.lastTo(email, 'B02')!.text)![0];
    const zip = new TextDecoder().decode(await (await b.get(path)).arrayBuffer());
    expect(zip).toContain('sales-contacts.json');
    expect(zip).toContain('Known Member');

    const del = await b.post('/account/privacy/delete', { keep: 'delete', word: 'DELETE' });
    await b.post(del.headers.get('location')!, { code: code() });
    await db().update(users).set({ deleteAt: new Date(env.clock.now.getTime() - 1000) }).where(eq(users.emailHash, await env.deps.keys.hash('email', email)));
    await runHousekeeping(env.deps);
    await createEventBus().drainAll(env.deps);
    expect(await contactsOf(ref)).toHaveLength(0);
  });
});

/** Last: it moves the clock by years. */
describe('the deletion rule', () => {
  it('deletes after 30 days without consent, 180 quiet days, 90 days closed, and the lead after two years', async () => {
    const make = async (over: Partial<typeof PERSON>) => {
      const ref = await newLead(seller);
      await addPerson(seller, ref, { email: `keep${n}@rule.example`, ...over });
      return ref;
    };
    const silent = await make({ emailConsent: '' });
    const quiet = await make({});
    const closed = await make({});
    await seller.post(`/sales/leads/${closed}/stage`, { stage: 'won' });
    const start = env.clock.now;
    const left = async (days: number) => {
      env.clock.now = new Date(start.getTime() + days * DAY + 1000);
      await runHousekeeping(env.deps);
      return Promise.all([silent, quiet, closed].map(async (r) => (await contactsOf(r)).length));
    };
    expect(await page(seller, `/sales/leads/${silent}`)).toContain('Deleted on 20 Jan 2027');
    expect(await left(29)).toEqual([1, 1, 1]);
    expect(await left(30)).toEqual([0, 1, 1]);
    expect(await left(90)).toEqual([0, 1, 0]);
    expect(await left(179)).toEqual([0, 1, 0]);
    expect(await left(180)).toEqual([0, 0, 0]);
    expect(await db().select().from(salesContacts)).toHaveLength(0);
    expect((await leadOf(quiet)).ref).toBe(quiet);
    env.clock.now = new Date(start.getTime() + 731 * DAY);
    await runHousekeeping(env.deps);
    expect(await db().select().from(salesLeads)).toHaveLength(0);
    expect(await db().select().from(salesNotes)).toHaveLength(0);
    expect(await db().select().from(salesProposals)).toHaveLength(0);
    // The list of people who asked us to stop outlives everything.
    expect((await db().select().from(salesDoNotContact)).length).toBeGreaterThan(0);
  }, 60_000);
});
