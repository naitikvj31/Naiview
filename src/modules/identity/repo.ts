/** Identity's database access. Only this module touches the identity schema. */
import { and, eq, gt, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { loginCodes, loginPauses, sessions, users } from './tables';

export type UserRow = typeof users.$inferSelect;
export type LoginCodeRow = typeof loginCodes.$inferSelect;

export async function findUserByEmailHash(db: Db, emailHash: string): Promise<UserRow | undefined> {
  const rows = await db.select().from(users).where(eq(users.emailHash, emailHash)).limit(1);
  return rows[0];
}

export async function findUserById(db: Db, id: string): Promise<UserRow | undefined> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row;
}

export async function insertUser(db: Db, row: typeof users.$inferInsert): Promise<UserRow> {
  const rows = await db.insert(users).values(row).onConflictDoNothing({ target: users.emailHash }).returning();
  if (rows[0]) return rows[0];
  const existing = await findUserByEmailHash(db, row.emailHash);
  if (!existing) throw new Error('User insert raced and vanished');
  return existing;
}

export async function updateUser(db: Db, id: string, set: Partial<typeof users.$inferInsert>): Promise<void> {
  await db.update(users).set(set).where(eq(users.id, id));
}

export const EVERY_NETWORK = '*';

export async function activePause(db: Db, emailHash: string, networkHash: string, now: Date): Promise<Date | null> {
  const rows = await db
    .select({ until: loginPauses.until })
    .from(loginPauses)
    .where(and(eq(loginPauses.emailHash, emailHash), inArray(loginPauses.networkHash, [networkHash, EVERY_NETWORK]), gt(loginPauses.until, now)))
    .limit(1);
  return rows[0]?.until ?? null;
}

export async function setPause(db: Db, emailHash: string, networkHash: string, until: Date): Promise<void> {
  await db
    .insert(loginPauses)
    .values({ emailHash, networkHash, until })
    .onConflictDoUpdate({ target: [loginPauses.emailHash, loginPauses.networkHash], set: { until } });
}

/** A new code cancels the older ones asked for from the same network (section 28), never someone else's. */
export async function cancelOpenCodes(db: Db, emailHash: string, networkHash: string, now: Date): Promise<void> {
  await db
    .update(loginCodes)
    .set({ consumedAt: now })
    .where(and(eq(loginCodes.emailHash, emailHash), eq(loginCodes.networkHash, networkHash), isNull(loginCodes.consumedAt)));
}

export async function insertLoginCode(db: Db, row: typeof loginCodes.$inferInsert): Promise<void> {
  await db.insert(loginCodes).values(row);
}

export async function deleteLoginCode(db: Db, id: string): Promise<void> {
  await db.delete(loginCodes).where(eq(loginCodes.id, id));
}

export async function findOpenCodeByChallenge(db: Db, challengeHash: string): Promise<LoginCodeRow | undefined> {
  const rows = await db
    .select()
    .from(loginCodes)
    .where(and(eq(loginCodes.challengeHash, challengeHash), isNull(loginCodes.consumedAt)))
    .limit(1);
  return rows[0];
}

/**
 * Takes one of the code's tries before it is compared, so guesses sent at the same moment can't get extra ones.
 * Returns how many are now used, or null when none are left or the code was used meanwhile.
 */
export async function takeTry(db: Db, id: string, max: number): Promise<number | null> {
  const rows = await db
    .update(loginCodes)
    .set({ attempts: sql`${loginCodes.attempts} + 1` })
    .where(and(eq(loginCodes.id, id), isNull(loginCodes.consumedAt), lt(loginCodes.attempts, max)))
    .returning({ attempts: loginCodes.attempts });
  return rows[0]?.attempts ?? null;
}

/** Marks a code used. Returns false when another request used it first. */
export async function consumeCode(db: Db, id: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(loginCodes)
    .set({ consumedAt: now })
    .where(and(eq(loginCodes.id, id), isNull(loginCodes.consumedAt)))
    .returning({ id: loginCodes.id });
  return rows.length === 1;
}

const one = { one: sql<number>`1` };

/** Codes used, cancelled or expired before `before`. Each holds an encrypted email, so none is kept longer. */
export async function deleteSpentCodes(db: Db, before: Date): Promise<number> {
  const gone = await db.delete(loginCodes).where(or(lt(loginCodes.consumedAt, before), lt(loginCodes.expiresAt, before))).returning(one);
  return gone.length;
}

export async function deleteEndedPauses(db: Db, now: Date): Promise<number> {
  const gone = await db.delete(loginPauses).where(lt(loginPauses.until, now)).returning(one);
  return gone.length;
}

/** Sessions that expired or were signed out before `before`. */
export async function deleteEndedSessions(db: Db, before: Date): Promise<number> {
  const gone = await db.delete(sessions).where(or(lt(sessions.expiresAt, before), lt(sessions.revokedAt, before))).returning(one);
  return gone.length;
}

export async function insertSession(db: Db, row: typeof sessions.$inferInsert): Promise<void> {
  await db.insert(sessions).values(row);
}

export async function findLiveSession(db: Db, tokenHash: string, now: Date) {
  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .limit(1);
  return rows[0];
}

export async function touchSession(db: Db, id: string, now: Date, expiresAt: Date): Promise<void> {
  await db.update(sessions).set({ lastSeenAt: now, expiresAt }).where(eq(sessions.id, id));
}

export async function revokeSessionByHash(db: Db, tokenHash: string, now: Date): Promise<void> {
  await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
}

export async function listSessions(db: Db, userId: string, now: Date) {
  return db
    .select({ id: sessions.id, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, userAgent: sessions.userAgent })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .orderBy(sql`${sessions.lastSeenAt} desc`);
}

export async function revokeSessionById(db: Db, userId: string, id: string, now: Date): Promise<void> {
  await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.id, id), eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

/** Ends every live session of this person except one. Returns how many ended. */
export async function revokeOtherSessions(db: Db, userId: string, keepId: string, now: Date): Promise<number> {
  const ended = await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .returning({ one: sql<number>`1` });
  return ended.length;
}
