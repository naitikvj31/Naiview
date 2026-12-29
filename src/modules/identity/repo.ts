/** Identity's database access. Only this module touches the identity schema. */
import { and, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, notExists, or, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { NEWS_WORDING, type SignInMethod } from './domain';
import { accountBans, backupCodes, confirmations, emailChanges, leakBlocks, loginCodes, loginPauses, passkeyChallenges, passkeys, passwordFails, passwordResets, pendingSignIns, sessions, twoStep, users } from './tables';

export type UserRow = typeof users.$inferSelect;
export type LoginCodeRow = typeof loginCodes.$inferSelect;
export type ConfirmationRow = typeof confirmations.$inferSelect;
export type PasskeyRow = typeof passkeys.$inferSelect;
export type EmailChangeRow = typeof emailChanges.$inferSelect;

export async function findUserByEmailHash(db: Db, emailHash: string): Promise<UserRow | undefined> {
  const rows = await db.select().from(users).where(eq(users.emailHash, emailHash)).limit(1);
  return rows[0];
}

export async function findUserById(db: Db, id: string): Promise<UserRow | undefined> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row;
}

/**
 * For a check that must still hold when the change is written: the rows stay locked until the transaction ends. Always in
 * one order, so two changes that share accounts can't each hold a row the other waits for.
 *
 * A transaction that needs more takes its locks in this order: accounts, then reviews, then the audit log. The audit log
 * is one lock for the whole site, held until commit, so a row waited for after it can deadlock with whoever holds that
 * row and wants to write its own entry. "No key update" lets others still add rows that point to the account, such as a
 * notification, which would otherwise be such a wait.
 */
export async function lockUsers(tx: Db, ids: string[]): Promise<UserRow[]> {
  return tx.select().from(users).where(inArray(users.id, ids)).orderBy(users.id).for('no key update');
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

/** Keeps a person's zone. A guess only fills a gap. Checked in the update, so two pages at once agree. */
export async function keepZone(db: Db, id: string, zone: string, guessed: boolean): Promise<void> {
  await db.update(users).set({ timeZone: zone }).where(and(eq(users.id, id), guessed ? isNull(users.timeZone) : sql`${users.timeZone} is distinct from ${zone}`));
}

/** Finishes a new account. False when it isn't waiting for its details: a lock or ban made meanwhile must stand. */
export async function finishDetails(db: Db, id: string, set: Partial<typeof users.$inferInsert>): Promise<boolean> {
  const rows = await db.update(users).set({ ...set, state: 'active' }).where(and(eq(users.id, id), eq(users.state, 'pending_details'))).returning({ id: users.id });
  return rows.length > 0;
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

/** A business team's session limits for its people (Y04), already the strictest of each person's teams. */
export async function setSessionRules(db: Db, rules: { userId: string; days: number | null; idle: number | null }[]): Promise<void> {
  for (const r of rules) await db.update(users).set({ sessionDays: r.days, idleMinutes: r.idle }).where(eq(users.id, r.userId));
}

export async function revokeSessionByHash(db: Db, tokenHash: string, now: Date): Promise<void> {
  await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
}

export async function listSessions(db: Db, userId: string, now: Date) {
  return db
    .select({ id: sessions.id, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, userAgent: sessions.userAgent, signInMethod: sessions.signInMethod })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .orderBy(sql`${sessions.lastSeenAt} desc`);
}

/**
 * Sessions alive at some time since `since`, newest first: each sign-in since then, and each session a confirmation since
 * then was given in, even one that began earlier. A session's end never moves before a request it served.
 */
export async function sessionsSince(db: Db, userId: string, since: Date) {
  return db
    .select({ id: sessions.id, createdAt: sessions.createdAt, userAgent: sessions.userAgent, country: sessions.country, newDevice: sessions.newDevice, signInMethod: sessions.signInMethod })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), gte(sessions.expiresAt, since), or(isNull(sessions.revokedAt), gte(sessions.revokedAt, since))))
    .orderBy(desc(sessions.createdAt));
}

export async function revokeSessionById(db: Db, userId: string, id: string, now: Date): Promise<void> {
  await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.id, id), eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

/** Ends every live session of this person. Returns how many ended. */
export async function revokeAllSessions(db: Db, userId: string, now: Date): Promise<number> {
  const ended = await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .returning({ one: sql<number>`1` });
  return ended.length;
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

/** One open confirmation per session: asking again closes the one before. */
export async function openConfirmation(db: Db, row: typeof confirmations.$inferInsert, now: Date): Promise<void> {
  await db.update(confirmations).set({ usedAt: now }).where(and(eq(confirmations.sessionId, row.sessionId), isNull(confirmations.usedAt)));
  await db.insert(confirmations).values(row);
}

/** Only the session that asked can see or use a confirmation. */
export async function findConfirmation(db: Db, id: string, userId: string, sessionId: string): Promise<ConfirmationRow | undefined> {
  const [row] = await db
    .select()
    .from(confirmations)
    .where(and(eq(confirmations.id, id), eq(confirmations.userId, userId), eq(confirmations.sessionId, sessionId), isNull(confirmations.usedAt)))
    .limit(1);
  return row;
}

/** Like takeTry for sign-in codes: the try is counted before the code is compared. Null when none are left. */
export async function takeConfirmTry(db: Db, id: string, max: number): Promise<number | null> {
  const rows = await db
    .update(confirmations)
    .set({ attempts: sql`${confirmations.attempts} + 1` })
    .where(and(eq(confirmations.id, id), isNull(confirmations.usedAt), lt(confirmations.attempts, max)))
    .returning({ attempts: confirmations.attempts });
  return rows[0]?.attempts ?? null;
}

/** Marks it used. False when it already was, so two requests sent together can't both act. */
export async function spendConfirmation(db: Db, id: string, now: Date): Promise<boolean> {
  const rows = await db.update(confirmations).set({ usedAt: now }).where(and(eq(confirmations.id, id), isNull(confirmations.usedAt))).returning({ id: confirmations.id });
  return rows.length > 0;
}

export async function renewConfirmation(db: Db, id: string, codeHash: string, now: Date, expiresAt: Date): Promise<void> {
  await db.update(confirmations).set({ codeHash, attempts: 0, createdAt: now, expiresAt }).where(and(eq(confirmations.id, id), isNull(confirmations.usedAt)));
}

/** Confirmations that were used or ran out before `before`. */
export async function deleteSpentConfirmations(db: Db, before: Date): Promise<number> {
  const gone = await db
    .delete(confirmations)
    .where(or(lt(confirmations.usedAt, before), lt(confirmations.expiresAt, before)))
    .returning({ id: confirmations.id });
  return gone.length;
}

export async function setDeletion(db: Db, id: string, d: { at: Date; keepReviews: boolean } | null, now: Date): Promise<boolean> {
  const rows = await db
    .update(users)
    .set(d ? { deleteAt: d.at, deleteKeepReviews: d.keepReviews, deleteRemindedAt: null, updatedAt: now } : { deleteAt: null, deleteKeepReviews: null, deleteRemindedAt: null, updatedAt: now })
    .where(and(eq(users.id, id), d ? isNull(users.deleteAt) : isNotNull(users.deleteAt)))
    .returning({ id: users.id });
  return rows.length > 0;
}

/**
 * Accounts whose delete date has come, oldest first. One with an undecided ban appeal waits for the answer: a banned
 * person can't sign in to keep the account, and lifting the ban lets them.
 */
export async function deletionsDue(db: Db, now: Date, limit: number): Promise<UserRow[]> {
  const appealOpen = db
    .select({ one: sql`1` })
    .from(accountBans)
    .where(and(eq(accountBans.userId, users.id), isNotNull(accountBans.appealedAt), isNull(accountBans.appealOutcome)));
  return db.select().from(users).where(and(isNotNull(users.deleteAt), lte(users.deleteAt, now), notExists(appealOpen))).orderBy(users.deleteAt).limit(limit);
}

/** Accounts deleted within `until` that haven't had the reminder. */
export async function remindersDue(db: Db, now: Date, until: Date, limit: number): Promise<UserRow[]> {
  return db
    .select()
    .from(users)
    .where(and(isNotNull(users.deleteAt), gt(users.deleteAt, now), lte(users.deleteAt, until), isNull(users.deleteRemindedAt)))
    .orderBy(users.deleteAt)
    .limit(limit);
}

export async function markReminded(db: Db, id: string, now: Date): Promise<boolean> {
  const rows = await db.update(users).set({ deleteRemindedAt: now }).where(and(eq(users.id, id), isNull(users.deleteRemindedAt))).returning({ id: users.id });
  return rows.length > 0;
}

/** Removes the account and every sign-in record that names it. Sessions and confirmations go with the row. */
export async function eraseUser(db: Db, user: Pick<UserRow, 'id' | 'emailHash'>): Promise<void> {
  await db.delete(loginCodes).where(eq(loginCodes.emailHash, user.emailHash));
  await db.delete(loginPauses).where(eq(loginPauses.emailHash, user.emailHash));
  await db.delete(passwordFails).where(eq(passwordFails.emailHash, user.emailHash));
  await db.delete(users).where(eq(users.id, user.id));
}

/** Every session, ended ones too, newest first: the sign-in history in a data download. */
export async function allSessions(db: Db, userId: string) {
  return db
    .select({ createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, expiresAt: sessions.expiresAt, revokedAt: sessions.revokedAt, userAgent: sessions.userAgent, country: sessions.country, signInMethod: sessions.signInMethod })
    .from(sessions)
    .where(eq(sessions.userId, userId))
    .orderBy(desc(sessions.createdAt));
}

/** The desk's people search: by part of the name, at most `limit`, newest first. */
export async function usersByName(db: Db, part: string, limit: number): Promise<UserRow[]> {
  const like = `%${part.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  return db.select().from(users).where(ilike(users.displayName, like)).orderBy(sql`${users.createdAt} desc`).limit(limit);
}

export async function sessionStats(db: Db, userId: string, now: Date): Promise<{ live: number; lastSeenAt: Date | null }> {
  const [row] = await db
    .select({ live: sql<number>`count(*) filter (where ${sessions.revokedAt} is null and ${sessions.expiresAt} > ${now})::int`, last: sql<Date | null>`max(${sessions.lastSeenAt})` })
    .from(sessions)
    .where(eq(sessions.userId, userId));
  return { live: row?.live ?? 0, lastSeenAt: row?.last ? new Date(row.last) : null };
}

/** People by id, with when each last used NaiView. */
export async function usersSeen(db: Db, ids: string[]): Promise<{ user: UserRow; lastSeenAt: Date | null }[]> {
  if (!ids.length) return [];
  const rows = await db
    .select({ user: users, last: sql<Date | null>`(select max(${sessions.lastSeenAt}) from ${sessions} where ${sessions.userId} = ${users.id})` })
    .from(users)
    .where(inArray(users.id, ids));
  return rows.map((r) => ({ user: r.user, lastSeenAt: r.last ? new Date(r.last) : null }));
}

export async function findUserByProfileHandle(db: Db, handle: string): Promise<UserRow | undefined> {
  const [row] = await db.select().from(users).where(eq(users.profileHandle, handle)).limit(1);
  return row;
}

export async function usersWithProfile(db: Db, ids: string[]): Promise<UserRow[]> {
  return db.select().from(users).where(and(inArray(users.id, ids), isNotNull(users.profileHandle)));
}

// ---- Passwords (section 43) ----

export async function passwordFailsFor(db: Db, emailHash: string) {
  const [row] = await db.select().from(passwordFails).where(eq(passwordFails.emailHash, emailHash)).limit(1);
  return row;
}

/** Counts one wrong password in one statement, so tries sent together all count. Starts again after the window. */
export async function addPasswordFail(db: Db, emailHash: string, now: Date, windowStart: Date): Promise<number> {
  const [row] = await db
    .insert(passwordFails)
    .values({ emailHash, count: 1, firstAt: now })
    .onConflictDoUpdate({
      target: passwordFails.emailHash,
      set: {
        count: sql`case when ${passwordFails.firstAt} < ${windowStart} then 1 else ${passwordFails.count} + 1 end`,
        firstAt: sql`case when ${passwordFails.firstAt} < ${windowStart} then ${now} else ${passwordFails.firstAt} end`,
      },
    })
    .returning({ count: passwordFails.count });
  return row?.count ?? 1;
}

export async function pausePassword(db: Db, emailHash: string, until: Date, now: Date): Promise<void> {
  await db.update(passwordFails).set({ count: 0, firstAt: now, pausedUntil: until }).where(eq(passwordFails.emailHash, emailHash));
}

export async function clearPasswordFails(db: Db, emailHash: string): Promise<void> {
  await db.delete(passwordFails).where(eq(passwordFails.emailHash, emailHash));
}

/** A new reset link ends every older one, so only the newest works. */
export async function openPasswordReset(db: Db, row: typeof passwordResets.$inferInsert, now: Date): Promise<void> {
  await db.update(passwordResets).set({ endedAt: now }).where(and(eq(passwordResets.userId, row.userId), isNull(passwordResets.endedAt)));
  await db.insert(passwordResets).values(row);
}

export async function livePasswordReset(db: Db, tokenHash: string, now: Date) {
  const [row] = await db
    .select()
    .from(passwordResets)
    .where(and(eq(passwordResets.tokenHash, tokenHash), isNull(passwordResets.endedAt), gt(passwordResets.expiresAt, now)))
    .limit(1);
  return row;
}

/** Ends every reset link of an account, as when its email moves to a new address. */
export async function endPasswordResetsOf(db: Db, userId: string, now: Date): Promise<void> {
  await db.update(passwordResets).set({ endedAt: now }).where(and(eq(passwordResets.userId, userId), isNull(passwordResets.endedAt)));
}

/** Ends a reset link if it still works. Two saves sent together can't both use it. */
export async function spendPasswordReset(db: Db, id: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(passwordResets)
    .set({ endedAt: now })
    .where(and(eq(passwordResets.id, id), isNull(passwordResets.endedAt), gt(passwordResets.expiresAt, now)))
    .returning({ one: sql<number>`1` });
  return rows.length > 0;
}

/** Ended or run-out reset links, and wrong-password counts that can no longer pause anyone. */
export async function deleteEndedPasswordRows(db: Db, before: Date, now: Date): Promise<{ links: number; fails: number }> {
  const links = await db
    .delete(passwordResets)
    .where(or(lt(passwordResets.endedAt, before), lt(passwordResets.expiresAt, before)))
    .returning({ one: sql<number>`1` });
  const fails = await db
    .delete(passwordFails)
    .where(and(lt(passwordFails.firstAt, before), or(isNull(passwordFails.pausedUntil), lt(passwordFails.pausedUntil, now))))
    .returning({ one: sql<number>`1` });
  return { links: links.length, fails: fails.length };
}

// ---- Passkeys (P05) ----

export async function passkeysOf(db: Db, userId: string): Promise<PasskeyRow[]> {
  return db.select().from(passkeys).where(eq(passkeys.userId, userId)).orderBy(passkeys.createdAt);
}

export async function passkeyByCredential(db: Db, credentialId: string): Promise<PasskeyRow | undefined> {
  return (await db.select().from(passkeys).where(eq(passkeys.credentialId, credentialId)).limit(1))[0];
}

export async function insertPasskey(db: Db, row: typeof passkeys.$inferInsert): Promise<void> {
  await db.insert(passkeys).values(row);
}

export async function usePasskey(db: Db, id: string, counter: number, now: Date): Promise<void> {
  await db.update(passkeys).set({ counter, lastUsedAt: now }).where(eq(passkeys.id, id));
}

/** Only the owner's own passkey goes; returns its name, or null if it wasn't theirs. */
export async function deletePasskey(db: Db, id: string, userId: string): Promise<string | null> {
  const [row] = await db.delete(passkeys).where(and(eq(passkeys.id, id), eq(passkeys.userId, userId))).returning({ name: passkeys.name });
  return row?.name ?? null;
}

export async function deletePasskeysOf(db: Db, userId: string): Promise<number> {
  return (await db.delete(passkeys).where(eq(passkeys.userId, userId)).returning({ id: passkeys.id })).length;
}

export async function insertPasskeyChallenge(db: Db, row: typeof passkeyChallenges.$inferInsert): Promise<void> {
  await db.insert(passkeyChallenges).values(row);
}

/** Spends a challenge: once, before it expires, for the purpose and person it was made for. */
export async function takePasskeyChallenge(db: Db, id: string, userId: string | null, purpose: 'register' | 'signin', now: Date) {
  const [row] = await db
    .update(passkeyChallenges)
    .set({ usedAt: now })
    .where(
      and(
        eq(passkeyChallenges.id, id),
        userId ? eq(passkeyChallenges.userId, userId) : isNull(passkeyChallenges.userId),
        eq(passkeyChallenges.purpose, purpose),
        isNull(passkeyChallenges.usedAt),
        gt(passkeyChallenges.expiresAt, now),
      ),
    )
    .returning();
  return row;
}

export async function deleteOldPasskeyChallenges(db: Db, before: Date): Promise<number> {
  return (await db.delete(passkeyChallenges).where(lt(passkeyChallenges.expiresAt, before)).returning({ id: passkeyChallenges.id })).length;
}

export async function sessionIsNewDevice(db: Db, id: string): Promise<boolean> {
  const rows = await db.select({ v: sessions.newDevice }).from(sessions).where(eq(sessions.id, id)).limit(1);
  return rows[0]?.v ?? false;
}

export async function openEmailChange(db: Db, row: typeof emailChanges.$inferInsert): Promise<void> {
  await db.insert(emailChanges).values(row);
}

export async function findOpenEmailChange(db: Db, userId: string): Promise<EmailChangeRow | undefined> {
  return (await db.select().from(emailChanges).where(and(eq(emailChanges.userId, userId), isNull(emailChanges.endedAt))).limit(1))[0];
}

export async function findEmailChange(db: Db, id: string): Promise<EmailChangeRow | undefined> {
  return (await db.select().from(emailChanges).where(eq(emailChanges.id, id)).limit(1))[0];
}

/** Ends an open change. False when it had already ended, so two requests can't both act on it. */
export async function endEmailChange(db: Db, id: string, outcome: 'changed' | 'cancelled' | 'taken', now: Date): Promise<boolean> {
  const rows = await db
    .update(emailChanges)
    .set({ endedAt: now, outcome })
    .where(and(eq(emailChanges.id, id), isNull(emailChanges.endedAt)))
    .returning({ id: emailChanges.id });
  return rows.length > 0;
}

export async function dueEmailChanges(db: Db, now: Date, limit: number): Promise<EmailChangeRow[]> {
  return db
    .select()
    .from(emailChanges)
    .where(and(isNull(emailChanges.endedAt), lte(emailChanges.dueAt, now)))
    .orderBy(emailChanges.dueAt)
    .limit(limit);
}

export async function deleteEndedEmailChanges(db: Db, before: Date): Promise<number> {
  return (await db.delete(emailChanges).where(and(isNotNull(emailChanges.endedAt), lt(emailChanges.endedAt, before))).returning({ id: emailChanges.id })).length;
}

/** Two-step sign-in's rows for one account (J08): the method and the backup codes. True if it was on. */
export async function deleteTwoStepOf(db: Db, userId: string): Promise<boolean> {
  const gone = await db.delete(twoStep).where(eq(twoStep.userId, userId)).returning({ onAt: twoStep.onAt });
  await db.delete(backupCodes).where(eq(backupCodes.userId, userId));
  return !!gone[0]?.onAt;
}

/** Every sign-in of the account still waiting for its second step. */
export async function deletePendingOf(db: Db, userId: string): Promise<void> {
  await db.delete(pendingSignIns).where(eq(pendingSignIns.userId, userId));
}

/** Sign-ins that waited too long for their second step, and two-step setups or new codes left since `setupBefore`. */
export async function deleteStaleTwoStep(db: Db, now: Date, setupBefore: Date): Promise<number> {
  const pending = await db.delete(pendingSignIns).where(lt(pendingSignIns.expiresAt, now)).returning({ id: pendingSignIns.id });
  const setups = await db.delete(twoStep).where(and(isNull(twoStep.onAt), lt(twoStep.createdAt, setupBefore))).returning({ id: twoStep.userId });
  const codes = await db
    .update(twoStep)
    .set({ newCodesEnc: null, newCodesAt: null })
    .where(and(isNotNull(twoStep.onAt), lt(twoStep.newCodesAt, setupBefore)))
    .returning({ id: twoStep.userId });
  return pending.length + setups.length + codes.length;
}

/** Two-step sign-in as the data download shows it: never the secret or the codes. Null when it's off. */
export async function twoStepOf(db: Db, userId: string): Promise<{ onAt: Date; method: 'app' | 'passkey'; codesLeft: number } | null> {
  const [row] = await db.select({ onAt: twoStep.onAt, method: twoStep.method }).from(twoStep).where(eq(twoStep.userId, userId)).limit(1);
  if (!row?.onAt) return null;
  const [n] = await db.select({ n: count() }).from(backupCodes).where(and(eq(backupCodes.userId, userId), isNull(backupCodes.usedAt)));
  return { onAt: row.onAt, method: row.method, codesLeft: n?.n ?? 0 };
}

/** Members (banned accounts aside), and how many have two-step sign-in on, for the admin home (Z01). */
/** Marks the password as found in a leak: once per password, and only if it is still the one set at `setAt`. */
export async function markPasswordLeaked(db: Db, userId: string, setAt: Date, now: Date): Promise<boolean> {
  const rows = await db
    .update(users)
    .set({ passwordLeakedAt: now })
    .where(and(eq(users.id, userId), eq(users.passwordSetAt, setAt), isNull(users.passwordLeakedAt)))
    .returning({ id: users.id });
  return rows.length > 0;
}

const monthOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

/** One more new password the leak check refused this month. */
export async function countLeakBlock(db: Db, now: Date): Promise<void> {
  await db
    .insert(leakBlocks)
    .values({ month: monthOf(now), n: 1 })
    .onConflictDoUpdate({ target: leakBlocks.month, set: { n: sql`${leakBlocks.n} + 1` } });
}

/** Sign-ins since the start of `from`'s month by how they began, and the new passwords the leak check refused (Z01). */
export async function signInNumbers(db: Db, from: Date): Promise<{ methods: Record<SignInMethod, number>; leaksBlocked: number }> {
  const [rows, [b]] = await Promise.all([
    db
      .select({ m: sessions.signInMethod, n: count() })
      .from(sessions)
      .where(and(gte(sessions.createdAt, monthOf(from)), isNotNull(sessions.signInMethod)))
      .groupBy(sessions.signInMethod),
    db
      .select({ n: sql<string>`coalesce(sum(${leakBlocks.n}), 0)` })
      .from(leakBlocks)
      .where(gte(leakBlocks.month, monthOf(from))),
  ]);
  const methods: Record<SignInMethod, number> = { code: 0, password: 0, passkey: 0 };
  for (const r of rows) if (r.m) methods[r.m] = Number(r.n);
  return { methods, leaksBlocked: Number(b?.n ?? 0) };
}

/** Whether at least one of these accounts can act: not locked, banned or erased. */
export async function anyActiveAccount(db: Db, ids: string[]): Promise<boolean> {
  if (!ids.length) return false;
  return (await db.select({ id: users.id }).from(users).where(and(inArray(users.id, ids), eq(users.state, 'active'))).limit(1)).length > 0;
}

/**
 * Active member accounts after `after` in id order, a batch at a time: who hears about a change to the terms or the
 * privacy notice. Staff accounts are left out; their work rules aren't the terms of use.
 */
export async function activeUserIdsAfter(db: Db, after: string | null, limit: number): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.state, 'active'), eq(users.kind, 'member'), after ? gt(users.id, after) : undefined))
    .orderBy(users.id)
    .limit(limit);
  return rows.map((r) => r.id);
}

/** Who reads NaiView news: active members who ticked today's wording and haven't asked to delete their account. */
const newsReader = () => and(eq(users.state, 'active'), eq(users.kind, 'member'), eq(users.newsletter, true), eq(users.newsWording, NEWS_WORDING), isNull(users.deleteAt));

/** The next readers after `after`, by id: one batch of an issue. */
export async function newsReadersAfter(db: Db, after: string | null, limit: number): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(newsReader(), after ? gt(users.id, after) : undefined))
    .orderBy(users.id)
    .limit(limit);
  return rows.map((r) => r.id);
}

export async function newsReaderCount(db: Db): Promise<number> {
  const [r] = await db.select({ n: count() }).from(users).where(newsReader());
  return Number(r?.n ?? 0);
}

export async function memberCounts(db: Db): Promise<{ members: number; twoStep: number }> {
  const live = and(eq(users.kind, 'member'), ne(users.state, 'banned'));
  const [[m], [t]] = await Promise.all([
    db.select({ n: count() }).from(users).where(live),
    db.select({ n: count() }).from(twoStep).innerJoin(users, eq(users.id, twoStep.userId)).where(and(live, isNotNull(twoStep.onAt))),
  ]);
  return { members: Number(m?.n ?? 0), twoStep: Number(t?.n ?? 0) };
}
