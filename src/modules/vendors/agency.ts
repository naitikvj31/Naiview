/**
 * Agencies (C05, J05): signing up, asking a business for access, what its owner allows, and every way access ends.
 * What an agency person may open is decided in agency-gate.ts. Locks go agency, then person, then access, then the audit log.
 */
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import type { Viewer } from '../../platform/http/context';
import { audit, auditByAccess, type AuditRow, emit, hitLimit } from '../../platform/store';
import { formatDate, hostBelongsTo } from '../../platform/text';
import { type ListingRow, listingsByIds, listingsOfVendor } from '../catalog';
import { accountFacts, teammates } from '../identity';
import { AGENCY, checkAgencyForm, checkAsk, checkReason, type EndedHow, logWords, type Task } from './agency-domain';
import * as repo from './repo';
import { agencies, agencyAccess, agencyMembers, vendorMembers, vendors } from './tables';

const DAY = 86_400_000;
const after = (now: Date, days: number) => new Date(now.getTime() + days * DAY);
export type AgencyRow = typeof agencies.$inferSelect;
export type AccessRow = typeof agencyAccess.$inferSelect;
const LIVE = ['waiting', 'active'];

/** Access past its end, or a request past its answer date, counts as over before the hourly sweep gets to it. */
const isOn = (a: AccessRow, now: Date) => a.status === 'active' && a.endsAt !== null && a.endsAt > now;
const isWaiting = (a: AccessRow, now: Date) => a.status === 'waiting' && a.answerBy > now;
const onNow = (now: Date) => and(eq(agencyAccess.status, 'active'), gt(agencyAccess.endsAt, now));

export interface Seat {
  agency: AgencyRow;
  role: 'owner' | 'member';
  status: 'active' | 'requested';
}

/** The person's place at an agency. Someone whose email has left the agency's domain has none. */
export async function seatOf(db: Db, viewer: Pick<Viewer, 'id' | 'emailDomain'>): Promise<Seat | null> {
  const [r] = await db
    .select({ m: agencyMembers, a: agencies })
    .from(agencyMembers)
    .innerJoin(agencies, eq(agencies.id, agencyMembers.agencyId))
    .where(and(eq(agencyMembers.userId, viewer.id), inArray(agencyMembers.status, ['active', 'requested']), eq(agencies.status, 'active')))
    .limit(1);
  if (!r || !hostBelongsTo(viewer.emailDomain, r.a.domain)) return null;
  return { agency: r.a, role: r.m.role as Seat['role'], status: r.m.status as Seat['status'] };
}

/** The access this person's agency has to a business now, or null. */
export async function accessTo(db: Db, seat: Seat, vendorId: string, now: Date): Promise<AccessRow | null> {
  if (seat.status !== 'active') return null;
  const [a] = await db.select().from(agencyAccess).where(and(eq(agencyAccess.agencyId, seat.agency.id), eq(agencyAccess.vendorId, vendorId), onNow(now))).limit(1);
  return a ?? null;
}

/** The same, read again under a lock in the transaction that writes: ending access and a change can't pass each other. */
export async function holdAccess(tx: Db, a: AccessRow, userId: string, task: Task, now: Date): Promise<boolean> {
  const [g] = await tx.select({ id: agencies.id }).from(agencies).where(and(eq(agencies.id, a.agencyId), eq(agencies.status, 'active'))).for('share');
  if (!g) return false;
  const [m] = await tx
    .select({ id: agencyMembers.userId })
    .from(agencyMembers)
    .where(and(eq(agencyMembers.agencyId, a.agencyId), eq(agencyMembers.userId, userId), eq(agencyMembers.status, 'active')))
    .for('share');
  if (!m) return false;
  const [row] = await tx.select().from(agencyAccess).where(and(eq(agencyAccess.id, a.id), onNow(now))).for('share');
  return !!row?.tasks.includes(task);
}

// ---- Signing up and the agency's own people ---------------------------------------------------------------

export type SignUp = { kind: 'ok' } | { kind: 'invalid'; errors: FieldError[] };

const invalid = (field: string, message: string): SignUp => ({ kind: 'invalid', errors: [{ field, message }] });

/** The agency already at this person's email domain, for the page to offer joining it. */
export async function agencyAtDomain(db: Db, emailDomain: string): Promise<AgencyRow | null> {
  const parts = emailDomain.toLowerCase().split('.');
  const domains = parts.slice(0, -1).map((_, i) => parts.slice(i).join('.'));
  if (!domains.length) return null;
  const rows = await db.select().from(agencies).where(inArray(agencies.domain, domains));
  return rows.sort((a, b) => b.domain.length - a.domain.length)[0] ?? null;
}

export async function createAgency(deps: Deps, viewer: Viewer, form: { name: string; website: string }): Promise<SignUp> {
  const checked = checkAgencyForm(form, viewer.emailDomain);
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [old] = await tx.select().from(agencies).where(eq(agencies.domain, checked.domain)).for('update');
    if (old?.status === 'removed') return invalid('website', 'NaiView removed the agency at this website. Contact support if you think that’s wrong.');
    if (old?.status === 'active') return invalid('website', `${old.name} is already set up at ${old.domain}. Ask to join it instead.`);
    const id = old?.id ?? uuidv7(now.getTime());
    if (old) await tx.update(agencies).set({ name: checked.name, status: 'active', endedAt: null }).where(eq(agencies.id, id));
    else {
      const made = await tx.insert(agencies).values({ id, name: checked.name, domain: checked.domain, createdAt: now }).onConflictDoNothing().returning({ id: agencies.id });
      if (!made.length) return invalid('website', `An agency is already set up at ${checked.domain}. Ask to join it instead.`);
    }
    if (!(await takeSeat(tx, id, viewer.id, 'owner', 'active', now))) return invalid('name', 'You already have a place at an agency.');
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'agency.created', target: `agency:${id}`, detail: { domain: checked.domain } }, now);
    return { kind: 'ok' } as SignUp;
  });
}

/** Gives someone a place, or false when they have one already. */
async function takeSeat(tx: Db, agencyId: string, userId: string, role: 'owner' | 'member', status: 'active' | 'requested', now: Date): Promise<boolean> {
  // Two tabs at once: the person's lock lets only one of them look and write at a time.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`agency-seat:${userId}`}))`);
  const [has] = await tx.select({ id: agencyMembers.userId }).from(agencyMembers).where(and(eq(agencyMembers.userId, userId), inArray(agencyMembers.status, ['active', 'requested']))).limit(1);
  if (has) return false;
  const seat = { role, status, createdAt: now, leftAt: null };
  await tx.insert(agencyMembers).values({ agencyId, userId, ...seat }).onConflictDoUpdate({ target: [agencyMembers.agencyId, agencyMembers.userId], set: seat });
  return true;
}

/** Someone else with an email at the agency's domain asks to join; an owner there lets them in. */
export async function askToJoin(deps: Deps, viewer: Viewer): Promise<boolean> {
  const found = await agencyAtDomain(deps.db, viewer.emailDomain);
  if (!found) return false;
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [a] = await tx.select().from(agencies).where(and(eq(agencies.id, found.id), eq(agencies.status, 'active'))).for('share');
    if (!a || !(await takeSeat(tx, a.id, viewer.id, 'member', 'requested', now))) return false;
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'agency.join_asked', target: `agency:${a.id}` }, now);
    return true;
  });
}

export type PersonAct = 'approve' | 'decline' | 'remove' | 'owner';
export type PersonResult = 'ok' | 'gone' | 'full';

/** An owner of the agency changes someone's place; anyone may take away their own. The last owner can't leave: they close the agency. */
export async function changePerson(deps: Deps, seat: Seat, byId: string, userId: string, act: PersonAct): Promise<PersonResult> {
  const now = deps.now();
  const self = byId === userId;
  if (seat.status !== 'active' || (self ? act !== 'remove' : seat.role !== 'owner')) return 'gone';
  return deps.db.transaction(async (tx) => {
    const [a] = await tx.select().from(agencies).where(and(eq(agencies.id, seat.agency.id), eq(agencies.status, 'active'))).for('update');
    if (!a) return 'gone';
    const people = await tx.select().from(agencyMembers).where(and(eq(agencyMembers.agencyId, a.id), inArray(agencyMembers.status, ['active', 'requested']))).for('update');
    const by = people.find((p) => p.userId === byId);
    const who = people.find((p) => p.userId === userId);
    const owners = people.filter((p) => p.status === 'active' && p.role === 'owner');
    if (by?.status !== 'active' || !who || (!self && by.role !== 'owner')) return 'gone';
    if (who.status !== (act === 'approve' || act === 'decline' ? 'requested' : 'active')) return 'gone';
    if (act === 'approve' && people.filter((p) => p.status === 'active').length >= AGENCY.peopleMax) return 'full';
    if (act === 'remove' && who.role === 'owner' && (!self || owners.length < 2)) return 'gone';
    const set = act === 'approve' ? { status: 'active' } : act === 'owner' ? { role: 'owner' } : { status: 'removed', leftAt: now };
    await tx.update(agencyMembers).set(set).where(and(eq(agencyMembers.agencyId, a.id), eq(agencyMembers.userId, userId)));
    const action = { approve: 'agency.person_approved', decline: 'agency.person_declined', remove: 'agency.person_removed', owner: 'agency.owner_added' }[act];
    await audit(tx, { actorId: byId, actorKind: 'user', action, target: `agency:${a.id}`, detail: { userId } }, now);
    return 'ok';
  });
}

/** Ends every request and access an agency has. Inside a transaction that holds the agency's row. */
async function endAll(tx: Db, agencyId: string, how: 'removed' | 'closed', by: { id: string | null; kind: 'user' | 'staff' | 'system' }, now: Date): Promise<string[]> {
  const rows = await tx.select().from(agencyAccess).where(and(eq(agencyAccess.agencyId, agencyId), inArray(agencyAccess.status, LIVE))).orderBy(asc(agencyAccess.id)).for('update');
  const told: string[] = [];
  for (const a of rows) {
    const waiting = a.status === 'waiting';
    await tx.update(agencyAccess).set({ status: waiting ? 'withdrawn' : 'ended', endedAt: now, endedHow: how }).where(eq(agencyAccess.id, a.id));
    await audit(tx, { actorId: by.id, actorKind: by.kind, action: waiting ? 'agency.ask_withdrawn' : 'agency.access_ended', target: `vendor:${a.vendorId}`, detail: { agencyAccess: a.id, how } }, now);
    if (!waiting) told.push(a.id);
  }
  return told;
}

export async function closeAgency(deps: Deps, seat: Seat, userId: string): Promise<boolean> {
  if (seat.role !== 'owner' || seat.status !== 'active') return false;
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [a] = await tx.select().from(agencies).where(and(eq(agencies.id, seat.agency.id), eq(agencies.status, 'active'))).for('update');
    if (!a) return false;
    await shut(tx, a.id, { id: userId, kind: 'user' }, now);
    return true;
  });
}

async function shut(tx: Db, agencyId: string, by: { id: string | null; kind: 'user' | 'system' }, now: Date): Promise<void> {
  await tx.update(agencies).set({ status: 'closed', endedAt: now }).where(eq(agencies.id, agencyId));
  await tx.update(agencyMembers).set({ status: 'removed', leftAt: now }).where(and(eq(agencyMembers.agencyId, agencyId), inArray(agencyMembers.status, ['active', 'requested'])));
  for (const id of await endAll(tx, agencyId, 'closed', by, now)) await emit(tx, 'agency.access_ended', { accessId: id }, now);
  await audit(tx, { actorId: by.id, actorKind: by.kind, action: 'agency.closed', target: `agency:${agencyId}` }, now);
}

/** An erased account loses its place at once. An agency left with no owner closes, and its clients hear. */
export async function leaveAgencies(tx: Db, userId: string, now: Date): Promise<void> {
  const mine = await tx.select().from(agencyMembers).where(eq(agencyMembers.userId, userId)).orderBy(asc(agencyMembers.agencyId));
  for (const m of mine) {
    const [a] = await tx.select().from(agencies).where(eq(agencies.id, m.agencyId)).for('update');
    await tx.delete(agencyMembers).where(and(eq(agencyMembers.agencyId, m.agencyId), eq(agencyMembers.userId, userId)));
    if (a?.status !== 'active' || m.status !== 'active' || m.role !== 'owner') continue;
    const [other] = await tx.select({ id: agencyMembers.userId }).from(agencyMembers).where(and(eq(agencyMembers.agencyId, m.agencyId), eq(agencyMembers.status, 'active'), eq(agencyMembers.role, 'owner'))).limit(1);
    if (!other) await shut(tx, m.agencyId, { id: null, kind: 'system' }, now);
  }
}

// ---- Asking a business ------------------------------------------------------------------------------------

export type AskBlock = 'not_claimed' | 'own_site' | 'on_team' | 'waiting' | 'working' | 'too_soon' | 'full' | 'waiting_full';

/** Why this agency can't ask this business now, or null when it can. */
async function askBlock(db: Db, seat: Seat, userId: string, l: ListingRow, now: Date): Promise<{ why: AskBlock; until?: Date } | null> {
  if (l.state !== 'claimed' || !l.vendorId || !(await repo.hasActiveOwner(db, l.vendorId))) return { why: 'not_claimed' };
  const vendor = await repo.vendorById(db, l.vendorId);
  if (vendor && (hostBelongsTo(vendor.domain, seat.agency.domain) || hostBelongsTo(seat.agency.domain, vendor.domain))) return { why: 'own_site' };
  const m = await repo.membership(db, l.vendorId, userId);
  if (m && m.status !== 'removed') return { why: 'on_team' };
  const all = await db.select().from(agencyAccess).where(and(eq(agencyAccess.agencyId, seat.agency.id), or(eq(agencyAccess.vendorId, l.vendorId), inArray(agencyAccess.status, LIVE)))).orderBy(desc(agencyAccess.askedAt));
  const here = all.filter((a) => a.vendorId === l.vendorId);
  if (here.some((a) => isWaiting(a, now))) return { why: 'waiting' };
  if (here.some((a) => isOn(a, now))) return { why: 'working' };
  const no = here.find((a) => a.status === 'declined' && a.endedAt && after(a.endedAt, AGENCY.askAgainDays) > now);
  if (no) return { why: 'too_soon', until: after(no.endedAt!, AGENCY.askAgainDays) };
  if (all.filter((a) => isOn(a, now)).length >= AGENCY.clientsMax) return { why: 'full' };
  if (all.filter((a) => isWaiting(a, now)).length >= AGENCY.waitingMax) return { why: 'waiting_full' };
  return null;
}

export function blockWords(b: { why: AskBlock; until?: Date }, l: ListingRow): string {
  switch (b.why) {
    case 'not_claimed':
      return `Nobody at ${l.companyName} has claimed ${l.name} yet, so there’s no owner to ask. They can claim it free with a work email.`;
    case 'own_site':
      return `${l.name} is at your own agency’s website. Claim it as its owner instead.`;
    case 'on_team':
      return `You’re already on ${l.companyName}’s team on NaiView, or asking to join it.`;
    case 'waiting':
      return `Your request to ${l.companyName} is waiting for an answer.`;
    case 'working':
      return `You already work with ${l.companyName}.`;
    case 'too_soon':
      return `${l.companyName} turned your last request down. You can ask again from ${formatDate(b.until!)}.`;
    case 'full':
      return `An agency can work with ${AGENCY.clientsMax} businesses at a time, and you do.`;
    case 'waiting_full':
      return `You have ${AGENCY.waitingMax} requests waiting, the most at one time. Wait for an answer, or take one back.`;
  }
}

export const canAsk = (deps: Pick<Deps, 'db' | 'now'>, seat: Seat, userId: string, l: ListingRow) => askBlock(deps.db, seat, userId, l, deps.now());

export type AskResult = { kind: 'sent'; id: string } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'refused'; message: string } | { kind: 'too_many' };

export async function askAccess(deps: Deps, seat: Seat, viewer: Viewer, l: ListingRow, form: { reason: string; tasks: Task[] }): Promise<AskResult> {
  const now = deps.now();
  const checked = checkAsk(form);
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  if (!(await hitLimit(deps.db, `agency-ask:${seat.agency.id}`, AGENCY.asksPerDay, 86_400, now)).ok) return { kind: 'too_many' };
  return deps.db.transaction(async (tx) => {
    // The agency's row makes its people ask one at a time, so the checks below hold when the request is saved.
    const [a] = await tx.select().from(agencies).where(and(eq(agencies.id, seat.agency.id), eq(agencies.status, 'active'))).for('update');
    const [m] = await tx.select().from(agencyMembers).where(and(eq(agencyMembers.agencyId, seat.agency.id), eq(agencyMembers.userId, viewer.id), eq(agencyMembers.status, 'active'))).for('share');
    if (!a || !m) return { kind: 'refused', message: 'You no longer have a place at this agency.' } as AskResult;
    const block = await askBlock(tx, seat, viewer.id, l, now);
    if (block) return { kind: 'refused', message: blockWords(block, l) } as AskResult;
    await settleOverdue(tx, now, and(eq(agencyAccess.agencyId, a.id), eq(agencyAccess.vendorId, l.vendorId!)));
    const id = uuidv7(now.getTime());
    await tx.insert(agencyAccess).values({ id, agencyId: a.id, vendorId: l.vendorId!, asked: checked.tasks, reason: checked.reason, askedBy: viewer.id, askedAt: now, answerBy: after(now, AGENCY.requestDays) });
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'agency.asked', target: `vendor:${l.vendorId}`, detail: { agencyAccess: id, tasks: checked.tasks } }, now);
    await emit(tx, 'agency.asked', { accessId: id }, now);
    return { kind: 'sent', id } as AskResult;
  });
}

/** The agency takes its request back, or stops working for a client. */
export async function endOwn(deps: Deps, seat: Seat, userId: string, accessId: string): Promise<'ended' | 'withdrawn' | null> {
  if (seat.status !== 'active') return null;
  return endOne(deps, accessId, { id: userId, how: 'agency' }, eq(agencyAccess.agencyId, seat.agency.id));
}

type Mine = ReturnType<typeof eq>;

async function endOne(deps: Deps, accessId: string, by: { id: string; how: 'owner' | 'agency' }, mine: Mine): Promise<'ended' | 'withdrawn' | null> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [a] = await tx.select().from(agencyAccess).where(and(eq(agencyAccess.id, accessId), mine)).for('update');
    if (!a || !(isOn(a, now) || (by.how === 'agency' && isWaiting(a, now)))) return null;
    const waiting = a.status === 'waiting';
    await tx.update(agencyAccess).set({ status: waiting ? 'withdrawn' : 'ended', endedAt: now, endedHow: by.how }).where(eq(agencyAccess.id, a.id));
    await audit(tx, { actorId: by.id, actorKind: 'user', action: waiting ? 'agency.ask_withdrawn' : 'agency.access_ended', target: `vendor:${a.vendorId}`, detail: { agencyAccess: a.id, how: by.how } }, now);
    if (!waiting) await emit(tx, 'agency.access_ended', { accessId: a.id, by: by.id }, now);
    return waiting ? 'withdrawn' : 'ended';
  });
}

// ---- The business's side ----------------------------------------------------------------------------------

export type OwnerAct = 'approve' | 'decline' | 'tasks' | 'renew' | 'end';
export type OwnerResult = 'ok' | 'not_owner' | 'gone' | 'no_task';

/** An owner answers a request, changes the tasks, renews, or ends access. Each is checked again under a lock. */
export async function ownerDecides(deps: Deps, vendorId: string, ownerId: string, accessId: string, act: OwnerAct, tasks: Task[]): Promise<OwnerResult> {
  const now = deps.now();
  if ((act === 'approve' || act === 'tasks') && !tasks.length) return 'no_task';
  return deps.db.transaction(async (tx) => {
    const [me] = await tx.select().from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, ownerId), eq(vendorMembers.status, 'active'), eq(vendorMembers.role, 'owner'))).for('share');
    if (!me) return 'not_owner';
    const mine = and(eq(agencyAccess.id, accessId), eq(agencyAccess.vendorId, vendorId));
    const [seen] = await tx.select({ agencyId: agencyAccess.agencyId }).from(agencyAccess).where(mine);
    const [agency] = seen ? await tx.select().from(agencies).where(and(eq(agencies.id, seen.agencyId), eq(agencies.status, 'active'))).for('share') : [];
    const [a] = agency ? await tx.select().from(agencyAccess).where(mine).for('update') : [];
    if (!a || !(act === 'approve' || act === 'decline' ? isWaiting(a, now) : isOn(a, now))) return 'gone';
    const said = (action: string, detail: Record<string, unknown> = {}) => audit(tx, { actorId: ownerId, actorKind: 'user', action, target: `vendor:${vendorId}`, detail: { agencyAccess: a.id, ...detail } }, now);
    const save = (set: Partial<typeof agencyAccess.$inferInsert>) => tx.update(agencyAccess).set(set).where(eq(agencyAccess.id, a.id));
    if (act === 'approve') {
      // Only what was asked for: a task nobody asked about is never switched on by a forged field.
      const given = tasks.filter((t) => a.asked.includes(t));
      if (!given.length) return 'no_task';
      await save({ status: 'active', tasks: given, decidedBy: ownerId, startedAt: now, endsAt: after(now, AGENCY.accessDays) });
      await said('agency.approved', { tasks: given });
      await emit(tx, 'agency.approved', { accessId: a.id }, now);
    } else if (act === 'decline') {
      await save({ status: 'declined', decidedBy: ownerId, endedAt: now });
      await said('agency.declined');
      await emit(tx, 'agency.declined', { accessId: a.id }, now);
    } else if (act === 'tasks') {
      if (tasks.join() === a.tasks.join()) return 'ok';
      await save({ tasks });
      await said('agency.tasks_changed', { tasks });
    } else if (act === 'renew') {
      await save({ endsAt: after(now, AGENCY.accessDays), remindedAt: null });
      await said('agency.renewed');
    } else {
      await save({ status: 'ended', endedAt: now, endedHow: 'owner' });
      await said('agency.access_ended', { how: 'owner' });
      await emit(tx, 'agency.access_ended', { accessId: a.id, by: ownerId }, now);
    }
    return 'ok';
  });
}

// ---- What the pages show ----------------------------------------------------------------------------------

export interface AccessLine {
  id: string;
  agencyId: string;
  agency: string;
  domain: string;
  vendorId: string;
  business: string;
  state: 'waiting' | 'on' | 'over';
  how: string;
  asked: Task[];
  tasks: Task[];
  reason: string;
  askedBy: string;
  /** The owner who said yes, by name. */
  givenBy: string | null;
  askedAt: Date;
  answerBy: Date;
  startedAt: Date | null;
  endsAt: Date | null;
  endedAt: Date | null;
  endedHow: EndedHow | null;
}

const LEFT = 'Someone who left';

async function linesWhere(deps: Pick<Deps, 'db' | 'keys' | 'now'>, where: ReturnType<typeof and>): Promise<AccessLine[]> {
  const now = deps.now();
  const rows = await deps.db
    .select({ x: agencyAccess, a: agencies, v: vendors })
    .from(agencyAccess)
    .innerJoin(agencies, eq(agencies.id, agencyAccess.agencyId))
    .innerJoin(vendors, eq(vendors.id, agencyAccess.vendorId))
    .where(where)
    .orderBy(desc(agencyAccess.askedAt))
    .limit(200);
  const people = await teammates(deps, [...new Set(rows.flatMap((r) => [r.x.askedBy, ...(r.x.decidedBy ? [r.x.decidedBy] : [])]))]);
  return rows.map(({ x, a, v }) => ({
    id: x.id,
    agencyId: a.id,
    agency: a.name,
    domain: a.domain,
    vendorId: v.id,
    business: v.name,
    state: isOn(x, now) ? 'on' : isWaiting(x, now) ? 'waiting' : 'over',
    how: x.status,
    asked: x.asked,
    tasks: x.tasks,
    reason: x.reason,
    askedBy: people.get(x.askedBy)?.name ?? LEFT,
    givenBy: x.status === 'declined' || !x.decidedBy ? null : (people.get(x.decidedBy)?.name ?? LEFT),
    askedAt: x.askedAt,
    answerBy: x.answerBy,
    startedAt: x.startedAt,
    endsAt: x.endsAt,
    endedAt: x.endedAt ?? (x.status === 'active' ? x.endsAt : x.status === 'waiting' ? x.answerBy : null),
    endedHow: (x.endedHow as EndedHow | null) ?? null,
  }));
}

export const agenciesOf = (deps: Pick<Deps, 'db' | 'keys' | 'now'>, vendorId: string) => linesWhere(deps, eq(agencyAccess.vendorId, vendorId));
export const clientsOf = (deps: Pick<Deps, 'db' | 'keys' | 'now'>, agencyId: string) => linesWhere(deps, eq(agencyAccess.agencyId, agencyId));

/** The people at each of these agencies now, by name: an owner sees who can get in. */
export async function peopleAt(deps: Pick<Deps, 'db' | 'keys'>, agencyIds: string[]): Promise<Map<string, { id: string; name: string; local: string; role: 'owner' | 'member'; status: 'active' | 'requested'; since: Date }[]>> {
  const out = new Map<string, { id: string; name: string; local: string; role: 'owner' | 'member'; status: 'active' | 'requested'; since: Date }[]>();
  if (!agencyIds.length) return out;
  const rows = await deps.db.select().from(agencyMembers).where(and(inArray(agencyMembers.agencyId, agencyIds), inArray(agencyMembers.status, ['active', 'requested']))).orderBy(asc(agencyMembers.createdAt));
  const people = await teammates(deps, rows.map((r) => r.userId));
  for (const r of rows) {
    const p = people.get(r.userId);
    out.set(r.agencyId, [...(out.get(r.agencyId) ?? []), { id: r.userId, name: p?.name ?? 'Name not given', local: p?.local ?? '', role: r.role as 'owner' | 'member', status: r.status as 'active' | 'requested', since: r.createdAt }]);
  }
  return out;
}

export interface LogLine {
  at: Date;
  /** "Growthwala Digital · Ankit Jain" for the agency's people; the business's own by name. */
  who: string;
  what: string;
  product: string | null;
}

const LOG_SHOWN = 100;

/** Everything done under these accesses, by the agency and by the owners, newest first. */
export async function accessLogOf(deps: Pick<Deps, 'db' | 'keys'>, lines: AccessLine[]): Promise<LogLine[]> {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const rows = await auditByAccess(deps.db, [...byId.keys()], LOG_SHOWN);
  const detail = (r: AuditRow, k: string) => (typeof r.detail[k] === 'string' ? (r.detail[k] as string) : null);
  const [people, products] = await Promise.all([
    teammates(deps, [...new Set(rows.filter((r) => r.actorKind === 'user' && r.actorId).map((r) => r.actorId!))]),
    listingsByIds(deps.db, [...new Set(rows.map((r) => detail(r, 'agencyListing')).filter((x): x is string => !!x))]),
  ]);
  const names = new Map(products.map((p) => [p.id, p.name]));
  return rows.map((r) => {
    const l = byId.get(detail(r, 'agencyAccess')!)!;
    const name = people.get(r.actorId ?? '')?.name ?? LEFT;
    const theirs = detail(r, 'agencyListing') !== null || r.action === 'agency.asked' || r.action === 'agency.ask_withdrawn' || r.detail.how === 'agency' || r.detail.how === 'closed';
    const who = r.actorKind !== 'user' ? 'NaiView' : theirs ? `${l.agency} · ${name}` : name;
    return { at: r.at, who, what: logWords(r.action, r.detail), product: names.get(detail(r, 'agencyListing') ?? '') ?? null };
  });
}

export const productsOf = async (deps: Pick<Deps, 'db'>, vendorId: string) => (await listingsOfVendor(deps.db, vendorId)).filter((l) => l.state !== 'draft');

/** Requests waiting for an answer, for the businesses this person owns. */
export async function agencyAsks(deps: Pick<Deps, 'db' | 'now'>, userId: string): Promise<{ vendorId: string; business: string; agency: string }[]> {
  return deps.db
    .select({ vendorId: vendors.id, business: vendors.name, agency: agencies.name })
    .from(agencyAccess)
    .innerJoin(agencies, eq(agencies.id, agencyAccess.agencyId))
    .innerJoin(vendors, eq(vendors.id, agencyAccess.vendorId))
    .innerJoin(vendorMembers, and(eq(vendorMembers.vendorId, vendors.id), eq(vendorMembers.userId, userId), eq(vendorMembers.role, 'owner'), eq(vendorMembers.status, 'active')))
    .where(and(eq(agencyAccess.status, 'waiting'), gt(agencyAccess.answerBy, deps.now())))
    .orderBy(asc(agencyAccess.askedAt));
}

// ---- Conflicts of interest --------------------------------------------------------------------------------

/**
 * Businesses this person's agency works for, asks to work for, or stopped working for within a year. Their products are
 * off limits for reviews and votes. An email at the agency's domain is enough once a business says yes: nobody gets round
 * it by not signing up here.
 */
export async function clientsInConflict(deps: Pick<Deps, 'db' | 'now'>, userId: string): Promise<string[]> {
  const cutoff = after(deps.now(), -AGENCY.conflictDays);
  const facts = await accountFacts(deps, userId);
  const [seats, atDomain] = await Promise.all([
    deps.db.select({ id: agencyMembers.agencyId }).from(agencyMembers).where(and(eq(agencyMembers.userId, userId), or(isNull(agencyMembers.leftAt), gt(agencyMembers.leftAt, cutoff)))),
    facts ? agencyAtDomain(deps.db, facts.emailDomain) : null,
  ]);
  const joined = seats.map((s) => s.id);
  const ended = and(eq(agencyAccess.status, 'ended'), gt(agencyAccess.endedAt, cutoff));
  const which = joined.length ? [and(inArray(agencyAccess.agencyId, joined), or(inArray(agencyAccess.status, LIVE), ended))] : [];
  // Someone who only shares the domain counts once a business says yes, so nobody blocks their colleagues just by asking.
  if (atDomain && !joined.includes(atDomain.id)) which.push(and(eq(agencyAccess.agencyId, atDomain.id), or(eq(agencyAccess.status, 'active'), ended)));
  if (!which.length) return [];
  const rows = await deps.db.selectDistinct({ v: agencyAccess.vendorId }).from(agencyAccess).where(or(...which));
  return rows.map((r) => r.v);
}

/** Businesses this person can work in now, for noting the networks their team uses. */
export async function clientsNow(deps: Pick<Deps, 'db' | 'now'>, userId: string): Promise<string[]> {
  const rows = await deps.db
    .select({ v: agencyAccess.vendorId })
    .from(agencyAccess)
    .innerJoin(agencyMembers, and(eq(agencyMembers.agencyId, agencyAccess.agencyId), eq(agencyMembers.userId, userId), eq(agencyMembers.status, 'active')))
    .where(onNow(deps.now()));
  return rows.map((r) => r.v);
}

/** The agencies part of a data download. */
export async function agenciesExport(deps: Pick<Deps, 'db'>, userId: string) {
  const [seats, asks] = await Promise.all([
    deps.db.select({ m: agencyMembers, a: agencies }).from(agencyMembers).innerJoin(agencies, eq(agencies.id, agencyMembers.agencyId)).where(eq(agencyMembers.userId, userId)),
    deps.db.select({ x: agencyAccess, v: vendors.name }).from(agencyAccess).innerJoin(vendors, eq(vendors.id, agencyAccess.vendorId)).where(eq(agencyAccess.askedBy, userId)),
  ]);
  return {
    places: seats.map(({ m, a }) => ({ agency: a.name, website: a.domain, role: m.role, status: m.status, since: m.createdAt.toISOString(), left: m.leftAt?.toISOString() ?? null })),
    requests: asks.map(({ x, v }) => ({ business: v, tasks: x.asked, reason: x.reason, askedAt: x.askedAt.toISOString(), status: x.status })),
  };
}

// ---- The desk ---------------------------------------------------------------------------------------------

export interface AgencyLine extends AgencyRow {
  clients: number;
  waiting: number;
  people: number;
}

export async function agencyList(db: Db, now: Date): Promise<AgencyLine[]> {
  const [rows, access, people] = await Promise.all([
    db.select().from(agencies).orderBy(desc(agencies.createdAt)).limit(200),
    db.select({ id: agencyAccess.agencyId, status: agencyAccess.status, n: count() }).from(agencyAccess).where(or(onNow(now), and(eq(agencyAccess.status, 'waiting'), gt(agencyAccess.answerBy, now)))).groupBy(agencyAccess.agencyId, agencyAccess.status),
    db.select({ id: agencyMembers.agencyId, n: count() }).from(agencyMembers).where(eq(agencyMembers.status, 'active')).groupBy(agencyMembers.agencyId),
  ]);
  const n = (id: string, status: string) => access.find((x) => x.id === id && x.status === status)?.n ?? 0;
  return rows.map((a) => ({ ...a, clients: n(a.id, 'active'), waiting: n(a.id, 'waiting'), people: people.find((p) => p.id === a.id)?.n ?? 0 }));
}

export const agencyById = async (db: Db, id: string): Promise<AgencyRow | null> => (await db.select().from(agencies).where(eq(agencies.id, id)).limit(1))[0] ?? null;

export type RemoveResult = { kind: 'removed'; clients: number } | { kind: 'gone' } | { kind: 'invalid'; error: FieldError };

/** The desk removes an agency that broke a rule. Every access ends at once, and every client gets an email. */
export async function removeAgency(deps: Deps, staffId: string, agencyId: string, reason: string): Promise<RemoveResult> {
  const why = checkReason('reason', reason, AGENCY.removeReason);
  if (typeof why !== 'string') return { kind: 'invalid', error: why };
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [a] = await tx.select().from(agencies).where(and(eq(agencies.id, agencyId), eq(agencies.status, 'active'))).for('update');
    if (!a) return { kind: 'gone' } as RemoveResult;
    await tx.update(agencies).set({ status: 'removed', removedBy: staffId, removeReason: why, endedAt: now }).where(eq(agencies.id, a.id));
    const ended = await endAll(tx, a.id, 'removed', { id: staffId, kind: 'staff' }, now);
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'agency.removed', target: `agency:${a.id}`, detail: { reason: why, clients: ended.length } }, now);
    // One event each, so one address that fails never keeps the others waiting.
    for (const accessId of ended) await emit(tx, 'agency.removed_client', { accessId }, now);
    await emit(tx, 'agency.removed', { agencyId: a.id }, now);
    return { kind: 'removed', clients: ended.length } as RemoveResult;
  });
}

/** Undoes a removal made by mistake. Access doesn't come back: each business decides again. */
export async function restoreAgency(deps: Deps, staffId: string, agencyId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [a] = await tx.update(agencies).set({ status: 'active', endedAt: null, removedBy: null, removeReason: null }).where(and(eq(agencies.id, agencyId), eq(agencies.status, 'removed'))).returning({ id: agencies.id });
    if (!a) return false;
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'agency.restored', target: `agency:${a.id}` }, now);
    return true;
  });
}

// ---- Housekeeping -----------------------------------------------------------------------------------------

/** Closes access whose time is up and requests nobody answered. */
async function settleOverdue(tx: Db, now: Date, only?: ReturnType<typeof and>): Promise<{ ended: number; expired: number }> {
  const due = or(and(eq(agencyAccess.status, 'active'), lte(agencyAccess.endsAt, now)), and(eq(agencyAccess.status, 'waiting'), lte(agencyAccess.answerBy, now)));
  const rows = await tx.select().from(agencyAccess).where(and(due, only)).orderBy(asc(agencyAccess.id)).for('update');
  let ended = 0;
  for (const a of rows) {
    const was = a.status === 'active';
    await tx.update(agencyAccess).set({ status: was ? 'ended' : 'expired', endedAt: was ? a.endsAt : a.answerBy, endedHow: 'time' }).where(eq(agencyAccess.id, a.id));
    await audit(tx, { actorId: null, actorKind: 'system', action: was ? 'agency.access_ended' : 'agency.ask_expired', target: `vendor:${a.vendorId}`, detail: { agencyAccess: a.id, how: 'time' } }, now);
    if (was) await emit(tx, 'agency.access_ended', { accessId: a.id }, now);
    if (was) ended++;
  }
  return { ended, expired: rows.length - ended };
}

export async function sweepAgencies(deps: Deps): Promise<{ agencyAccessEnded: number; agencyAsksEnded: number; agencyReminders: number; agencyRecords: number }> {
  const now = deps.now();
  const { ended, expired } = await deps.db.transaction((tx) => settleOverdue(tx, now));
  const agencyReminders = await deps.db.transaction(async (tx) => {
    const soon = await tx.update(agencyAccess).set({ remindedAt: now }).where(and(onNow(now), lte(agencyAccess.endsAt, after(now, AGENCY.remindDays)), isNull(agencyAccess.remindedAt))).returning({ id: agencyAccess.id });
    for (const a of soon) await emit(tx, 'agency.access_soon', { accessId: a.id }, now);
    return soon.length;
  });
  const old = after(now, -AGENCY.keepDays);
  const access = await deps.db.delete(agencyAccess).where(lte(agencyAccess.endedAt, old)).returning({ id: agencyAccess.id });
  const left = await deps.db.delete(agencyMembers).where(lte(agencyMembers.leftAt, old)).returning({ id: agencyMembers.userId });
  // A removed agency's row stays, with no person in it, so the same website can't sign up again.
  const closed = await deps.db
    .delete(agencies)
    .where(and(eq(agencies.status, 'closed'), lte(agencies.endedAt, old), sql`not exists (select 1 from ${agencyAccess} where ${agencyAccess.agencyId} = ${agencies.id})`))
    .returning({ id: agencies.id });
  return { agencyAccessEnded: ended, agencyAsksEnded: expired, agencyReminders, agencyRecords: access.length + left.length + closed.length };
}
