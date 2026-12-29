/** Staff accounts: invitations, passkeys and desk sessions (sections 6, 15 and 35). */
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { StaffViewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { TEAM_ZONE } from '../../platform/zone';
import { CLASH, isStaffEmail, quarterOf, rolesClash, STAFF, type StaffRole } from './domain';
import * as repo from './repo';
import type { MemberRow } from './repo';

const MIN = 60_000;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** The relying party is the desk's own host, so a passkey made for the desk works nowhere else. */
function rp(deps: Pick<Deps, 'config'>) {
  const u = new URL(deps.config.adminUrl);
  return { id: u.hostname, origin: u.origin };
}

const emailHash = (deps: Pick<Deps, 'keys'>, email: string) => deps.keys.hash('staff-email', email.trim().toLowerCase());

export async function memberByEmail(deps: Deps, email: string): Promise<MemberRow | undefined> {
  return repo.findMemberByEmailHash(deps.db, await emailHash(deps, email));
}

export const ALREADY_STAFF = 'This person already has a staff account';

/**
 * Creates an invited member and a one-time onboarding link, valid 5 days. The link is returned once and never stored.
 * Asking again for someone still invited, or who left, gives them a new link and closes the old ones.
 */
export async function inviteMember(
  deps: Deps,
  input: { email: string; name: string; roles: StaffRole[]; invitedBy: string | null },
): Promise<{ memberId: string; url: string }> {
  const email = input.email.trim().toLowerCase();
  if (!isStaffEmail(email, deps.config.staffDomain)) throw new Error(`Staff must use an @${deps.config.staffDomain} account`);
  if (!input.roles.length) throw new Error('Pick at least one role');
  if (rolesClash(input.roles)) throw new Error(CLASH);
  const now = deps.now();
  const hash = await emailHash(deps, email);
  const existing = await repo.findMemberByEmailHash(deps.db, hash);
  if (existing && existing.state !== 'invited' && existing.state !== 'left') throw new Error(ALREADY_STAFF);
  const memberId = existing?.id ?? uuidv7(now.getTime());
  let url = '';
  await deps.db.transaction(async (tx) => {
    if (!existing) {
      await repo.insertMember(tx, {
        id: memberId,
        emailHash: hash,
        emailEnc: await deps.keys.encrypt(email),
        name: input.name.trim(),
        roles: input.roles,
        state: 'invited',
        invitedBy: input.invitedBy,
        createdAt: now,
      });
    } else {
      await repo.updateMember(tx, memberId, { name: input.name.trim(), roles: input.roles, state: 'invited', invitedBy: input.invitedBy, activatedAt: null });
      await repo.deletePasskeys(tx, memberId);
    }
    url = await newInvite(deps, tx, memberId, now);
    await audit(
      tx,
      { actorId: input.invitedBy, actorKind: input.invitedBy ? 'staff' : 'system', action: 'staff.invited', target: `staff:${memberId}`, detail: { roles: input.roles } },
      now,
    );
  });
  return { memberId, url };
}

/** Closes a member's open links and makes one new link. */
async function newInvite(deps: Deps, tx: Db, memberId: string, now: Date): Promise<string> {
  const token = randomToken(32);
  await repo.closeInvites(tx, memberId, now);
  await repo.insertInvite(tx, {
    id: uuidv7(now.getTime()),
    memberId,
    tokenHash: await deps.keys.hash('staff-invite', token),
    createdAt: now,
    expiresAt: new Date(now.getTime() + STAFF.inviteDays * 1440 * MIN),
  });
  return `${deps.config.adminUrl}/onboarding/${token}`;
}

export interface TeamLine {
  id: string;
  name: string;
  email: string;
  roles: StaffRole[];
  state: MemberRow['state'];
  passkeys: number;
  lastSignin: Date | null;
  inviteUntil: Date | null;
  /** This quarter's confirmation of the roles they have now, if an admin has given it. */
  confirmed: { at: Date; by: string } | null;
}

const sameRoles = (a: StaffRole[], b: StaffRole[]) => [...a].sort().join(',') === [...b].sort().join(',');

/** Everyone who has been on the team, for the admin's Team page (A05, O05). */
export async function teamOf(deps: Deps): Promise<TeamLine[]> {
  const now = deps.now();
  const [rows, keys, open, reviews] = await Promise.all([repo.allMembers(deps.db), repo.passkeyStats(deps.db), repo.openInvites(deps.db, now), repo.accessReviewsIn(deps.db, quarterOf(now))]);
  const keyOf = new Map(keys.map((k) => [k.memberId, k]));
  const openOf = new Map(open.map((o) => [o.memberId, o.expiresAt]));
  const reviewOf = new Map(reviews.map((r) => [r.memberId, r]));
  const nameOf = new Map(rows.map((m) => [m.id, m.name]));
  return Promise.all(
    rows.map(async (m) => ({
      id: m.id,
      name: m.name,
      email: await deps.keys.decrypt(m.emailEnc),
      roles: m.roles,
      state: m.state,
      passkeys: keyOf.get(m.id)?.count ?? 0,
      lastSignin: keyOf.get(m.id)?.lastUsedAt ?? null,
      inviteUntil: m.state === 'invited' ? (openOf.get(m.id) ?? null) : null,
      confirmed: (() => {
        const r = reviewOf.get(m.id);
        return r && m.state === 'active' && sameRoles(r.roles, m.roles) ? { at: r.reviewedAt, by: nameOf.get(r.reviewedBy) ?? 'A former admin' } : null;
      })(),
    })),
  );
}

export type TeamChange = { ok: true; url?: string } | { ok: false; error: string };

const NOT_YOURSELF = 'You can’t change your own access. Ask another admin.';
const GONE = 'This person is no longer on the team.';

/** An admin confirms that someone still needs the roles they have, for this quarter (O05). Nobody confirms their own. */
export async function confirmAccess(deps: Deps, by: string, memberId: string): Promise<TeamChange> {
  if (by === memberId) return { ok: false, error: 'You can’t confirm your own access. Ask another admin.' };
  const m = await repo.findMember(deps.db, memberId);
  if (!m || m.state === 'left') return { ok: false, error: GONE };
  if (m.state !== 'active') return { ok: false, error: 'They haven’t joined the desk yet, so there is no access to confirm.' };
  if (rolesClash(m.roles)) return { ok: false, error: CLASH };
  const now = deps.now();
  const quarter = quarterOf(now);
  await deps.db.transaction(async (tx) => {
    await repo.saveAccessReview(tx, { id: uuidv7(now.getTime()), memberId, quarter, roles: m.roles, reviewedBy: by, reviewedAt: now });
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'staff.access_confirmed', target: `staff:${memberId}`, detail: { quarter, roles: m.roles } }, now);
  });
  return { ok: true };
}

/** Sets someone's roles. Nobody changes their own, so an admin can't hand themselves a review role. */
export async function changeRoles(deps: Deps, by: string, memberId: string, roles: StaffRole[]): Promise<TeamChange> {
  if (by === memberId) return { ok: false, error: NOT_YOURSELF };
  if (!roles.length) return { ok: false, error: 'Pick at least one role.' };
  if (rolesClash(roles)) return { ok: false, error: CLASH };
  const m = await repo.findMember(deps.db, memberId);
  if (!m || m.state === 'left') return { ok: false, error: GONE };
  const sorted = (r: StaffRole[]) => [...r].sort().join(',');
  if (sorted(m.roles) === sorted(roles)) return { ok: true };
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await repo.updateMember(tx, memberId, { roles });
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'staff.roles_changed', target: `staff:${memberId}`, detail: { from: m.roles, to: roles } }, now);
  });
  return { ok: true };
}

/** When someone leaves: every session ends at once, passkeys and open links go, and the audit log keeps what they did. */
export async function removeAccess(deps: Deps, by: string, memberId: string): Promise<TeamChange> {
  if (by === memberId) return { ok: false, error: NOT_YOURSELF };
  const m = await repo.findMember(deps.db, memberId);
  if (!m || m.state === 'left') return { ok: false, error: GONE };
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await repo.updateMember(tx, memberId, { state: 'left', timeZone: null });
    await repo.revokeSessions(tx, memberId, now);
    await repo.deletePasskeys(tx, memberId);
    await repo.closeInvites(tx, memberId, now);
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'staff.removed', target: `staff:${memberId}`, detail: { roles: m.roles } }, now);
    if (m.state === 'active') await emit(tx, 'staff.removed', { memberId, by, at: now.toISOString() }, now);
  });
  return { ok: true };
}

/**
 * A new onboarding link, for someone whose link ran out or who lost their passkeys. Their passkeys and sessions end;
 * the link works only for their own company account, so no one else can use it to get in.
 */
export async function freshLink(deps: Deps, by: string, memberId: string): Promise<TeamChange> {
  if (by === memberId) return { ok: false, error: NOT_YOURSELF };
  const m = await repo.findMember(deps.db, memberId);
  if (!m || m.state === 'left') return { ok: false, error: GONE };
  const now = deps.now();
  let url = '';
  await deps.db.transaction(async (tx) => {
    await repo.updateMember(tx, memberId, { state: 'invited', activatedAt: null });
    await repo.revokeSessions(tx, memberId, now);
    await repo.deletePasskeys(tx, memberId);
    url = await newInvite(deps, tx, memberId, now);
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'staff.link_made', target: `staff:${memberId}`, detail: { was: m.state } }, now);
  });
  return { ok: true, url };
}

/** The invited member behind an onboarding link, while the link is open. */
export async function openInvite(deps: Deps, token: string): Promise<MemberRow | null> {
  if (!TOKEN_SHAPE.test(token)) return null;
  const invite = await repo.findOpenInvite(deps.db, await deps.keys.hash('staff-invite', token), deps.now());
  if (!invite) return null;
  const member = await repo.findMember(deps.db, invite.memberId);
  return member?.state === 'invited' ? member : null;
}

/** Whether this member is the person Access signed in. Compared as keyed hashes. */
export async function isSamePerson(deps: Deps, member: MemberRow, email: string): Promise<boolean> {
  return member.emailHash === (await emailHash(deps, email));
}

export async function registrationOptions(deps: Deps, member: MemberRow): Promise<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON }> {
  const now = deps.now();
  const existing = await repo.passkeysOf(deps.db, member.id);
  const options = await generateRegistrationOptions({
    rpName: 'NaiView Trust desk',
    rpID: rp(deps).id,
    userName: await deps.keys.decrypt(member.emailEnc),
    userDisplayName: member.name,
    userID: isoBase64URL.toBuffer(isoBase64URL.fromUTF8String(member.id)),
    attestationType: 'none',
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    timeout: 120_000,
  });
  const challengeId = uuidv7(now.getTime());
  await repo.insertChallenge(deps.db, {
    id: challengeId,
    memberId: member.id,
    purpose: 'register',
    challenge: options.challenge,
    expiresAt: new Date(now.getTime() + STAFF.challengeMinutes * MIN),
  });
  return { challengeId, options };
}

export type PasskeyResult = { ok: true; count: number; activated: boolean } | { ok: false; error: string };

/** Stores a new passkey. The second one turns an invitation into an active account (screen J07). */
export async function addPasskey(deps: Deps, member: MemberRow, challengeId: string, response: unknown): Promise<PasskeyResult> {
  const now = deps.now();
  const challenge = await repo.takeChallenge(deps.db, challengeId, member.id, 'register', now);
  if (!challenge) return { ok: false, error: 'That took too long. Try again.' };
  const { id: rpID, origin } = rp(deps);
  let info;
  try {
    const v = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!v.verified) return { ok: false, error: 'That passkey could not be checked. Try again.' };
    info = v.registrationInfo;
  } catch {
    return { ok: false, error: 'That passkey could not be checked. Try again.' };
  }
  if (await repo.passkeyTaken(deps.db, info.credential.id)) return { ok: false, error: 'That passkey is already set up. Use another device.' };
  return deps.db.transaction(async (tx) => {
    const before = await repo.passkeysOf(tx, member.id);
    await repo.insertPasskey(tx, {
      id: uuidv7(now.getTime()),
      memberId: member.id,
      credentialId: info.credential.id,
      publicKey: isoBase64URL.fromBuffer(info.credential.publicKey),
      counter: info.credential.counter,
      transports: info.credential.transports ?? [],
      backedUp: info.credentialBackedUp,
      label: `Passkey ${before.length + 1}`,
      createdAt: now,
    });
    const count = before.length + 1;
    const activated = member.state === 'invited' && count >= STAFF.passkeysNeeded;
    if (activated) {
      await repo.updateMember(tx, member.id, { state: 'active', activatedAt: now });
      await repo.useInvites(tx, member.id, now);
    }
    await audit(tx, { actorId: member.id, actorKind: 'staff', action: 'staff.passkey_added', target: `staff:${member.id}`, detail: { count, activated } }, now);
    return { ok: true, count, activated };
  });
}

export async function signinOptions(deps: Deps, member: MemberRow): Promise<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON } | null> {
  const keys = await repo.passkeysOf(deps.db, member.id);
  if (!keys.length) return null;
  const now = deps.now();
  const options = await generateAuthenticationOptions({
    rpID: rp(deps).id,
    allowCredentials: keys.map((p) => ({ id: p.credentialId, transports: p.transports })),
    userVerification: 'required',
    timeout: 120_000,
  });
  const challengeId = uuidv7(now.getTime());
  await repo.insertChallenge(deps.db, {
    id: challengeId,
    memberId: member.id,
    purpose: 'signin',
    challenge: options.challenge,
    expiresAt: new Date(now.getTime() + STAFF.challengeMinutes * MIN),
  });
  return { challengeId, options };
}

export type SigninResult = { ok: true; token: string } | { ok: false; error: string };

/** Checks the passkey and opens a desk session. Only an active member's own passkey works. */
export async function verifySignin(
  deps: Deps,
  member: MemberRow,
  challengeId: string,
  response: unknown,
  meta: { ipPrefix: string; userAgent: string },
): Promise<SigninResult> {
  const now = deps.now();
  if (member.state !== 'active') return { ok: false, error: 'This staff account is not active.' };
  const limit = await hitLimit(deps.db, `staff-passkey:${member.id}`, STAFF.signinTriesPer15Min, 900, now);
  if (!limit.ok) return { ok: false, error: 'Too many tries. Wait 15 minutes, then try again.' };
  const challenge = await repo.takeChallenge(deps.db, challengeId, member.id, 'signin', now);
  if (!challenge) return { ok: false, error: 'That took too long. Try again.' };
  const resp = response as AuthenticationResponseJSON;
  const key = (await repo.passkeysOf(deps.db, member.id)).find((p) => p.credentialId === resp?.id);
  if (!key) return { ok: false, error: 'That passkey isn’t on this account.' };
  const { id: rpID, origin } = rp(deps);
  let newCounter: number;
  try {
    const v = await verifyAuthenticationResponse({
      response: resp,
      expectedChallenge: challenge.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: { id: key.credentialId, publicKey: isoBase64URL.toBuffer(key.publicKey), counter: key.counter, transports: key.transports },
      requireUserVerification: true,
    });
    if (!v.verified) return { ok: false, error: 'That passkey could not be checked. Try again.' };
    newCounter = v.authenticationInfo.newCounter;
  } catch {
    return { ok: false, error: 'That passkey could not be checked. Try again.' };
  }
  const token = randomToken(32);
  await deps.db.transaction(async (tx) => {
    await repo.usePasskey(tx, key.id, newCounter, now);
    await repo.insertSession(tx, {
      id: uuidv7(now.getTime()),
      tokenHash: await deps.keys.hash('staff-session', token),
      memberId: member.id,
      role: member.roles.length === 1 ? member.roles[0]! : null,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + STAFF.maxHours * 60 * MIN),
      ipPrefixHash: await deps.keys.hash('ip-prefix', meta.ipPrefix),
      userAgent: meta.userAgent.slice(0, 200),
    });
    await audit(tx, { actorId: member.id, actorKind: 'staff', action: 'staff.signed_in', target: `staff:${member.id}` }, now);
  });
  return { ok: true, token };
}

/**
 * The staff member behind a session cookie, or null. The session must be live and recently used, the member
 * active, and the person Access signed in must be the same one; otherwise the session is ended.
 */
export async function readStaffSession(deps: Deps, token: string | undefined, accessEmail: string): Promise<StaffViewer | null> {
  if (!token || !TOKEN_SHAPE.test(token)) return null;
  const now = deps.now();
  const s = await repo.findLiveSession(deps.db, await deps.keys.hash('staff-session', token), now);
  if (!s) return null;
  const member = await repo.findMember(deps.db, s.memberId);
  const idle = now.getTime() - s.lastSeenAt.getTime() > STAFF.idleMinutes * MIN;
  if (idle || !member || member.state !== 'active' || !(await isSamePerson(deps, member, accessEmail))) {
    await repo.updateSession(deps.db, s.id, { revokedAt: now });
    return null;
  }
  // One write a minute is enough to keep the idle clock honest.
  if (now.getTime() - s.lastSeenAt.getTime() > MIN) await repo.updateSession(deps.db, s.id, { lastSeenAt: now });
  const role = s.role && member.roles.includes(s.role) ? s.role : null;
  return { sessionId: s.id, memberId: member.id, name: member.name, roles: member.roles, role, timeZone: member.timeZone };
}

export async function pickRole(deps: Deps, viewer: StaffViewer, role: StaffRole): Promise<boolean> {
  if (!viewer.roles.includes(role)) return false;
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await repo.updateSession(tx, viewer.sessionId, { role });
    await audit(tx, { actorId: viewer.memberId, actorKind: 'staff', action: 'staff.role_picked', target: `staff:${viewer.memberId}`, detail: { role } }, now);
  });
  return true;
}

export async function endStaffSession(deps: Deps, viewer: StaffViewer): Promise<void> {
  await repo.updateSession(deps.db, viewer.sessionId, { revokedAt: deps.now() });
}

/** Keeps the zone this person's emails write dates in. */
export const learnZone = (deps: Pick<Deps, 'db'>, memberId: string, zone: string): Promise<void> => repo.updateMember(deps.db, memberId, { timeZone: zone });

/** The zone for a staff address: their own, else the team's. Null when nobody on the team has it. */
export async function staffZone(deps: Pick<Deps, 'db' | 'keys'>, email: string): Promise<string | null> {
  const m = await repo.findMemberByEmailHash(deps.db, await emailHash(deps, email));
  return m && m.state !== 'left' ? (m.timeZone ?? TEAM_ZONE) : null;
}

/** For “Is this really NaiView?”: the name and first role behind an address, only while the person works here. */
export async function activeStaffByEmail(deps: Pick<Deps, 'db' | 'keys'>, email: string): Promise<{ name: string; role: StaffRole } | null> {
  const m = await repo.findMemberByEmailHash(deps.db, await emailHash(deps, email));
  return m && m.state === 'active' && m.roles[0] ? { name: m.name, role: m.roles[0] } : null;
}

/** Who is on the desk now: used it in the last STAFF.idleMinutes, one line per person, in the role they work in. */
export async function onShift(deps: Deps): Promise<{ memberId: string; name: string; role: StaffRole }[]> {
  const now = deps.now();
  const rows = await repo.busySessions(deps.db, new Date(now.getTime() - STAFF.idleMinutes * MIN), now);
  const seen = new Set<string>();
  return rows.flatMap((r) => (r.role && !seen.has(r.memberId) && seen.add(r.memberId) ? [{ memberId: r.memberId, name: r.name, role: r.role }] : []));
}

/** Name and work email of someone still on the team, for emails about their own work. */
export async function contactOf(deps: Pick<Deps, 'db' | 'keys'>, memberId: string): Promise<{ name: string; email: string } | null> {
  const m = await repo.findMember(deps.db, memberId);
  return m && m.state === 'active' ? { name: m.name, email: await deps.keys.decrypt(m.emailEnc) } : null;
}

/** Everyone still on the team with one of these roles, by name: the people a piece of work can go to. */
export async function activeWith(deps: Pick<Deps, 'db'>, roles: readonly StaffRole[]): Promise<{ id: string; name: string }[]> {
  return (await repo.allMembers(deps.db))
    .filter((m) => m.state === 'active' && m.roles.some((r) => roles.includes(r)))
    .map((m) => ({ id: m.id, name: m.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function namesOf(deps: Pick<Deps, 'db'>, ids: string[]): Promise<Map<string, string>> {
  return new Map((await repo.namesOf(deps.db, ids)).map((m) => [m.id, m.name]));
}

export async function sweepStaff(deps: Deps): Promise<Record<string, number>> {
  const r = await repo.sweep(deps.db, deps.now());
  return { staffChallenges: r.challenges, staffSessions: r.sessions };
}

/** A new look moves the mark at most every 30 minutes. */
const LOOK_MS = 30 * 60_000;

/**
 * Marks that this person looked at My work, and returns the point to count from: their look before this one, or null
 * on their first. Within 30 minutes of a look the mark stays, so the same news shows again.
 */
export async function lookAtWork(deps: Pick<Deps, 'db'>, memberId: string, now: Date): Promise<{ seq: number; at: Date } | null> {
  const row = await repo.workLook(deps.db, memberId);
  if (row && now.getTime() - row.seenAt.getTime() < LOOK_MS) return row.prevSeq !== null && row.prevAt ? { seq: row.prevSeq, at: row.prevAt } : null;
  await repo.saveWorkLook(deps.db, memberId, { seenSeq: await repo.lastAuditSeq(deps.db), seenAt: now, prevSeq: row?.seenSeq ?? null, prevAt: row?.seenAt ?? null });
  return row ? { seq: row.seenSeq, at: row.seenAt } : null;
}
