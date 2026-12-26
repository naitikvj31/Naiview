/** The staff schema's database access. Only this module touches it. */
import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { auditLog } from '../../platform/db/tables';
import { staffAccessReviews as accessReviews, staffChallenges as challenges, staffInvites as invites, staffMembers as members, staffPasskeys as passkeys, staffSessions as sessions, staffWorkLooks as workLooks } from './tables';

export type MemberRow = typeof members.$inferSelect;
export type PasskeyRow = typeof passkeys.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;

export async function findMemberByEmailHash(db: Db, emailHash: string): Promise<MemberRow | undefined> {
  const [row] = await db.select().from(members).where(eq(members.emailHash, emailHash)).limit(1);
  return row;
}

export async function findMember(db: Db, id: string): Promise<MemberRow | undefined> {
  const [row] = await db.select().from(members).where(eq(members.id, id)).limit(1);
  return row;
}

export async function namesOf(db: Db, ids: string[]): Promise<{ id: string; name: string }[]> {
  if (!ids.length) return [];
  return db.select({ id: members.id, name: members.name }).from(members).where(inArray(members.id, ids));
}

export async function insertMember(db: Db, row: typeof members.$inferInsert): Promise<void> {
  await db.insert(members).values(row);
}

export async function updateMember(db: Db, id: string, set: Partial<typeof members.$inferInsert>): Promise<void> {
  await db.update(members).set(set).where(eq(members.id, id));
}

export async function insertInvite(db: Db, row: typeof invites.$inferInsert): Promise<void> {
  await db.insert(invites).values(row);
}

export async function findOpenInvite(db: Db, tokenHash: string, now: Date) {
  const [row] = await db
    .select()
    .from(invites)
    .where(and(eq(invites.tokenHash, tokenHash), isNull(invites.usedAt), gt(invites.expiresAt, now)))
    .limit(1);
  return row;
}

export async function useInvites(db: Db, memberId: string, now: Date): Promise<void> {
  await db.update(invites).set({ usedAt: now }).where(and(eq(invites.memberId, memberId), isNull(invites.usedAt)));
}

export async function passkeysOf(db: Db, memberId: string): Promise<PasskeyRow[]> {
  return db.select().from(passkeys).where(eq(passkeys.memberId, memberId)).orderBy(passkeys.createdAt);
}

export async function passkeyTaken(db: Db, credentialId: string): Promise<boolean> {
  return (await db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.credentialId, credentialId)).limit(1)).length > 0;
}

export async function insertPasskey(db: Db, row: typeof passkeys.$inferInsert): Promise<void> {
  await db.insert(passkeys).values(row);
}

export async function usePasskey(db: Db, id: string, counter: number, now: Date): Promise<void> {
  await db.update(passkeys).set({ counter, lastUsedAt: now }).where(eq(passkeys.id, id));
}

export async function insertChallenge(db: Db, row: typeof challenges.$inferInsert): Promise<void> {
  await db.insert(challenges).values(row);
}

/** Marks the challenge used and returns it, once. A second call, or a late one, gets nothing. */
export async function takeChallenge(db: Db, id: string, memberId: string, purpose: 'register' | 'signin', now: Date) {
  const [row] = await db
    .update(challenges)
    .set({ usedAt: now })
    .where(
      and(eq(challenges.id, id), eq(challenges.memberId, memberId), eq(challenges.purpose, purpose), isNull(challenges.usedAt), gt(challenges.expiresAt, now)),
    )
    .returning();
  return row;
}

export async function insertSession(db: Db, row: typeof sessions.$inferInsert): Promise<void> {
  await db.insert(sessions).values(row);
}

/** Sessions with a role, used since `since` and still live: who is working on the desk now. Newest first. */
export async function busySessions(db: Db, since: Date, now: Date): Promise<{ memberId: string; name: string; role: SessionRow['role'] }[]> {
  return db
    .select({ memberId: sessions.memberId, name: members.name, role: sessions.role })
    .from(sessions)
    .innerJoin(members, eq(members.id, sessions.memberId))
    .where(and(isNull(sessions.revokedAt), gt(sessions.expiresAt, now), gt(sessions.lastSeenAt, since), eq(members.state, 'active'), sql`${sessions.role} is not null`))
    .orderBy(desc(sessions.lastSeenAt))
    .limit(50);
}

export async function findLiveSession(db: Db, tokenHash: string, now: Date): Promise<SessionRow | undefined> {
  const [row] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .limit(1);
  return row;
}

export async function updateSession(db: Db, id: string, set: Partial<typeof sessions.$inferInsert>): Promise<void> {
  await db.update(sessions).set(set).where(eq(sessions.id, id));
}

/** Housekeeping: spent challenges and sessions that ended more than 90 days ago. */
export async function sweep(db: Db, now: Date): Promise<{ challenges: number; sessions: number }> {
  const old = new Date(now.getTime() - 90 * 86_400_000);
  const c = await db
    .delete(challenges)
    .where(or(lt(challenges.expiresAt, now), lt(challenges.usedAt, now)))
    .returning({ id: challenges.id });
  const s = await db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, old), lt(sessions.revokedAt, old)))
    .returning({ id: sessions.id });
  return { challenges: c.length, sessions: s.length };
}

/** The team page (A05, O05): every member, newest first, with what the page shows next to each. */
export async function allMembers(db: Db): Promise<MemberRow[]> {
  return db.select().from(members).orderBy(desc(members.createdAt));
}

export async function passkeyStats(db: Db): Promise<{ memberId: string; count: number; lastUsedAt: Date | null }[]> {
  return db
    .select({ memberId: passkeys.memberId, count: sql<number>`count(*)::int`, lastUsedAt: sql<Date | null>`max(${passkeys.lastUsedAt})` })
    .from(passkeys)
    .groupBy(passkeys.memberId)
    .then((rows) => rows.map((r) => ({ ...r, lastUsedAt: r.lastUsedAt ? new Date(r.lastUsedAt) : null })));
}

export async function openInvites(db: Db, now: Date): Promise<{ memberId: string; expiresAt: Date }[]> {
  return db
    .select({ memberId: invites.memberId, expiresAt: sql<Date>`max(${invites.expiresAt})` })
    .from(invites)
    .where(and(isNull(invites.usedAt), gt(invites.expiresAt, now)))
    .groupBy(invites.memberId)
    .then((rows) => rows.map((r) => ({ memberId: r.memberId, expiresAt: new Date(r.expiresAt) })));
}

/** Ends every desk session of one member at once. */
export async function revokeSessions(db: Db, memberId: string, now: Date): Promise<void> {
  await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.memberId, memberId), isNull(sessions.revokedAt)));
}

export async function deletePasskeys(db: Db, memberId: string): Promise<void> {
  await db.delete(passkeys).where(eq(passkeys.memberId, memberId));
}

/** Closes every onboarding link still open for a member, so only the newest one works. */
export async function closeInvites(db: Db, memberId: string, now: Date): Promise<void> {
  await db.update(invites).set({ usedAt: now }).where(and(eq(invites.memberId, memberId), isNull(invites.usedAt)));
}

export type AccessReviewRow = typeof accessReviews.$inferSelect;

export async function accessReviewsIn(db: Db, quarter: string): Promise<AccessReviewRow[]> {
  return db.select().from(accessReviews).where(eq(accessReviews.quarter, quarter));
}

/** A second confirmation in the same quarter, after a change of roles, replaces the first. */
export async function saveAccessReview(db: Db, row: typeof accessReviews.$inferInsert): Promise<void> {
  await db
    .insert(accessReviews)
    .values(row)
    .onConflictDoUpdate({ target: [accessReviews.memberId, accessReviews.quarter], set: { roles: row.roles, reviewedBy: row.reviewedBy, reviewedAt: row.reviewedAt } });
}

// ---- My work ---------------------------------------------------------------------------------------------

export type WorkLook = typeof workLooks.$inferSelect;

export async function workLook(db: Db, memberId: string): Promise<WorkLook | undefined> {
  return (await db.select().from(workLooks).where(eq(workLooks.memberId, memberId)).limit(1))[0];
}

export async function saveWorkLook(db: Db, memberId: string, look: Omit<WorkLook, 'memberId'>): Promise<void> {
  await db.insert(workLooks).values({ memberId, ...look }).onConflictDoUpdate({ target: workLooks.memberId, set: look });
}

/** The newest entry in the audit log. Its key is the log's order, so this reads one index entry. */
export async function lastAuditSeq(db: Db): Promise<number> {
  const [top] = await db.select({ seq: sql<string>`coalesce(max(${auditLog.seq}), 0)` }).from(auditLog);
  return Number(top?.seq ?? 0);
}

/** Staff who can sign in to the desk today, for the admin home (Z01). */
export async function activeStaffCount(db: Db): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(members).where(eq(members.state, 'active'));
  return Number(row?.n ?? 0);
}
