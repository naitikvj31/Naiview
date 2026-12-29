/** A business's team (S11, section 6): who is on it, email invites, join requests, roles and removals. */
import { and, count, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit, hitLimit } from '../../platform/store';
import { formatDate, maskEmail } from '../../platform/text';
import { emailDate, sendEmail } from '../../views/email/send';
import { limitsOf, type PlanId } from '../billing';
import { type ConfirmResult, emailKey, emailKeyOf, findPeople, recipientOf, startConfirmation, teammates, useConfirmation } from '../identity';
import { canChangeMember, canManageTeam, checkTeamInvite, type GivenRole, inviteState, type InviteState, REQUEST_ROLES, ROLE_NAMES, TEAM, type TeamInviteForm, type VendorRole } from './domain';
import * as repo from './repo';
import { domainsOf, syncSessionRules } from './security';
import { teamHandovers, teamInvites, vendorMembers } from './tables';

const DAY = 86_400_000;
const tokenKey = (deps: Pick<Deps, 'keys'>, token: string) => deps.keys.hash('team-invite', token);
const offerKey = (deps: Pick<Deps, 'keys'>, token: string) => deps.keys.hash('team-handover', token);

export interface Team {
  vendor: repo.VendorRow;
  me: { id: string; role: VendorRole };
}

/** The viewer's place on this business's team, if they are active on it. */
export async function teamFor(deps: Pick<Deps, 'db'>, vendorId: string, userId: string): Promise<Team | null> {
  const [m, vendor] = await Promise.all([repo.membership(deps.db, vendorId, userId), repo.vendorById(deps.db, vendorId)]);
  return m?.status === 'active' && vendor ? { vendor, me: { id: userId, role: m.role as VendorRole } } : null;
}

/** Businesses the person is active on, for the team page's chooser. */
export async function teamsActive(deps: Pick<Deps, 'db'>, userId: string): Promise<repo.VendorRow[]> {
  return (await repo.membershipsOf(deps.db, userId)).filter((m) => m.status === 'active').map((m) => m.vendor);
}

export interface TeamView {
  members: { id: string; name: string; local: string; role: VendorRole; since: Date; lastSeenAt: Date | null }[];
  requests: { id: string; name: string; local: string; at: Date }[];
  invites: { id: string; firstName: string; local: string; role: GivenRole; expiresAt: Date }[];
  seatsUsed: number;
  /** The plan, and its team places (billing's limits). */
  plan: PlanId;
  seats: number;
  /** An owner's offer waiting for the admin to accept (F11). */
  handover: { from: string; fromName: string; to: string; toName: string; expiresAt: Date } | null;
}

const openNow = (now: Date) => and(isNull(teamInvites.usedAt), isNull(teamInvites.cancelledAt), gt(teamInvites.expiresAt, now));
const offerOpen = (now: Date) => and(isNull(teamHandovers.usedAt), isNull(teamHandovers.cancelledAt), gt(teamHandovers.expiresAt, now));

/** People and open invites together: each takes a place. */
export async function seatsUsed(db: Db, vendorId: string, now: Date): Promise<number> {
  const [[a], [b]] = await Promise.all([
    db.select({ n: count() }).from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.status, 'active'))),
    db.select({ n: count() }).from(teamInvites).where(and(eq(teamInvites.vendorId, vendorId), openNow(now))),
  ]);
  return (a?.n ?? 0) + (b?.n ?? 0);
}

const ORDER: Record<VendorRole, number> = { owner: 0, admin: 1, editor: 2, analyst: 3, billing: 4 };

export async function teamView(deps: Pick<Deps, 'db' | 'keys' | 'now' | 'config' | 'payments'>, t: Team): Promise<TeamView> {
  const now = deps.now();
  const [rows, invites, used, [offer], limits] = await Promise.all([
    deps.db.select().from(vendorMembers).where(and(eq(vendorMembers.vendorId, t.vendor.id), inArray(vendorMembers.status, ['active', 'requested']))),
    deps.db.select().from(teamInvites).where(and(eq(teamInvites.vendorId, t.vendor.id), openNow(now))).orderBy(teamInvites.createdAt),
    seatsUsed(deps.db, t.vendor.id, now),
    deps.db.select().from(teamHandovers).where(and(eq(teamHandovers.vendorId, t.vendor.id), offerOpen(now))).limit(1),
    limitsOf(deps, t.vendor.id),
  ]);
  const people = await teammates(deps, rows.map((r) => r.userId));
  const person = (id: string) => ({ name: people.get(id)?.name ?? 'Name not given', local: people.get(id)?.local ?? '' });
  return {
    members: rows
      .filter((r) => r.status === 'active')
      .map((r) => ({ id: r.userId, ...person(r.userId), role: r.role as VendorRole, since: r.createdAt, lastSeenAt: people.get(r.userId)?.lastSeenAt ?? null }))
      .sort((a, b) => ORDER[a.role] - ORDER[b.role] || a.name.localeCompare(b.name)),
    requests: rows.filter((r) => r.status === 'requested').map((r) => ({ id: r.userId, ...person(r.userId), at: r.createdAt })),
    invites: await Promise.all(invites.map(async (i) => ({ id: i.id, firstName: await deps.keys.decrypt(i.firstNameEnc), local: (await deps.keys.decrypt(i.emailEnc)).split('@')[0]!, role: i.role as GivenRole, expiresAt: i.expiresAt }))),
    seatsUsed: used,
    plan: limits.plan,
    seats: limits.seats,
    handover: offer ? { from: offer.fromUser, fromName: person(offer.fromUser).name, to: offer.toUser, toName: person(offer.toUser).name, expiresAt: offer.expiresAt } : null,
  };
}

/** Active people on a business, to choose who an automation emails. */
export async function teamMembers(deps: Pick<Deps, 'db' | 'keys'>, vendorId: string): Promise<{ id: string; name: string; role: VendorRole }[]> {
  const rows = await deps.db.select().from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.status, 'active')));
  const people = await teammates(deps, rows.map((r) => r.userId));
  return rows
    .map((r) => ({ id: r.userId, name: people.get(r.userId)?.name ?? 'Name not given', role: r.role as VendorRole }))
    .sort((a, b) => ORDER[a.role] - ORDER[b.role] || a.name.localeCompare(b.name));
}

/** Active people on a business, by name and role only: what NaiView support may see with permission (Y05). */
export async function teamPeople(deps: Pick<Deps, 'db' | 'keys'>, vendorId: string): Promise<{ name: string; role: VendorRole }[]> {
  return (await teamMembers(deps, vendorId)).map(({ name, role }) => ({ name, role }));
}

/** A business's active owners: who may let support in, and who hears about it. */
export const ownerIds = (deps: Pick<Deps, 'db'>, vendorId: string) => repo.activeOwners(deps.db, vendorId);

/** The people a buyer's request can go to, by a name the team can tell apart. */
export async function requestPeople(deps: Pick<Deps, 'db' | 'keys'>, vendorId: string): Promise<{ id: string; name: string }[]> {
  const rows = await deps.db
    .select()
    .from(vendorMembers)
    .where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.status, 'active'), inArray(vendorMembers.role, [...REQUEST_ROLES])));
  const people = await teammates(deps, rows.map((r) => r.userId));
  const list = rows.map((r) => ({ id: r.userId, name: people.get(r.userId)?.name ?? 'Name not given', local: people.get(r.userId)?.local ?? '' }));
  return list
    .map((p) => ({ id: p.id, name: list.some((o) => o.id !== p.id && o.name === p.name) ? `${p.name} (${p.local})` : p.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether this person can be given a request now. Their place stays locked, so nobody removes them halfway. */
export async function lockRequestPerson(tx: Db, vendorId: string, userId: string): Promise<boolean> {
  const [m] = await tx
    .select({ role: vendorMembers.role })
    .from(vendorMembers)
    .where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, userId), eq(vendorMembers.status, 'active')))
    .for('share');
  return !!m && REQUEST_ROLES.includes(m.role as VendorRole);
}

/** The businesses whose requests this person can be given, and whether they see every one there. */
export async function requestTeams(deps: Pick<Deps, 'db'>, userId: string): Promise<{ vendorId: string; all: boolean }[]> {
  return (await repo.membershipsOf(deps.db, userId))
    .filter((m) => m.status === 'active' && REQUEST_ROLES.includes(m.role as VendorRole))
    .map((m) => ({ vendorId: m.vendorId, all: canManageTeam(m.role as VendorRole) }));
}

/** Its active owners and admins: who hears a badge was earned. */
export const leadIds = (deps: Pick<Deps, 'db'>, vendorId: string) => repo.activeWithRoles(deps.db, vendorId, ['owner', 'admin']);

/** Join requests waiting, for the businesses this person runs the team of. */
export async function requestsWaiting(deps: Pick<Deps, 'db'>, userId: string): Promise<{ vendorId: string; name: string; n: number }[]> {
  const runs = (await repo.membershipsOf(deps.db, userId)).filter((m) => m.status === 'active' && canManageTeam(m.role as VendorRole));
  if (!runs.length) return [];
  const rows = await deps.db
    .select({ v: vendorMembers.vendorId, n: count() })
    .from(vendorMembers)
    .where(and(inArray(vendorMembers.vendorId, runs.map((m) => m.vendorId)), eq(vendorMembers.status, 'requested')))
    .groupBy(vendorMembers.vendorId);
  return rows.filter((r) => r.n > 0).map((r) => ({ vendorId: r.v, name: runs.find((m) => m.vendorId === r.v)!.vendor.name, n: r.n }));
}

export type TeamResult = { kind: 'ok' } | { kind: 'refused'; message: string } | { kind: 'invalid'; errors: FieldError[] };

const full = (seats: number): TeamResult => ({ kind: 'refused', message: `Your team has ${seats} places, and all are taken or invited. Remove someone or cancel an invite first.` });

/** The plan's places, people and open invites together. */
const seatsOf = async (deps: Deps, vendorId: string) => (await limitsOf(deps, vendorId)).seats;

/** Invites one person by email. The link works once, for 7 days, and only for that address. */
export async function inviteTeammate(deps: Deps, t: Team, form: TeamInviteForm): Promise<TeamResult> {
  if (!canManageTeam(t.me.role)) return { kind: 'refused', message: 'Only the owner and admins can add people.' };
  const checked = checkTeamInvite(form, await domainsOf(deps.db, t.vendor));
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  const { firstName, email, role } = checked.value;
  const now = deps.now();
  const emailHash = await emailKey(deps, email);
  const [known] = await findPeople(deps, email);
  if (known && (await repo.membership(deps.db, t.vendor.id, known.id))?.status === 'active') return { kind: 'refused', message: 'This person is already on your team.' };
  const [open] = await deps.db.select().from(teamInvites).where(and(eq(teamInvites.vendorId, t.vendor.id), eq(teamInvites.emailHash, emailHash), openNow(now))).limit(1);
  if (open) return { kind: 'refused', message: `This person already has an invite that works until ${formatDate(open.expiresAt)}. Cancel it to send a new one.` };
  const seats = await seatsOf(deps, t.vendor.id);
  if ((await seatsUsed(deps.db, t.vendor.id, now)) >= seats) return full(seats);
  const hit = await hitLimit(deps.db, `team-invite:${t.vendor.id}`, TEAM.invitesPerDay, 86_400, now);
  if (!hit.ok) return { kind: 'refused', message: `You can send ${TEAM.invitesPerDay} team invites a day. Try again tomorrow.` };
  const token = randomToken(15);
  const id = uuidv7(now.getTime());
  await deps.db.transaction(async (tx) => {
    // An invite that ran out still holds the person's place in the unique index: close it first.
    await tx.update(teamInvites).set({ cancelledAt: now }).where(and(eq(teamInvites.vendorId, t.vendor.id), eq(teamInvites.emailHash, emailHash), isNull(teamInvites.usedAt), isNull(teamInvites.cancelledAt)));
    await tx.insert(teamInvites).values({
      id,
      vendorId: t.vendor.id,
      tokenHash: await tokenKey(deps, token),
      emailHash,
      emailEnc: await deps.keys.encrypt(email),
      firstNameEnc: await deps.keys.encrypt(firstName),
      role,
      invitedBy: t.me.id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + TEAM.inviteDays * DAY),
    });
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: 'vendor.member_invited', target: `vendor:${t.vendor.id}`, detail: { role } }, now);
    await emit(tx, 'team.invited', { inviteId: id, token: await deps.keys.encrypt(token) }, now);
  });
  return { kind: 'ok' };
}

export async function cancelInvite(deps: Deps, t: Team, inviteId: string): Promise<boolean> {
  if (!canManageTeam(t.me.role)) return false;
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const done = await tx
      .update(teamInvites)
      .set({ cancelledAt: now })
      .where(and(eq(teamInvites.id, inviteId), eq(teamInvites.vendorId, t.vendor.id), openNow(now)))
      .returning({ id: teamInvites.id });
    if (!done.length) return false;
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: 'vendor.invite_cancelled', target: `vendor:${t.vendor.id}`, detail: { inviteId } }, now);
    return true;
  });
}

async function memberOf(db: Db, vendorId: string, userId: string) {
  const m = await repo.membership(db, vendorId, userId);
  return m ? { ...m, role: m.role as VendorRole } : null;
}

/** Someone at the business's domain asked to join: the owner or an admin lets them in with a role, or says no. */
export async function decideRequest(deps: Deps, t: Team, userId: string, approve: boolean, role: GivenRole): Promise<TeamResult | null> {
  if (!canManageTeam(t.me.role)) return null;
  const m = await memberOf(deps.db, t.vendor.id, userId);
  if (m?.status !== 'requested') return null;
  const now = deps.now();
  const seats = await seatsOf(deps, t.vendor.id);
  if (approve && (await seatsUsed(deps.db, t.vendor.id, now)) >= seats) return full(seats);
  await deps.db.transaction(async (tx) => {
    await tx
      .update(vendorMembers)
      .set(approve ? { status: 'active', role } : { status: 'removed' })
      .where(and(eq(vendorMembers.vendorId, t.vendor.id), eq(vendorMembers.userId, userId), eq(vendorMembers.status, 'requested')));
    if (approve) await syncSessionRules(tx, [userId]);
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: approve ? 'vendor.request_approved' : 'vendor.request_declined', target: `vendor:${t.vendor.id}`, detail: { userId, ...(approve ? { role } : {}) } }, now);
  });
  return { kind: 'ok' };
}

/** True when the viewer may change this person's place, so asking for the second step first makes sense. */
export async function mayChange(deps: Pick<Deps, 'db'>, t: Team, userId: string): Promise<boolean> {
  const m = await memberOf(deps.db, t.vendor.id, userId);
  return m?.status === 'active' && canChangeMember(t.me, { id: userId, role: m.role });
}

export async function changeRole(deps: Deps, t: Team, userId: string, role: GivenRole): Promise<TeamResult | null> {
  const m = await memberOf(deps.db, t.vendor.id, userId);
  if (m?.status !== 'active' || !canChangeMember(t.me, { id: userId, role: m.role })) return null;
  if (m.role === role) return { kind: 'ok' };
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await tx.update(vendorMembers).set({ role }).where(and(eq(vendorMembers.vendorId, t.vendor.id), eq(vendorMembers.userId, userId), eq(vendorMembers.role, m.role)));
    await endOffers(tx, t.vendor.id, userId, now);
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: 'vendor.role_changed', target: `vendor:${t.vendor.id}`, detail: { userId, from: m.role, to: role } }, now);
    await emit(tx, 'team.role_changed', { vendorId: t.vendor.id, userId, by: t.me.id, from: m.role, to: role }, now);
  });
  return { kind: 'ok' };
}

/** Takes away someone's access. Their own NaiView account and reviews stay. */
export async function removeMember(deps: Deps, t: Team, userId: string): Promise<TeamResult | null> {
  const m = await memberOf(deps.db, t.vendor.id, userId);
  if (m?.status !== 'active' || !canChangeMember(t.me, { id: userId, role: m.role })) return null;
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await tx.update(vendorMembers).set({ status: 'removed' }).where(and(eq(vendorMembers.vendorId, t.vendor.id), eq(vendorMembers.userId, userId), eq(vendorMembers.status, 'active')));
    await endOffers(tx, t.vendor.id, userId, now);
    await syncSessionRules(tx, [userId]);
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: 'vendor.member_removed', target: `vendor:${t.vendor.id}`, detail: { userId, role: m.role } }, now);
    await emit(tx, 'team.removed', { vendorId: t.vendor.id, userId, by: t.me.id }, now);
  });
  return { kind: 'ok' };
}

// ---- Handing the business over (S11) ----------------------------------------------------------------------

type Signed = { id: string; sessionId: string };
export type HandoverStart = { kind: 'sent'; id: string } | { kind: 'refused'; message: string } | null;

/** Only an owner hands over, and only to an admin: someone the business already trusts with everything else. */
function handoverBlock(me: VendorRole | undefined, to: { status: string; role: string } | null | undefined): string | null {
  if (me !== 'owner') return 'Only the owner can hand the business over.';
  if (to?.status !== 'active') return 'They aren’t on the team any more.';
  if (to.role !== 'admin') return 'Make them an admin first. Only an admin can become the owner.';
  return null;
}

/** Sends the owner a code (A23). Nothing changes until it is entered. */
export async function startHandover(deps: Deps, viewer: Signed, t: Team, userId: string): Promise<HandoverStart> {
  if (userId === t.me.id) return null;
  const to = await repo.membership(deps.db, t.vendor.id, userId);
  if (!to || to.status !== 'active') return null;
  const block = handoverBlock(t.me.role, to);
  if (block) return { kind: 'refused', message: block };
  const sent = await startConfirmation(deps, viewer, 'vendor.handover', { vendorId: t.vendor.id, to: userId });
  return sent.kind === 'sent' ? sent : { kind: 'refused', message: sent.message };
}

class HandoverRefused extends Error {}

/** A handover can't outlive either person's place: removing them, or changing their role, ends it. */
async function endOffers(tx: Db, vendorId: string, userId: string, now: Date): Promise<void> {
  await tx
    .update(teamHandovers)
    .set({ cancelledAt: now })
    .where(and(eq(teamHandovers.vendorId, vendorId), isNull(teamHandovers.usedAt), isNull(teamHandovers.cancelledAt), or(eq(teamHandovers.fromUser, userId), eq(teamHandovers.toUser, userId))));
}

/** Both places, read again under a lock: a role changed or a person removed since stops it. */
async function lockedBlock(tx: Db, vendorId: string, ownerId: string, to: string): Promise<string | null> {
  const rows = await tx
    .select()
    .from(vendorMembers)
    .where(and(eq(vendorMembers.vendorId, vendorId), inArray(vendorMembers.userId, [ownerId, to])))
    .for('update');
  const me = rows.find((r) => r.userId === ownerId);
  return handoverBlock(me?.status === 'active' ? (me.role as VendorRole) : undefined, rows.find((r) => r.userId === to));
}

/**
 * Runs inside the transaction that spends the owner's code. Nothing changes hands yet: the admin gets a link that works
 * once, for 7 days, and only for them (F11). A new offer replaces the business's open one.
 */
async function offerHandover(deps: Deps, tx: Db, ownerId: string, detail: Record<string, unknown>, now: Date): Promise<void> {
  const vendorId = String(detail.vendorId);
  const to = String(detail.to);
  const block = await lockedBlock(tx, vendorId, ownerId, to);
  if (block) throw new HandoverRefused(block);
  const token = randomToken(15);
  const id = uuidv7(now.getTime());
  // An offer that ran out still holds the business's place in the unique index: close it first.
  await tx.update(teamHandovers).set({ cancelledAt: now }).where(and(eq(teamHandovers.vendorId, vendorId), isNull(teamHandovers.usedAt), isNull(teamHandovers.cancelledAt)));
  await tx.insert(teamHandovers).values({ id, vendorId, tokenHash: await offerKey(deps, token), fromUser: ownerId, toUser: to, createdAt: now, expiresAt: new Date(now.getTime() + TEAM.inviteDays * DAY) });
  await audit(tx, { actorId: ownerId, actorKind: 'user', action: 'vendor.handover_offered', target: `vendor:${vendorId}`, detail: { to, handoverId: id } }, now);
  await emit(tx, 'team.handover_offered', { handoverId: id, token: await deps.keys.encrypt(token) }, now);
}

export type HandoverResult = ConfirmResult | { kind: 'refused'; message: string };

export async function confirmHandover(deps: Deps, viewer: Signed, id: string, code: string): Promise<HandoverResult> {
  try {
    return await useConfirmation(deps, viewer, id, code, async (tx, c) => {
      if (c.action !== 'vendor.handover') throw new HandoverRefused('That code is for something else.');
      await offerHandover(deps, tx, viewer.id, c.detail, deps.now());
    });
  } catch (err) {
    if (err instanceof HandoverRefused) return { kind: 'refused', message: err.message };
    throw err;
  }
}

export async function cancelHandover(deps: Deps, t: Team): Promise<boolean> {
  if (t.me.role !== 'owner') return false;
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [gone] = await tx.update(teamHandovers).set({ cancelledAt: now }).where(and(eq(teamHandovers.vendorId, t.vendor.id), offerOpen(now))).returning({ id: teamHandovers.id });
    if (!gone) return false;
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: 'vendor.handover_cancelled', target: `vendor:${t.vendor.id}`, detail: { handoverId: gone.id } }, now);
    return true;
  });
}

// ---- The admin's side of a handover -----------------------------------------------------------------------

export interface HandoverLanding {
  id: string;
  state: InviteState;
  business: string;
  fromName: string;
  to: string;
  expiresAt: Date;
}

export async function handoverByToken(deps: Deps, token: string): Promise<HandoverLanding | null> {
  const [o] = await deps.db.select().from(teamHandovers).where(eq(teamHandovers.tokenHash, await offerKey(deps, token))).limit(1);
  const vendor = o ? await repo.vendorById(deps.db, o.vendorId) : undefined;
  if (!o || !vendor) return null;
  return { id: o.id, state: inviteState(o, deps.now()), business: vendor.name, fromName: await nameOf(deps, o.fromUser), to: o.toUser, expiresAt: o.expiresAt };
}

export type TakeOverResult = { kind: 'owner'; vendorId: string } | { kind: 'not_for_you' } | { kind: 'ended' };

/** The admin accepts. If either place changed since the offer, it ends instead. Two tabs at once: only one can use it. */
export async function acceptHandover(deps: Deps, userId: string, token: string): Promise<TakeOverResult> {
  const now = deps.now();
  const offer = await handoverByToken(deps, token);
  if (!offer || offer.state !== 'open') return { kind: 'ended' };
  if (offer.to !== userId) return { kind: 'not_for_you' };
  return deps.db.transaction(async (tx) => {
    const [o] = await tx.select().from(teamHandovers).where(and(eq(teamHandovers.id, offer.id), offerOpen(now))).for('update');
    if (!o) return { kind: 'ended' } as TakeOverResult;
    if (await lockedBlock(tx, o.vendorId, o.fromUser, o.toUser)) {
      await tx.update(teamHandovers).set({ cancelledAt: now }).where(eq(teamHandovers.id, o.id));
      return { kind: 'ended' } as TakeOverResult;
    }
    await tx.update(teamHandovers).set({ usedAt: now }).where(eq(teamHandovers.id, o.id));
    await tx.update(vendorMembers).set({ role: 'owner' }).where(and(eq(vendorMembers.vendorId, o.vendorId), eq(vendorMembers.userId, o.toUser)));
    await tx.update(vendorMembers).set({ role: 'admin' }).where(and(eq(vendorMembers.vendorId, o.vendorId), eq(vendorMembers.userId, o.fromUser)));
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'vendor.ownership_handed_over', target: `vendor:${o.vendorId}`, detail: { from: o.fromUser, to: o.toUser, handoverId: o.id } }, now);
    await emit(tx, 'team.handover_done', { vendorId: o.vendorId, from: o.fromUser, to: o.toUser, at: now.toISOString() }, now);
    return { kind: 'owner', vendorId: o.vendorId } as TakeOverResult;
  });
}

// ---- The invited person's side ----------------------------------------------------------------------------

export interface InviteLanding {
  id: string;
  state: InviteState;
  business: string;
  role: GivenRole;
  firstName: string;
  masked: string;
  emailHash: string;
  expiresAt: Date;
}

export async function inviteByToken(deps: Pick<Deps, 'db' | 'keys' | 'now'>, token: string): Promise<InviteLanding | null> {
  const [i] = await deps.db.select().from(teamInvites).where(eq(teamInvites.tokenHash, await tokenKey(deps, token))).limit(1);
  const vendor = i ? await repo.vendorById(deps.db, i.vendorId) : undefined;
  if (!i || !vendor) return null;
  return {
    id: i.id,
    state: inviteState(i, deps.now()),
    business: vendor.name,
    role: i.role as GivenRole,
    firstName: await deps.keys.decrypt(i.firstNameEnc),
    masked: maskEmail(await deps.keys.decrypt(i.emailEnc)),
    emailHash: i.emailHash,
    expiresAt: i.expiresAt,
  };
}

export async function isInvitee(deps: Pick<Deps, 'db'>, invite: InviteLanding, userId: string): Promise<boolean> {
  return (await emailKeyOf(deps, userId)) === invite.emailHash;
}

export type AcceptResult = { kind: 'joined'; business: string } | { kind: 'not_for_you' } | { kind: 'ended' };

/** Joins with the invite's role. Two tabs at once: only one can use it. */
export async function acceptInvite(deps: Deps, userId: string, token: string): Promise<AcceptResult> {
  const now = deps.now();
  const invite = await inviteByToken(deps, token);
  if (!invite || invite.state !== 'open') return { kind: 'ended' };
  if (!(await isInvitee(deps, invite, userId))) return { kind: 'not_for_you' };
  const [i] = await deps.db.select().from(teamInvites).where(eq(teamInvites.id, invite.id)).limit(1);
  return deps.db.transaction(async (tx) => {
    const took = await tx
      .update(teamInvites)
      .set({ usedAt: now, usedBy: userId })
      .where(and(eq(teamInvites.id, invite.id), openNow(now)))
      .returning({ id: teamInvites.id });
    if (!took.length) return { kind: 'ended' } as AcceptResult;
    const m = await repo.membership(tx, i!.vendorId, userId);
    if (!m) await repo.addMember(tx, { vendorId: i!.vendorId, userId, role: i!.role, status: 'active', createdAt: now });
    else if (m.status !== 'active') await tx.update(vendorMembers).set({ status: 'active', role: i!.role }).where(and(eq(vendorMembers.vendorId, i!.vendorId), eq(vendorMembers.userId, userId)));
    await syncSessionRules(tx, [userId]);
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'vendor.member_joined', target: `vendor:${i!.vendorId}`, detail: { role: m?.status === 'active' ? m.role : i!.role, inviteId: i!.id } }, now);
    if (m?.status !== 'active') await emit(tx, 'team.joined', { vendorId: i!.vendorId, userId, inviteId: i!.id }, now);
    return { kind: 'joined', business: invite.business } as AcceptResult;
  });
}

// ---- Emails, erasure and housekeeping ---------------------------------------------------------------------

const nameOf = async (deps: Deps, id: string) => (await teammates(deps, [id])).get(id)?.name ?? (await recipientOf(deps, id))?.firstName ?? 'Someone on your team';

export const teamEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // F06 to the invited address, while the invite still works.
  'team.invited': async (deps, p) => {
    const [i] = await deps.db.select().from(teamInvites).where(eq(teamInvites.id, String(p.inviteId))).limit(1);
    const vendor = i ? await repo.vendorById(deps.db, i.vendorId) : undefined;
    if (!i || !vendor || inviteState(i, deps.now()) !== 'open') return;
    await sendEmail(deps, await deps.keys.decrypt(i.emailEnc), 'F06', {
      firstName: await deps.keys.decrypt(i.firstNameEnc),
      inviter: await nameOf(deps, i.invitedBy),
      business: vendor.name,
      role: ROLE_NAMES[i.role as VendorRole],
      expires: emailDate(i.expiresAt),
      path: `/business/join/${await deps.keys.decrypt(String(p.token))}`,
    });
  },
  // F08 to the owners and admins, not the person who joined.
  'team.joined': async (deps, p) => {
    const vendorId = String(p.vendorId);
    const userId = String(p.userId);
    const [vendor, [i], joined] = await Promise.all([
      repo.vendorById(deps.db, vendorId),
      deps.db.select().from(teamInvites).where(eq(teamInvites.id, String(p.inviteId))).limit(1),
      repo.membership(deps.db, vendorId, userId),
    ]);
    if (!vendor || !i || joined?.status !== 'active') return;
    const leads = await deps.db
      .select({ id: vendorMembers.userId })
      .from(vendorMembers)
      .where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.status, 'active'), inArray(vendorMembers.role, ['owner', 'admin'])));
    const [name, inviter] = await Promise.all([nameOf(deps, userId), nameOf(deps, i.invitedBy)]);
    for (const { id } of leads) {
      if (id === userId) continue;
      const to = await recipientOf(deps, id);
      if (to) await sendEmail(deps, to.email, 'F08', { firstName: to.firstName, business: vendor.name, name, inviter, role: ROLE_NAMES[joined.role as VendorRole] });
    }
  },
  // F10 to the person whose role changed, if it still holds.
  'team.role_changed': async (deps, p) => {
    const [vendor, m] = await Promise.all([repo.vendorById(deps.db, String(p.vendorId)), repo.membership(deps.db, String(p.vendorId), String(p.userId))]);
    const to = await recipientOf(deps, String(p.userId));
    if (!vendor || !to || m?.status !== 'active' || m.role !== p.to) return;
    await sendEmail(deps, to.email, 'F10', { firstName: to.firstName, business: vendor.name, by: await nameOf(deps, String(p.by)), from: ROLE_NAMES[p.from as VendorRole], to: ROLE_NAMES[p.to as VendorRole] });
  },
  // F11 to the admin, while the offer still stands.
  'team.handover_offered': async (deps, p) => {
    const [o] = await deps.db.select().from(teamHandovers).where(eq(teamHandovers.id, String(p.handoverId))).limit(1);
    const [vendor, to] = o ? await Promise.all([repo.vendorById(deps.db, o.vendorId), recipientOf(deps, o.toUser)]) : [];
    if (!o || !vendor || !to || inviteState(o, deps.now()) !== 'open') return;
    await sendEmail(deps, to.email, 'F11', {
      firstName: to.firstName,
      from: await nameOf(deps, o.fromUser),
      business: vendor.name,
      expires: emailDate(o.expiresAt),
      path: `/business/handover/${await deps.keys.decrypt(String(p.token))}`,
    });
  },
  // F12 to both: the old owner hears it went through, and can say so at once if it wasn't them.
  'team.handover_done': async (deps, p) => {
    const vendor = await repo.vendorById(deps.db, String(p.vendorId));
    if (!vendor) return;
    const [from, to] = await Promise.all([nameOf(deps, String(p.from)), nameOf(deps, String(p.to))]);
    for (const id of [String(p.from), String(p.to)]) {
      const r = await recipientOf(deps, id);
      if (r) await sendEmail(deps, r.email, 'F12', { business: vendor.name, from, to, date: emailDate(new Date(String(p.at))) });
    }
  },
  // F09 to the person removed, unless they were let back in before it went.
  'team.removed': async (deps, p) => {
    const [vendor, m] = await Promise.all([repo.vendorById(deps.db, String(p.vendorId)), repo.membership(deps.db, String(p.vendorId), String(p.userId))]);
    const to = await recipientOf(deps, String(p.userId));
    if (!vendor || !to || m?.status !== 'removed') return;
    await sendEmail(deps, to.email, 'F09', { firstName: to.firstName, business: vendor.name, by: await nameOf(deps, String(p.by)), date: emailDate(deps.now()) });
  },
};

/** Erasing an account: invites to that address go too. */
export async function forgetTeamInvites(db: Db, emailHash: string): Promise<number> {
  return (await db.delete(teamInvites).where(eq(teamInvites.emailHash, emailHash)).returning({ id: teamInvites.id })).length;
}

/** Ended invites, and the address in them, go 30 days after they end; so do ended handover offers. */
export async function sweepTeam(deps: Pick<Deps, 'db' | 'now'>): Promise<Record<string, number>> {
  const cut = new Date(deps.now().getTime() - TEAM.keepEndedDays * DAY);
  const gone = await deps.db
    .delete(teamInvites)
    .where(or(lte(teamInvites.usedAt, cut), lte(teamInvites.cancelledAt, cut), lte(teamInvites.expiresAt, cut)))
    .returning({ one: sql<number>`1` });
  const offers = await deps.db
    .delete(teamHandovers)
    .where(or(lte(teamHandovers.usedAt, cut), lte(teamHandovers.cancelledAt, cut), lte(teamHandovers.expiresAt, cut)))
    .returning({ one: sql<number>`1` });
  return { teamInvites: gone.length, teamHandovers: offers.length };
}

