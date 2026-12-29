/** People at the businesses we sell to: encrypted, checked against the do-not-contact list on every add, and deleted by rule. */
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, hitLimit } from '../../platform/store';
import { contactGoesOn, type Consent, DAY_MS, HOLD_REASONS, KEEP, labelIn, mayWork, type NewContact, normalizePhone, SALES, type Seller, SOURCES } from './domain';
import { maskEmail, normalizeEmail } from '../../platform/text';
import { salesContacts as contacts, salesDoNotContact as doNotContact, salesLeads as leads, salesNotes as notes, salesProposals as proposals } from './tables';

type Keys = Pick<Deps, 'keys'>;
type ContactRow = typeof contacts.$inferSelect;
type LeadRow = typeof leads.$inferSelect;

export const leadTarget = (ref: string): string => `sales_lead:${ref}`;

/**
 * One change to contacts at a time. Without it, an address added in the same moment it goes on the do-not-contact list
 * would slip past it. Taken after accounts and before the audit log, like every other row lock.
 */
export const holdContacts = (tx: Db) => tx.execute(sql`select pg_advisory_xact_lock(724002)`);

export interface Address {
  email: string | null;
  phone: string | null;
}

/** The email hash is the one accounts use, so an account's copy and deletion find it. */
const hashesOf = async (deps: Keys, a: Address) => ({
  emailHash: a.email ? await deps.keys.hash('email', a.email) : null,
  phoneHash: a.phone ? await deps.keys.hash('sales-phone', a.phone) : null,
});

const present = (...hashes: (string | null)[]): string[] => hashes.filter((h): h is string => !!h);

export async function onStopList(db: Db, hashes: string[]): Promise<boolean> {
  return hashes.length > 0 && (await db.select({ h: doNotContact.hash }).from(doNotContact).where(inArray(doNotContact.hash, hashes)).limit(1)).length > 0;
}

/** What someone typed as one address: an email or a phone number. */
export function readAddress(raw: string): Address | null {
  const email = normalizeEmail(raw);
  const phone = email ? null : normalizePhone(raw);
  return email || phone ? { email, phone } : null;
}

export type AddResult = 'ok' | 'stopped' | 'twice' | 'full';
const CONTACTS_MAX = 20;

/** Adds one person inside the caller's transaction, which holds the contacts and the lead. */
export async function addContactIn(deps: Keys, tx: Db, by: string, leadId: string, v: NewContact, now: Date): Promise<AddResult> {
  const h = await hashesOf(deps, v);
  if (await onStopList(tx, present(h.emailHash, h.phoneHash))) return 'stopped';
  const held = await tx.select({ emailHash: contacts.emailHash, phoneHash: contacts.phoneHash }).from(contacts).where(eq(contacts.leadId, leadId));
  if (held.length >= CONTACTS_MAX) return 'full';
  if (held.some((x) => (h.emailHash && x.emailHash === h.emailHash) || (h.phoneHash && x.phoneHash === h.phoneHash))) return 'twice';
  await tx.insert(contacts).values({
    id: uuidv7(now.getTime()),
    leadId,
    nameEnc: await deps.keys.encrypt(v.name),
    jobEnc: v.job ? await deps.keys.encrypt(v.job) : null,
    emailEnc: v.email ? await deps.keys.encrypt(v.email) : null,
    phoneEnc: v.phone ? await deps.keys.encrypt(v.phone) : null,
    ...h,
    source: v.source,
    reason: v.reason,
    emailConsent: v.emailConsent,
    phoneConsent: v.phoneConsent,
    consentAt: v.emailConsent || v.phoneConsent ? now : null,
    addedBy: by,
    createdAt: now,
  });
  return 'ok';
}

const maskPhone = (p: string) => `${p.slice(0, 3)}${'*'.repeat(Math.max(4, p.length - 5))}${p.slice(-2)}`;

export interface ContactView {
  id: string;
  name: string;
  job: string | null;
  /** Partly hidden unless this contact was asked for. */
  email: string | null;
  phone: string | null;
  source: string;
  reason: string;
  emailConsent: Consent | null;
  phoneConsent: Consent | null;
  consentAt: Date | null;
  goesOn: Date;
}

export async function contactsOf(deps: Keys & Pick<Deps, 'db'>, lead: LeadRow, shown?: string): Promise<ContactView[]> {
  const rows = await deps.db.select().from(contacts).where(eq(contacts.leadId, lead.id)).orderBy(contacts.createdAt);
  return Promise.all(
    rows.map(async (r) => {
      const email = r.emailEnc ? await deps.keys.decrypt(r.emailEnc) : null;
      const phone = r.phoneEnc ? await deps.keys.decrypt(r.phoneEnc) : null;
      const open = r.id === shown;
      return {
        id: r.id,
        name: await deps.keys.decrypt(r.nameEnc),
        job: r.jobEnc ? await deps.keys.decrypt(r.jobEnc) : null,
        email: email && (open ? email : maskEmail(email)),
        phone: phone && (open ? phone : maskPhone(phone)),
        source: labelIn(SOURCES, r.source),
        reason: labelIn(HOLD_REASONS, r.reason),
        emailConsent: r.emailConsent,
        phoneConsent: r.phoneConsent,
        consentAt: r.consentAt,
        goesOn: contactGoesOn(r, lead),
      };
    }),
  );
}

async function heldContact(tx: Db, me: Seller, ref: string, id: string): Promise<{ lead: LeadRow; contact: ContactRow } | null> {
  const [lead] = await tx.select().from(leads).where(eq(leads.ref, ref)).limit(1).for('update');
  if (!lead || !mayWork(me, lead)) return null;
  const [contact] = await tx.select().from(contacts).where(and(eq(contacts.id, id), eq(contacts.leadId, lead.id))).limit(1).for('update');
  return contact ? { lead, contact } : null;
}

const staff = (id: string) => ({ actorId: id, actorKind: 'staff' as const });

/** Opens one full address, and writes down who did. */
export async function showContact(deps: Deps, me: Seller, ref: string, id: string): Promise<'ok' | 'gone' | 'limit'> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `sales-show:${me.id}`, SALES.showsPerHour, 3600, now)).ok) return 'limit';
  return deps.db.transaction(async (tx) => {
    const held = await heldContact(tx, me, ref, id);
    if (!held) return 'gone';
    await audit(tx, { ...staff(me.id), action: 'sales.contact_shown', target: leadTarget(ref), detail: { contact: id } }, now);
    return 'ok';
  });
}

export async function changeConsent(deps: Deps, me: Seller, ref: string, id: string, check: (has: { email: boolean; phone: boolean }) => { emailConsent: Consent | null; phoneConsent: Consent | null } | null): Promise<'ok' | 'gone' | 'bad'> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    await holdContacts(tx);
    const held = await heldContact(tx, me, ref, id);
    if (!held) return 'gone';
    const to = check({ email: !!held.contact.emailHash, phone: !!held.contact.phoneHash });
    if (!to) return 'bad';
    await tx.update(contacts).set({ ...to, consentAt: to.emailConsent || to.phoneConsent ? now : null }).where(eq(contacts.id, id));
    await audit(tx, { ...staff(me.id), action: 'sales.consent_changed', target: leadTarget(ref), detail: { contact: id, email: to.emailConsent, phone: to.phoneConsent } }, now);
    return 'ok';
  });
}

/** Deletes contacts and takes back the offers they hold, so no email or link reaches someone we no longer hold. */
async function dropContacts(tx: Db, rows: { id: string }[]): Promise<void> {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return;
  await tx.update(proposals).set({ status: 'withdrawn' }).where(and(inArray(proposals.contactId, ids), inArray(proposals.status, ['waiting', 'ready', 'sent'])));
  await tx.delete(contacts).where(inArray(contacts.id, ids));
}

const matching = (h: { emailHash: string | null; phoneHash: string | null }) =>
  or(h.emailHash ? eq(contacts.emailHash, h.emailHash) : undefined, h.phoneHash ? eq(contacts.phoneHash, h.phoneHash) : undefined);

/** Puts keyed hashes on the list and deletes every contact that has one of them, on any lead. Needs holdContacts. */
async function stopHashes(tx: Db, h: { emailHash: string | null; phoneHash: string | null }, by: string | null, now: Date): Promise<number> {
  const hashes = present(h.emailHash, h.phoneHash);
  if (!hashes.length) return 0;
  await tx.insert(doNotContact).values(hashes.map((hash) => ({ hash, addedBy: by, createdAt: now }))).onConflictDoNothing();
  const rows = await tx.select({ id: contacts.id }).from(contacts).where(matching(h));
  await dropContacts(tx, rows);
  return rows.length;
}

export async function removeContact(deps: Deps, me: Seller, ref: string, id: string, stop: boolean): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    await holdContacts(tx);
    const held = await heldContact(tx, me, ref, id);
    if (!held) return false;
    if (stop) await stopHashes(tx, held.contact, me.id, now);
    else await dropContacts(tx, [held.contact]);
    await audit(tx, { ...staff(me.id), action: stop ? 'sales.contact_stopped' : 'sales.contact_deleted', target: leadTarget(ref), detail: { contact: id } }, now);
    return true;
  });
}

/** The person themselves asked us to stop, from their proposal. Inside the answer's transaction, which holds the contacts. */
export async function stopFromProposal(tx: Db, contactId: string, now: Date): Promise<void> {
  const [row] = await tx.select().from(contacts).where(eq(contacts.id, contactId)).limit(1);
  if (row) await stopHashes(tx, row, null, now);
}

/** Adds an address by hand. Returns how many contacts went with it. */
export async function stopAddress(deps: Deps, by: string, a: Address): Promise<number> {
  const now = deps.now();
  const h = await hashesOf(deps, a);
  return deps.db.transaction(async (tx) => {
    await holdContacts(tx);
    const deleted = await stopHashes(tx, h, by, now);
    await audit(tx, { ...staff(by), action: 'sales.address_stopped', target: 'sales_do_not_contact', detail: { deleted } }, now);
    return deleted;
  });
}

export const isStopped = async (deps: Keys & Pick<Deps, 'db'>, a: Address): Promise<boolean> => {
  const h = await hashesOf(deps, a);
  return onStopList(deps.db, present(h.emailHash, h.phoneHash));
};

export const stopCount = async (db: Db): Promise<number> => Number((await db.select({ n: sql<number>`count(*)` }).from(doNotContact))[0]?.n ?? 0);

// ---- Privacy ---------------------------------------------------------------------------------------------

/** Whole words of a name, so "Ana" doesn't match "manager". */
const names = (name: string) => {
  const words = name.split(/\s+/).filter((w) => [...w].length > 2).map((w) => w.replace(/[^\p{L}\p{M}]/gu, '')).filter(Boolean);
  return words.length ? new RegExp(`(?<![\\p{L}\\p{M}])(?:${words.join('|')})(?![\\p{L}\\p{M}])`, 'iu') : null;
};

interface HeldHere {
  contact: ContactRow;
  lead: LeadRow;
  name: string;
  /** Notes on the same lead that use a part of their name. */
  notes: { id: string; body: string; at: Date }[];
}

async function heldBy(deps: Keys, db: Db, h: { emailHash: string | null; phoneHash: string | null }): Promise<HeldHere[]> {
  if (!present(h.emailHash, h.phoneHash).length) return [];
  const rows = await db.select({ contact: contacts, lead: leads }).from(contacts).innerJoin(leads, eq(leads.id, contacts.leadId)).where(matching(h));
  const out: HeldHere[] = [];
  for (const { contact, lead } of rows) {
    const name = await deps.keys.decrypt(contact.nameEnc);
    const named = names(name);
    const about: HeldHere['notes'] = [];
    for (const n of named ? await db.select().from(notes).where(eq(notes.leadId, lead.id)).orderBy(notes.createdAt) : []) {
      const body = await deps.keys.decrypt(n.bodyEnc);
      if (named!.test(body)) about.push({ id: n.id, body, at: n.createdAt });
    }
    out.push({ contact, lead, name, notes: about });
  }
  return out;
}

const exportOf = async (deps: Keys, h: HeldHere) => ({
  company: h.lead.company,
  name: h.name,
  jobTitle: h.contact.jobEnc ? await deps.keys.decrypt(h.contact.jobEnc) : null,
  email: h.contact.emailEnc ? await deps.keys.decrypt(h.contact.emailEnc) : null,
  phone: h.contact.phoneEnc ? await deps.keys.decrypt(h.contact.phoneEnc) : null,
  whereItCameFrom: labelIn(SOURCES, h.contact.source),
  whyWeHoldIt: labelIn(HOLD_REASONS, h.contact.reason),
  agreedToEmail: !!h.contact.emailConsent,
  agreedToCalls: !!h.contact.phoneConsent,
  addedAt: h.contact.createdAt,
  deletedBy: contactGoesOn(h.contact, h.lead),
  notesThatNameThem: h.notes.map((n) => ({ at: n.at, note: n.body })),
});
export type HeldExport = Awaited<ReturnType<typeof exportOf>>;

/** What sales holds about an account's own address, for its copy. */
export async function salesExport(deps: Keys & Pick<Deps, 'db'>, email: string): Promise<HeldExport[]> {
  const held = await heldBy(deps, deps.db, await hashesOf(deps, { email, phone: null }));
  return Promise.all(held.map((h) => exportOf(deps, h)));
}

/** The desk looks up an address someone wrote from about their data. */
export async function findForPrivacy(deps: Deps, by: string, a: Address): Promise<HeldExport[]> {
  const held = await heldBy(deps, deps.db, await hashesOf(deps, a));
  await deps.db.transaction((tx) => audit(tx, { ...staff(by), action: 'sales.privacy_looked_up', target: 'sales_contacts', detail: { found: held.length } }, deps.now()));
  return Promise.all(held.map((h) => exportOf(deps, h)));
}

const eraseHeld = async (deps: Keys, tx: Db, h: { emailHash: string | null; phoneHash: string | null }): Promise<number> => {
  const held = await heldBy(deps, tx, h);
  const about = held.flatMap((x) => x.notes.map((n) => n.id));
  if (about.length) await tx.delete(notes).where(inArray(notes.id, about));
  await dropContacts(tx, held.map((x) => x.contact));
  return held.length;
};

/** Deletes what sales holds about an address, with the notes that name the person, and keeps it off every lead from now on. */
export async function eraseForPrivacy(deps: Deps, by: string, a: Address): Promise<number> {
  const now = deps.now();
  const h = await hashesOf(deps, a);
  return deps.db.transaction(async (tx) => {
    await holdContacts(tx);
    const erased = await eraseHeld(deps, tx, h);
    await stopHashes(tx, h, by, now);
    await audit(tx, { ...staff(by), action: 'sales.privacy_erased', target: 'sales_contacts', detail: { erased } }, now);
    return erased;
  });
}

/** An account is being erased: the same address goes from sales too. The account's own audit entry covers it. */
export async function forgetSalesContact(deps: Keys, tx: Db, emailHash: string): Promise<void> {
  await holdContacts(tx);
  await eraseHeld(deps, tx, { emailHash, phoneHash: null });
}

/** The deletion rule (KEEP in domain.ts). */
export async function sweepContacts(db: Db, now: Date): Promise<number> {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);
  return db.transaction(async (tx) => {
    await holdContacts(tx);
    const due = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .innerJoin(leads, eq(leads.id, contacts.leadId))
      .where(
        or(
          lt(leads.lastActivityAt, before(KEEP.quietDays)),
          lt(leads.closedAt, before(KEEP.closedDays)),
          and(isNull(contacts.emailConsent), isNull(contacts.phoneConsent), lt(contacts.createdAt, before(KEEP.noConsentDays))),
        ),
      );
    await dropContacts(tx, due);
    return due.length;
  });
}
