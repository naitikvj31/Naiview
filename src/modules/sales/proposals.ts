/** Proposals (N03): asked for by a seller, approved by the right people, sent to one contact, and answered from a private link. */
import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Handler } from '../../platform/events';
import { audit, emit } from '../../platform/store';
import { localDay, TEAM_ZONE } from '../../platform/zone';
import { emailDate, sendEmail } from '../../views/email/send';
import { activeWith, contactOf, namesOf } from '../staff';
import { holdContacts, leadTarget, onStopList, stopFromProposal } from './contacts';
import { approversFor, DAY_MS, type DeclineReason, DECLINE_REASONS, isClosed, isManager, labelIn, mayWork, type Offer, planLine, priceOf, SALES, type Seller } from './domain';
import { holdLead, type LeadRow } from './leads';
import { salesContacts as contacts, salesLeads as leads, salesProposals as proposals } from './tables';

export type ProposalRow = typeof proposals.$inferSelect;

const staff = (id: string) => ({ actorId: id, actorKind: 'staff' as const });

/** The database key signed: the reference alone, which sales sees, opens nothing. */
const pathOf = async (deps: Pick<Deps, 'keys'>, p: Pick<ProposalRow, 'id' | 'ref'>): Promise<string> => `/proposals/${p.ref}.${await deps.keys.sign('sales-proposal', p.id)}`;

/** An offer whose 14 days are over makes room for a new one. */
const endOld = (db: Db, now: Date, leadId?: string) =>
  db
    .update(proposals)
    .set({ status: 'expired' })
    .where(and(eq(proposals.status, 'sent'), lt(proposals.expiresAt, now), leadId ? eq(proposals.leadId, leadId) : undefined))
    .returning({ id: proposals.id });

export type AskOutcome = { kind: 'ok'; ref: string } | { kind: 'gone' | 'closed' | 'contact' | 'open' };

/** Whether this contact may get an offer by email: they said yes, and never asked us to stop. */
async function canEmail(tx: Db, contactId: string | null, leadId: string) {
  if (!contactId) return null;
  const [c] = await tx.select().from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.leadId, leadId))).limit(1);
  return c?.emailEnc && c.emailHash && c.emailConsent && !(await onStopList(tx, [c.emailHash])) ? { ...c, emailEnc: c.emailEnc } : null;
}

export async function askProposal(deps: Deps, me: Seller, ref: string, contactId: string, o: Offer): Promise<AskOutcome> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<AskOutcome> => {
    await holdContacts(tx);
    const lead = await holdLead(tx, me, ref);
    if (!lead) return { kind: 'gone' };
    if (isClosed(lead.stage)) return { kind: 'closed' };
    if (!(await canEmail(tx, contactId, lead.id))) return { kind: 'contact' };
    await endOld(tx, now, lead.id);
    const needs = approversFor(o.discount);
    const { listCents, priceCents } = priceOf(o);
    const [row] = await tx
      .insert(proposals)
      .values({ id: uuidv7(now.getTime()), ref: `PP-${randomId(6).toUpperCase()}`, leadId: lead.id, contactId, ...o, listCents, priceCents, status: needs === 'none' ? 'ready' : 'waiting', askedBy: me.id, askedAt: now })
      .onConflictDoNothing()
      .returning({ ref: proposals.ref });
    if (!row) return { kind: 'open' };
    await tx.update(leads).set({ lastActivityAt: now }).where(eq(leads.id, lead.id));
    await audit(tx, { ...staff(me.id), action: 'sales.proposal_asked', target: leadTarget(ref), detail: { proposal: row.ref, ...o, priceCents } }, now);
    return { kind: 'ok', ref: row.ref };
  });
}

/** Locks the lead, then the proposal, the order every change here uses. */
async function hold(tx: Db, ref: string): Promise<{ p: ProposalRow; lead: LeadRow } | null> {
  const [found] = await tx.select({ leadId: proposals.leadId }).from(proposals).where(eq(proposals.ref, ref)).limit(1);
  if (!found) return null;
  const [lead] = await tx.select().from(leads).where(eq(leads.id, found.leadId)).limit(1).for('update');
  const [p] = await tx.select().from(proposals).where(eq(proposals.ref, ref)).limit(1).for('update');
  return lead && p ? { p, lead } : null;
}

/** What this person can still add to a waiting proposal. Never the asker, never the same person twice. */
export function canApprove(me: Seller, p: Pick<ProposalRow, 'status' | 'discount' | 'askedBy' | 'managerBy' | 'adminBy'>): 'manager' | 'admin' | null {
  if (p.status !== 'waiting' || p.askedBy === me.id || p.managerBy === me.id || p.adminBy === me.id) return null;
  if (isManager(me) && !p.managerBy) return 'manager';
  if (me.role === 'admin' && approversFor(p.discount) === 'manager_admin' && !p.adminBy) return 'admin';
  return null;
}

export type Decided = 'ok' | 'gone' | 'not_you';

export async function approveProposal(deps: Deps, me: Seller, ref: string): Promise<Decided> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Decided> => {
    const held = await hold(tx, ref);
    if (!held || held.p.status !== 'waiting') return 'gone';
    const as = canApprove(me, held.p);
    if (!as) return 'not_you';
    const managerBy = as === 'manager' ? me.id : held.p.managerBy;
    const adminBy = as === 'admin' ? me.id : held.p.adminBy;
    const done = !!managerBy && (approversFor(held.p.discount) === 'manager' || !!adminBy);
    await tx.update(proposals).set({ managerBy, adminBy, ...(done ? { status: 'ready' as const } : {}) }).where(eq(proposals.id, held.p.id));
    await audit(tx, { ...staff(me.id), action: 'sales.proposal_approved', target: leadTarget(held.lead.ref), detail: { proposal: ref, as, discount: held.p.discount } }, now);
    return 'ok';
  });
}

export async function refuseProposal(deps: Deps, me: Seller, ref: string): Promise<Decided> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Decided> => {
    const held = await hold(tx, ref);
    if (!held || held.p.status !== 'waiting') return 'gone';
    if (!canApprove(me, held.p)) return 'not_you';
    await tx.update(proposals).set({ status: 'refused', refusedBy: me.id }).where(eq(proposals.id, held.p.id));
    await audit(tx, { ...staff(me.id), action: 'sales.proposal_refused', target: leadTarget(held.lead.ref), detail: { proposal: ref, discount: held.p.discount } }, now);
    return 'ok';
  });
}

export async function withdrawProposal(deps: Deps, me: Seller, ref: string): Promise<Decided> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Decided> => {
    const held = await hold(tx, ref);
    if (!held || !mayWork(me, held.lead) || !['waiting', 'ready', 'sent'].includes(held.p.status)) return 'gone';
    await tx.update(proposals).set({ status: 'withdrawn' }).where(eq(proposals.id, held.p.id));
    await audit(tx, { ...staff(me.id), action: 'sales.proposal_withdrawn', target: leadTarget(held.lead.ref), detail: { proposal: ref } }, now);
    return 'ok';
  });
}

/** Starts the 14 days and queues the email in one step, so an offer is never marked sent without its email being owed. */
export async function sendProposal(deps: Deps, me: Seller, ref: string): Promise<'ok' | 'gone' | 'contact'> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    await holdContacts(tx);
    const held = await hold(tx, ref);
    if (!held || !mayWork(me, held.lead) || held.p.status !== 'ready') return 'gone';
    if (!(await canEmail(tx, held.p.contactId, held.lead.id))) return 'contact';
    await tx.update(proposals).set({ status: 'sent', sentBy: me.id, sentAt: now, expiresAt: new Date(now.getTime() + SALES.proposalDays * DAY_MS) }).where(eq(proposals.id, held.p.id));
    await tx
      .update(leads)
      .set({ stage: isClosed(held.lead.stage) ? held.lead.stage : 'proposal_sent', valueCents: priceOf(held.p).monthCents, lastActivityAt: now })
      .where(eq(leads.id, held.lead.id));
    await emit(tx, 'sales.proposal_sent', { id: held.p.id }, now);
    await audit(tx, { ...staff(me.id), action: 'sales.proposal_sent', target: leadTarget(held.lead.ref), detail: { proposal: ref } }, now);
    return 'ok';
  });
}

// ---- What the desk shows ---------------------------------------------------------------------------------

export interface DeskProposal {
  p: ProposalRow;
  lead: LeadRow;
  /** Sent, but its 14 days are over and housekeeping hasn't marked it yet. */
  ended: boolean;
}
const viewOf = (now: Date) => (r: { p: ProposalRow; lead: LeadRow }): DeskProposal => ({ ...r, ended: r.p.status === 'sent' && !!r.p.expiresAt && r.p.expiresAt <= now });

export async function proposalByRef(deps: Pick<Deps, 'db' | 'now'>, ref: string): Promise<DeskProposal | null> {
  const [row] = await deps.db.select({ p: proposals, lead: leads }).from(proposals).innerJoin(leads, eq(leads.id, proposals.leadId)).where(eq(proposals.ref, ref)).limit(1);
  return row ? viewOf(deps.now())(row) : null;
}

export async function proposalList(deps: Pick<Deps, 'db' | 'now'>, of: { leadId?: string; waiting?: boolean } = {}): Promise<DeskProposal[]> {
  const rows = await deps.db
    .select({ p: proposals, lead: leads })
    .from(proposals)
    .innerJoin(leads, eq(leads.id, proposals.leadId))
    .where(and(of.leadId ? eq(proposals.leadId, of.leadId) : undefined, of.waiting ? eq(proposals.status, 'waiting') : undefined))
    .orderBy(desc(proposals.askedAt))
    .limit(100);
  return rows.map(viewOf(deps.now()));
}

/** For Approvals: discounts above 20% that still need someone with the admin role. */
export async function discountsWaiting(db: Db): Promise<{ ref: string; company: string; discount: number; by: string; at: Date }[]> {
  return db
    .select({ ref: proposals.ref, company: leads.company, discount: proposals.discount, by: proposals.askedBy, at: proposals.askedAt })
    .from(proposals)
    .innerJoin(leads, eq(leads.id, proposals.leadId))
    .where(and(eq(proposals.status, 'waiting'), sql`${proposals.discount} > 20`, isNull(proposals.adminBy)))
    .orderBy(asc(proposals.askedAt));
}

/** For the menu: what this person can approve. */
export const toApprove = async (deps: Pick<Deps, 'db' | 'now'>, me: Seller): Promise<number> => (await proposalList(deps, { waiting: true })).filter((x) => canApprove(me, x.p)).length;

// ---- The business's side ---------------------------------------------------------------------------------

type LinkState = 'open' | 'accepted' | 'declined' | 'ended';
export interface PublicProposal {
  p: ProposalRow;
  company: string;
  seller: string;
  state: LinkState;
}

const stateOf = (p: ProposalRow, now: Date): LinkState => (p.status === 'accepted' || p.status === 'declined' ? p.status : p.status === 'sent' && p.expiresAt && p.expiresAt > now ? 'open' : 'ended');

/** The proposal a private link opens, or null when the link was never ours. Reading it changes nothing. */
export async function readLink(deps: Pick<Deps, 'db' | 'keys' | 'now'>, token: string): Promise<PublicProposal | null> {
  const m = /^(PP-[0-9A-Z]{6})\.([0-9a-f]{32})$/.exec(token);
  if (!m) return null;
  const row = await proposalByRef(deps, m[1]!);
  if (!row?.p.sentAt || !(await deps.keys.verify('sales-proposal', row.p.id, m[2]!))) return null;
  const seller = row.p.sentBy ? (await namesOf(deps, [row.p.sentBy])).get(row.p.sentBy) : undefined;
  return { p: row.p, company: row.lead.company, seller: seller ?? 'NaiView sales', state: stateOf(row.p, deps.now()) };
}

export type Answer = { yes: true } | { yes: false; reason: DeclineReason; stop: boolean };

/** Records the answer once and tells the seller. False when it was answered already or its days are over. */
export async function answerProposal(deps: Deps, token: string, a: Answer): Promise<boolean> {
  const link = await readLink(deps, token);
  if (!link) return false;
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    await holdContacts(tx);
    const held = await hold(tx, link.p.ref);
    if (!held || stateOf(held.p, now) !== 'open') return false;
    const { p, lead } = held;
    await tx.update(proposals).set({ status: a.yes ? 'accepted' : 'declined', answeredAt: now, declineReason: a.yes ? null : a.reason }).where(eq(proposals.id, p.id));
    const next = a.yes && !isClosed(lead.stage) ? { next: 'Get in touch to set up payment', nextOn: localDay(now, TEAM_ZONE) } : {};
    await tx.update(leads).set({ lastActivityAt: now, ...next }).where(eq(leads.id, lead.id));
    if (!a.yes && a.stop && p.contactId) await stopFromProposal(tx, p.contactId, now);
    await emit(tx, 'sales.proposal_answered', { id: p.id }, now);
    await audit(
      tx,
      { actorId: null, actorKind: 'user', action: a.yes ? 'sales.proposal_accepted' : 'sales.proposal_declined', target: leadTarget(lead.ref), detail: { proposal: p.ref, ...(a.yes ? {} : { why: a.reason, stop: a.stop }) } },
      now,
    );
    return true;
  });
}

const byId = async (db: Db, id: string) => (await db.select({ p: proposals, lead: leads }).from(proposals).innerJoin(leads, eq(leads.id, proposals.leadId)).where(eq(proposals.id, id)).limit(1))[0];
const firstWord = (name: string) => name.split(/\s+/)[0] || 'there';

export const proposalHandlers: Record<string, Handler> = {
  'sales.proposal_sent': async (deps, payload) => {
    const row = await byId(deps.db, String(payload.id));
    // Withdrawn, or the person asked us to stop, since it was queued.
    if (row?.p.status !== 'sent') return;
    const { p, lead } = row;
    const to = await canEmail(deps.db, p.contactId, lead.id);
    if (!to || !p.expiresAt || !p.sentBy) return;
    await sendEmail(deps, await deps.keys.decrypt(to.emailEnc), 'H17', {
      firstName: firstWord(await deps.keys.decrypt(to.nameEnc)),
      business: lead.company,
      plan: planLine(p),
      price: p.priceCents / 100,
      yearly: p.cycle === 'yearly',
      discount: p.discount,
      products: p.products,
      valid: emailDate(p.expiresAt),
      rep: (await namesOf(deps, [p.sentBy])).get(p.sentBy) ?? 'The team',
      path: await pathOf(deps, p),
    });
  },
  'sales.proposal_answered': async (deps, payload) => {
    const row = await byId(deps.db, String(payload.id));
    if (!row || (row.p.status !== 'accepted' && row.p.status !== 'declined')) return;
    // The seller may have left: then every manager hears, so an accepted offer never waits unseen.
    const owner = await contactOf(deps, row.lead.ownerId);
    const people = owner ? [owner] : (await Promise.all((await activeWith(deps, ['sales_manager'])).map((m) => contactOf(deps, m.id)))).filter((x) => x !== null);
    for (const to of people) {
      await sendEmail(deps, to.email, 'K15', {
        firstName: firstWord(to.name),
        business: row.lead.company,
        proposal: row.p.ref,
        plan: planLine(row.p),
        accepted: row.p.status === 'accepted',
        reason: labelIn(DECLINE_REASONS, row.p.declineReason),
        path: `/sales/leads/${row.lead.ref}`,
      });
    }
  },
};

export const sweepProposals = async (db: Db, now: Date): Promise<number> => (await endOld(db, now)).length;
