/**
 * Requests to a business (B04): a signed-in buyer asks for a demo or a pricing call, and the business's owners and
 * admins get it. The buyer's details are encrypted, go to nobody else, and are wiped when the buyer withdraws, deletes
 * the account, or a year passes. Requests are free for now; they never touch ratings or rank. A booked demo is a request
 * with a time (demos.ts).
 */
import { and, desc, eq, gte, inArray, isNotNull, lt, ne, or } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { tidyText } from '../../platform/text';
import { emailMoment, sendEmail } from '../../views/email/send';
import { type ListingRow, listingById, listingsByIds } from '../catalog';
import { recipientOf } from '../identity';
import { canEditListing, leadHandlers, roleFor } from '../vendors';
import { checkLead, LEAD, LEAD_KIND_LABEL, type LeadDetails, type LeadForm, leadRef, tidyPhone } from './domain';
import { opensAt } from './demo-rules';
import { dropDemoOf, lockHosts } from './demo-store';
import { fullToday, leadHoursOf, passTime, routeLead } from './lead-rules';
import { demos, leadPauses, type LeadStatus, leads } from './tables';

const DAY = 86_400_000;
const LEAD_ROLES = new Set(['owner', 'admin']);
export type LeadRow = typeof leads.$inferSelect;

/** Still being worked on. */
export const OPEN: readonly LeadStatus[] = ['new', 'contacted', 'qualified'];

export const isOpen = (s: LeadStatus): boolean => OPEN.includes(s);

/** Everything a request holds about the buyer, the team's note included: it all goes together. */
const WIPED = { detailsEnc: null, noteEnc: null, followUpOn: null, passAt: null } as const;

/** Whether this person may send this listing a request, and if not, why. */
export type CanAsk = 'ok' | 'unclaimed' | 'paused' | 'own';

export async function canAsk(deps: Deps, viewer: Viewer | null, l: ListingRow): Promise<CanAsk> {
  if (l.state !== 'claimed' || !l.vendorId) return 'unclaimed';
  const [paused] = await deps.db.select({ id: leadPauses.listingId }).from(leadPauses).where(eq(leadPauses.listingId, l.id));
  if (paused) return 'paused';
  if (viewer && (await roleFor(deps, viewer.id, l))) return 'own';
  return 'ok';
}

/** The buyer's open request to this listing from the last 30 days, if any. */
export async function openRequest(deps: Pick<Deps, 'db' | 'now'>, buyerId: string, listingId: string): Promise<LeadRow | undefined> {
  const since = new Date(deps.now().getTime() - LEAD.againDays * DAY);
  const [row] = await deps.db
    .select()
    .from(leads)
    .where(and(eq(leads.buyerId, buyerId), eq(leads.listingId, listingId), ne(leads.status, 'withdrawn'), gte(leads.createdAt, since)))
    .orderBy(desc(leads.createdAt))
    .limit(1);
  return row;
}

export type SendResult =
  | { kind: 'ok'; publicId: string }
  | { kind: 'invalid'; errors: FieldError[] }
  | { kind: 'already'; publicId: string }
  | { kind: 'too_many'; retryAfterSec: number }
  | { kind: 'closed' };

/** What the buyer shares, encrypted: name and email from the account, the rest from the form. */
export async function sealDetails(deps: Deps, viewer: Viewer, form: LeadForm): Promise<string | null> {
  const me = await recipientOf(deps, viewer.id);
  if (!me) return null;
  const details: LeadDetails = {
    name: viewer.displayName ?? me.firstName,
    email: me.email,
    company: tidyText(form.company),
    phone: tidyPhone(form.phone) ?? '',
    message: tidyText(form.message),
    size: form.size,
    language: form.language,
  };
  return deps.keys.encrypt(JSON.stringify(details));
}

export async function sendLead(deps: Deps, viewer: Viewer, l: ListingRow, form: LeadForm): Promise<SendResult> {
  if ((await canAsk(deps, viewer, l)) !== 'ok' || viewer.kind !== 'member') return { kind: 'closed' };
  const errors = checkLead(form, l.attributes.languages ?? []);
  if (errors.length) return { kind: 'invalid', errors };
  const now = deps.now();
  const already = await openRequest(deps, viewer.id, l.id);
  if (already) return { kind: 'already', publicId: already.publicId };
  const limit = await hitLimit(deps.db, `lead:${viewer.id}`, LEAD.perDay, 86_400, now);
  if (!limit.ok) return { kind: 'too_many', retryAfterSec: limit.retryAfterSec };
  const detailsEnc = await sealDetails(deps, viewer, form);
  if (!detailsEnc) return { kind: 'closed' };
  return deps.db.transaction(async (tx) => {
    const id = uuidv7(now.getTime());
    const publicId = randomId(6);
    await lockHosts(tx, l.vendorId!);
    const hours = await leadHoursOf(tx, l.vendorId!);
    const full = await fullToday(tx, l.vendorId!, hours?.zone ?? 'UTC', now);
    const goes = await routeLead(tx, l.vendorId!, { size: form.size, language: form.language, listingId: l.id }, (p) => !full.has(p));
    const passAt = goes ? passTime(hours, goes.others, now) : null;
    await tx.insert(leads).values({ id, publicId, listingId: l.id, vendorId: l.vendorId!, buyerId: viewer.id, assignedTo: goes?.to, passAt, passRule: passAt ? goes!.ruleId : null, kind: form.kind as LeadRow['kind'], detailsEnc, createdAt: now, updatedAt: now });
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'lead.sent', target: `listing:${l.id}`, detail: { lead: publicId, kind: form.kind } }, now);
    if (goes) await audit(tx, { actorId: null, actorKind: 'system', action: 'lead.assigned', target: `listing:${l.id}`, detail: { lead: publicId, to: goes.to, rule: goes.ruleId } }, now);
    await emit(tx, 'lead.created', { leadId: id, to: goes?.to }, now);
    return { kind: 'ok' as const, publicId };
  });
}

export async function detailsIn(deps: Pick<Deps, 'keys'>, row: LeadRow): Promise<LeadDetails | null> {
  return row.detailsEnc ? (JSON.parse(await deps.keys.decrypt(row.detailsEnc)) as LeadDetails) : null;
}

const noteIn = async (deps: Pick<Deps, 'keys'>, row: LeadRow): Promise<string> => (row.noteEnc ? deps.keys.decrypt(row.noteEnc) : '');

/** The requests a buyer sent, newest first, with what the business did. */
export async function myRequests(deps: Pick<Deps, 'db'>, buyerId: string) {
  const rows = await deps.db.select().from(leads).where(eq(leads.buyerId, buyerId)).orderBy(desc(leads.createdAt)).limit(100);
  const [list, booked] = await Promise.all([listingsByIds(deps.db, [...new Set(rows.map((r) => r.listingId))]), deps.db.select().from(demos).where(eq(demos.buyerId, buyerId))]);
  const ls = new Map(list.map((l) => [l.id, l]));
  const at = new Map(booked.map((d) => [d.leadId, { publicId: d.publicId, startsAt: d.startsAt, cancelled: d.status === 'cancelled' }]));
  return rows.map((r) => ({ demo: at.get(r.id) ?? null, ref: leadRef(r.publicId), publicId: r.publicId, kind: r.kind, status: r.status, createdAt: r.createdAt, product: ls.get(r.listingId)?.name ?? 'A product', slug: ls.get(r.listingId)?.slug ?? '', business: ls.get(r.listingId)?.companyName ?? 'the business' }));
}

/** The buyer takes a request back: the business loses their details at once. */
export async function withdrawLead(deps: Deps, buyerId: string, publicId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(leads)
      .set({ status: 'withdrawn', ...WIPED, wipedAt: now, updatedAt: now })
      .where(and(eq(leads.publicId, publicId), eq(leads.buyerId, buyerId), ne(leads.status, 'withdrawn')))
      .returning({ id: leads.id, listingId: leads.listingId });
    if (!row) return false;
    const demo = await dropDemoOf(tx, row.id, now);
    await audit(tx, { actorId: buyerId, actorKind: 'user', action: 'lead.withdrawn', target: `listing:${row.listingId}`, detail: { lead: publicId, demo } }, now);
    return true;
  });
}

/** Owners and admins see every request, an editor those given to them. The rest see that requests exist, never who sent them. */
export type LeadAccess = 'all' | 'mine' | 'count';

export async function leadAccess(deps: Deps, userId: string, l: ListingRow): Promise<LeadAccess | null> {
  const role = await roleFor(deps, userId, l);
  if (!role) return null;
  return LEAD_ROLES.has(role) ? 'all' : canEditListing(role) ? 'mine' : 'count';
}

/** `only` keeps it to the requests this person has. */
export async function leadsOf(deps: Deps, listingId: string, only?: string) {
  const rows = await deps.db.select().from(leads).where(and(eq(leads.listingId, listingId), only ? eq(leads.assignedTo, only) : undefined)).orderBy(desc(leads.createdAt)).limit(200);
  const at = new Map((await deps.db.select().from(demos).where(eq(demos.listingId, listingId))).map((d) => [d.leadId, { publicId: d.publicId, startsAt: d.startsAt, cancelled: d.status === 'cancelled' }]));
  return Promise.all(rows.map(async (r) => ({ ref: leadRef(r.publicId), publicId: r.publicId, demo: at.get(r.id) ?? null, kind: r.kind, status: r.status, createdAt: r.createdAt, assignedTo: r.assignedTo, followUpOn: r.followUpOn, details: await detailsIn(deps, r) })));
}

/**
 * One page of a business's requests for its own system, newest first. As on the page, a request the buyer took back or
 * whose year is over keeps its place without their details; the team's private note never leaves.
 */
export async function leadsPage(deps: Deps, o: { vendorId: string; listingIds: string[]; status?: LeadStatus; after?: { at: Date; id: string }; limit: number }) {
  if (!o.listingIds.length) return { items: [], more: false };
  const after = o.after;
  const rows = await deps.db
    .select()
    .from(leads)
    .where(
      and(
        eq(leads.vendorId, o.vendorId),
        inArray(leads.listingId, o.listingIds),
        o.status ? eq(leads.status, o.status) : undefined,
        after ? or(lt(leads.createdAt, after.at), and(eq(leads.createdAt, after.at), lt(leads.publicId, after.id))) : undefined,
      ),
    )
    .orderBy(desc(leads.createdAt), desc(leads.publicId))
    .limit(o.limit + 1);
  const items = await Promise.all(rows.slice(0, o.limit).map(async (r) => ({ publicId: r.publicId, ref: leadRef(r.publicId), listingId: r.listingId, kind: r.kind, status: r.status, createdAt: r.createdAt, details: await detailsIn(deps, r) })));
  return { items, more: rows.length > o.limit };
}

export async function leadCount(db: Db, listingId: string): Promise<{ all: number; fresh: number }> {
  const rows = await db.select({ status: leads.status }).from(leads).where(eq(leads.listingId, listingId));
  return { all: rows.length, fresh: rows.filter((r) => r.status === 'new').length };
}

export async function leadOf(deps: Deps, listingId: string, publicId: string, only?: string) {
  const [r] = await deps.db.select().from(leads).where(and(eq(leads.listingId, listingId), eq(leads.publicId, publicId), only ? eq(leads.assignedTo, only) : undefined));
  if (!r) return null;
  const [d] = await deps.db.select({ publicId: demos.publicId, startsAt: demos.startsAt, status: demos.status }).from(demos).where(eq(demos.leadId, r.id));
  return { ref: leadRef(r.publicId), publicId: r.publicId, demo: d ? { publicId: d.publicId, startsAt: d.startsAt, cancelled: d.status === 'cancelled' } : null, passAt: r.passAt, kind: r.kind, status: r.status, createdAt: r.createdAt, updatedAt: r.updatedAt, assignedTo: r.assignedTo, followUpOn: r.followUpOn, note: await noteIn(deps, r), details: await detailsIn(deps, r) };
}

export async function setLeadStatus(deps: Deps, userId: string, listingId: string, publicId: string, status: LeadStatus, only?: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(leads)
      .set({ status, statusBy: userId, passAt: null, updatedAt: now, ...(isOpen(status) ? {} : { followUpOn: null }) })
      .where(and(only ? eq(leads.assignedTo, only) : undefined, eq(leads.listingId, listingId), eq(leads.publicId, publicId), ne(leads.status, 'withdrawn'), isNotNull(leads.detailsEnc)))
      .returning({ id: leads.id });
    if (!row) return false;
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'lead.status', target: `listing:${listingId}`, detail: { lead: publicId, status } }, now);
    return true;
  });
}

/** What an automation may say about a request: that it came and what for, never who sent it. */
export async function leadSummary(db: Db, id: string): Promise<{ listingId: string; ref: string; publicId: string; kind: string; withdrawn: boolean } | null> {
  const [r] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
  return r ? { listingId: r.listingId, ref: leadRef(r.publicId), publicId: r.publicId, kind: LEAD_KIND_LABEL[r.kind], withdrawn: r.status === 'withdrawn' } : null;
}

/** Whether the product page shows Ask for a demo: a claimed page whose business hasn't turned requests off. */
export async function requestsOpen(db: Db, l: Pick<ListingRow, 'id' | 'state' | 'vendorId'>): Promise<boolean> {
  return l.state === 'claimed' && !!l.vendorId && !(await isPaused(db, l.id));
}

export async function isPaused(db: Db, listingId: string): Promise<boolean> {
  return (await db.select({ id: leadPauses.listingId }).from(leadPauses).where(eq(leadPauses.listingId, listingId))).length > 0;
}

export async function pauseLeads(deps: Deps, userId: string, listingId: string, paused: boolean): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    if (paused) await tx.insert(leadPauses).values({ listingId, pausedBy: userId, createdAt: now }).onConflictDoNothing();
    else await tx.delete(leadPauses).where(eq(leadPauses.listingId, listingId));
    await audit(tx, { actorId: userId, actorKind: 'user', action: paused ? 'leads.paused' : 'leads.resumed', target: `listing:${listingId}` }, now);
    // The product page shows the button or not, so its cached copy goes.
    await emit(tx, 'listing.changed', { listingId }, now);
  });
}

/** A year after a request, its details go; the business keeps that a request came, and its status. */
export async function sweepLeads(deps: Pick<Deps, 'db' | 'now'>): Promise<number> {
  const now = deps.now();
  const gone = await deps.db
    .update(leads)
    .set({ ...WIPED, wipedAt: now })
    .where(and(isNotNull(leads.detailsEnc), lt(leads.createdAt, new Date(now.getTime() - LEAD.keepDays * DAY))))
    .returning({ id: leads.id });
  return gone.length;
}

export async function leadsExport(deps: Deps, buyerId: string) {
  const rows = await deps.db.select().from(leads).where(eq(leads.buyerId, buyerId)).orderBy(desc(leads.createdAt));
  const ls = new Map((await listingsByIds(deps.db, [...new Set(rows.map((r) => r.listingId))])).map((l) => [l.id, l.name]));
  const demoOf = new Map((await deps.db.select().from(demos).where(eq(demos.buyerId, buyerId))).map((d) => [d.leadId, { starts: d.startsAt.toISOString(), ends: d.endsAt.toISOString(), status: d.status, businessSaid: d.outcome, youSaid: d.buyerSays }]));
  return Promise.all(
    rows.map(async (r) => ({ request: leadRef(r.publicId), product: ls.get(r.listingId) ?? '', kind: LEAD_KIND_LABEL[r.kind], status: r.status, sent: r.createdAt.toISOString(), details: await detailsIn(deps, r), businessNote: await noteIn(deps, r), followUpOn: r.followUpOn, demo: demoOf.get(r.id) ?? null })),
  );
}

/** Erasing an account: every request it sent loses its details and its link to the person. */
export async function eraseLeadsOf(tx: Db, buyerId: string, now: Date): Promise<number> {
  for (const { id } of await tx.select({ id: leads.id }).from(leads).where(eq(leads.buyerId, buyerId))) await dropDemoOf(tx, id, now);
  await tx.update(demos).set({ buyerId: null }).where(eq(demos.buyerId, buyerId));
  const rows = await tx.update(leads).set({ buyerId: null, ...WIPED, wipedAt: now, updatedAt: now }).where(eq(leads.buyerId, buyerId)).returning({ id: leads.id });
  return rows.length;
}

async function tellAssignee(deps: Deps, row: LeadRow, l: ListingRow, details: LeadDetails, userId: string): Promise<void> {
  const [to, role] = await Promise.all([recipientOf(deps, userId), roleFor(deps, userId, l)]);
  if (!to || !canEditListing(role)) return;
  await sendEmail(deps, to.email, 'H18', {
    firstName: to.firstName,
    product: l.name,
    name: details.name,
    company: details.company || 'not given',
    wants: LEAD_KIND_LABEL[row.kind],
    path: `/business/listings/${l.slug}/leads/${row.publicId}`,
    answerBy: row.passAt ? emailMoment(row.passAt) : '',
  });
}

export const leadMailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // A booked demo sends its own emails. H18 to whoever a rule gave it to, H01 to the business's other owners and admins, H03 to the buyer.
  'lead.created': async (deps, p) => {
    if (p.booked) return;
    const [row] = await deps.db.select().from(leads).where(eq(leads.id, String(p.leadId)));
    if (!row?.detailsEnc || !row.buyerId) return;
    const [l, details] = await Promise.all([listingById(deps.db, row.listingId), detailsIn(deps, row)]);
    if (!l || !details) return;
    const goesTo = p.to && p.to === row.assignedTo ? String(p.to) : null;
    if (goesTo) await tellAssignee(deps, row, l, details, goesTo);
    const ids = (await leadHandlers(deps, row.vendorId)).filter((id) => id !== goesTo);
    for (const id of ids) {
      const to = await recipientOf(deps, id);
      if (to) {
        await sendEmail(deps, to.email, 'H01', {
          firstName: to.firstName,
          product: l.name,
          name: details.name,
          company: details.company || 'not given',
          wants: LEAD_KIND_LABEL[row.kind],
          path: `/business/listings/${l.slug}/leads/${row.publicId}`,
        });
      }
    }
    const buyer = await recipientOf(deps, row.buyerId);
    const hours = await leadHoursOf(deps.db, row.vendorId);
    const opens = hours && opensAt(hours.week, hours.zone, deps.now());
    if (buyer) await sendEmail(deps, buyer.email, 'H03', { firstName: buyer.firstName, business: l.companyName, product: l.name, wants: LEAD_KIND_LABEL[row.kind].toLowerCase(), opens: opens ? emailMoment(opens) : '' });
  },
  // H18 to the person someone gave it to, if they still have it.
  'lead.assigned': async (deps, p) => {
    const [row] = await deps.db.select().from(leads).where(eq(leads.id, String(p.leadId)));
    if (!row || row.assignedTo !== p.to) return;
    const [l, details] = await Promise.all([listingById(deps.db, row.listingId), detailsIn(deps, row)]);
    if (l && details) await tellAssignee(deps, row, l, details, row.assignedTo!);
  },
};
