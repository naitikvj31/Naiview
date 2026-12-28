/**
 * Appeals against a locked account (O03, J10). One per lock, within 30 days of it. A trust lead who did not lock the
 * account decides within 5 working days, and the person gets the answer word for word.
 */
import { and, asc, count, desc, eq, isNotNull, isNull, lt } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit, hitLimit } from '../../platform/store';
import { tidyText } from '../../platform/text';
import { addWorkingDays } from '../../platform/zone';
import { emailDate, sendEmail } from '../../views/email/send';
import { checkLockAnswer, checkLockAppeal, LOCK_APPEAL, lockAppealRef } from './domain';
import * as repo from './repo';
import { accountAppeals, users } from './tables';

const DAY = 86_400_000;

type AppealRow = typeof accountAppeals.$inferSelect;

interface LockAppeal {
  ref: string;
  body: string;
  createdAt: Date;
  dueAt: Date;
  outcome: 'unlocked' | 'kept' | null;
  answer: string | null;
  decidedAt: Date | null;
}

/** What a locked person sees: why, since when, and where their appeal stands. */
export interface LockState {
  reason: string;
  at: Date;
  appealBy: Date;
  canAppeal: boolean;
  appeal: LockAppeal | null;
}

const viewOf = (a: AppealRow): LockAppeal => ({
  ref: lockAppealRef(a.publicId),
  body: a.body,
  createdAt: a.createdAt,
  dueAt: a.dueAt,
  outcome: a.outcome,
  answer: a.answer,
  decidedAt: a.decidedAt,
});

export async function lockStateOf(deps: Pick<Deps, 'db' | 'now'>, userId: string): Promise<LockState | null> {
  const u = await repo.findUserById(deps.db, userId);
  if (!u?.lockReason || !u.lockedAt) return null;
  const [a] = await deps.db
    .select()
    .from(accountAppeals)
    .where(and(eq(accountAppeals.userId, userId), eq(accountAppeals.lockedAt, u.lockedAt)))
    .limit(1);
  const appealBy = new Date(u.lockedAt.getTime() + LOCK_APPEAL.days * DAY);
  return { reason: u.lockReason, at: u.lockedAt, appealBy, canAppeal: !a && deps.now() <= appealBy, appeal: a ? viewOf(a) : null };
}

export type LockAppealResult = { kind: 'ok' } | { kind: 'closed' } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'too_many'; retryAfterSec: number };

export async function fileLockAppeal(deps: Deps, userId: string, text: string): Promise<LockAppealResult> {
  const now = deps.now();
  if (!(await lockStateOf(deps, userId))?.canAppeal) return { kind: 'closed' };
  const body = tidyText(text);
  const errors = checkLockAppeal(body);
  if (errors.length) return { kind: 'invalid', errors };
  const limit = await hitLimit(deps.db, `lock-appeal:${userId}`, LOCK_APPEAL.perDay, 86_400, now);
  if (!limit.ok) return { kind: 'too_many', retryAfterSec: limit.retryAfterSec };
  return deps.db.transaction(async (tx): Promise<LockAppealResult> => {
    // Read again with the account locked: an unlock closes the appeals it finds, so one sent just after would stay open.
    const [u] = await repo.lockUsers(tx, [userId]);
    const state = await lockStateOf({ db: tx, now: deps.now }, userId);
    if (!u || !state?.canAppeal) return { kind: 'closed' };
    const id = uuidv7(now.getTime());
    const [added] = await tx
      .insert(accountAppeals)
      .values({
        id,
        publicId: randomId(8),
        userId,
        lockedAt: state.at,
        lockedBy: u.lockedBy,
        lockReason: state.reason,
        body,
        createdAt: now,
        dueAt: addWorkingDays(now, LOCK_APPEAL.decideWorkingDays),
      })
      .onConflictDoNothing()
      .returning({ id: accountAppeals.id });
    if (!added) return { kind: 'closed' };
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'account.appealed', target: `user:${userId}` }, now);
    await emit(tx, 'account.appealed', { appealId: id }, now);
    return { kind: 'ok' };
  });
}

/** One appeal as the desk sees it. */
export interface LockAppealLine {
  publicId: string;
  ref: string;
  userId: string;
  name: string | null;
  lockedAt: Date;
  lockedBy: string | null;
  lockReason: string;
  body: string;
  createdAt: Date;
  dueAt: Date;
  outcome: 'unlocked' | 'kept' | null;
  answer: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
}

const lineSelect = {
  publicId: accountAppeals.publicId,
  userId: accountAppeals.userId,
  name: users.displayName,
  lockedAt: accountAppeals.lockedAt,
  lockedBy: accountAppeals.lockedBy,
  lockReason: accountAppeals.lockReason,
  body: accountAppeals.body,
  createdAt: accountAppeals.createdAt,
  dueAt: accountAppeals.dueAt,
  outcome: accountAppeals.outcome,
  answer: accountAppeals.answer,
  decidedBy: accountAppeals.decidedBy,
  decidedAt: accountAppeals.decidedAt,
};

const withRef = <T extends { publicId: string }>(r: T) => ({ ...r, ref: lockAppealRef(r.publicId) });

/** Open appeals, soonest deadline first; or the latest decided. */
export async function lockAppealList(db: Db, show: 'open' | 'decided', limit = 100): Promise<LockAppealLine[]> {
  const rows = await db
    .select(lineSelect)
    .from(accountAppeals)
    .innerJoin(users, eq(users.id, accountAppeals.userId))
    .where(show === 'open' ? isNull(accountAppeals.outcome) : isNotNull(accountAppeals.outcome))
    .orderBy(show === 'open' ? asc(accountAppeals.dueAt) : desc(accountAppeals.decidedAt))
    .limit(limit);
  return rows.map(withRef);
}

export async function openLockAppealCount(db: Db): Promise<number> {
  const [r] = await db.select({ n: count() }).from(accountAppeals).where(isNull(accountAppeals.outcome));
  return r?.n ?? 0;
}

export async function lockAppealByRef(db: Db, publicId: string): Promise<LockAppealLine | null> {
  if (!/^[a-z0-9]{8}$/.test(publicId)) return null;
  const [r] = await db.select(lineSelect).from(accountAppeals).innerJoin(users, eq(users.id, accountAppeals.userId)).where(eq(accountAppeals.publicId, publicId)).limit(1);
  return r ? withRef(r) : null;
}

export type DecideResult = { kind: 'ok' } | { kind: 'gone' } | { kind: 'own' } | { kind: 'invalid'; errors: FieldError[] };

/** Unlocks the account or keeps it locked. Whoever locked it may unlock it, but never uphold their own lock. */
export async function decideLockAppeal(deps: Deps, a: { publicId: string; by: string; outcome: string; answer: string }): Promise<DecideResult> {
  const now = deps.now();
  const answer = tidyText(a.answer);
  const errors = checkLockAnswer(a.outcome, answer);
  if (errors.length) return { kind: 'invalid', errors };
  const outcome = a.outcome as 'unlocked' | 'kept';
  return deps.db.transaction(async (tx): Promise<DecideResult> => {
    const [found] = await tx.select({ userId: accountAppeals.userId }).from(accountAppeals).where(eq(accountAppeals.publicId, a.publicId)).limit(1);
    if (!found) return { kind: 'gone' };
    // The account before the appeal, as an unlock from the person's page does, so the two can't wait on each other.
    const [u] = await repo.lockUsers(tx, [found.userId]);
    const [row] = await tx.select().from(accountAppeals).where(eq(accountAppeals.publicId, a.publicId)).limit(1).for('update');
    if (!row || row.outcome) return { kind: 'gone' };
    if (row.lockedBy === a.by && outcome === 'kept') return { kind: 'own' };
    await tx.update(accountAppeals).set({ outcome, answer, decidedBy: a.by, decidedAt: now }).where(eq(accountAppeals.id, row.id));
    const ref = lockAppealRef(row.publicId);
    if (outcome === 'unlocked') {
      // Only the lock this appeal is about: a newer lock needs its own decision.
      if (u?.state === 'suspended' && u.lockedAt?.getTime() === row.lockedAt.getTime()) {
        await repo.updateUser(tx, row.userId, { state: u.displayName ? 'active' : 'pending_details', lockReason: null, lockedAt: null, lockedBy: null, updatedAt: now });
        await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'account.unlocked', target: `user:${row.userId}`, detail: { appeal: ref } }, now);
      }
    }
    await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'account.appeal_decided', target: `user:${row.userId}`, detail: { appeal: ref, outcome } }, now);
    await emit(tx, 'account.appeal_decided', { appealId: row.id }, now);
    return { kind: 'ok' };
  });
}

/** An unlock from the person's page answers any appeal still open about that lock. */
export async function closeLockAppeal(tx: Db, userId: string, lockedAt: Date, by: string, now: Date): Promise<boolean> {
  const rows = await tx
    .update(accountAppeals)
    .set({ outcome: 'unlocked', decidedBy: by, decidedAt: now })
    .where(and(eq(accountAppeals.userId, userId), eq(accountAppeals.lockedAt, lockedAt), isNull(accountAppeals.outcome)))
    .returning({ id: accountAppeals.id });
  return rows.length > 0;
}

/** Decided appeals go a year after the decision. */
export async function sweepLockAppeals(db: Db, now: Date): Promise<number> {
  const rows = await db
    .delete(accountAppeals)
    .where(lt(accountAppeals.decidedAt, new Date(now.getTime() - 365 * DAY)))
    .returning({ id: accountAppeals.id });
  return rows.length;
}

/** The person's own appeals, for their data download. */
export async function lockAppealsOf(db: Db, userId: string) {
  const rows = await db.select().from(accountAppeals).where(eq(accountAppeals.userId, userId)).orderBy(asc(accountAppeals.createdAt));
  return rows.map((a) => ({
    appeal: lockAppealRef(a.publicId),
    lockReason: a.lockReason,
    lockedAt: a.lockedAt.toISOString(),
    sent: a.createdAt.toISOString(),
    yourWords: a.body,
    outcome: a.outcome === 'unlocked' ? 'Unlocked' : a.outcome === 'kept' ? 'Kept locked' : 'Waiting',
    answer: a.answer,
    decided: a.decidedAt?.toISOString() ?? null,
  }));
}

/** The service's recipientOf, here so the service can import this file without a cycle. */
async function recipientOf(deps: Pick<Deps, 'db' | 'keys'>, userId: string) {
  const u = await repo.findUserById(deps.db, userId);
  return u ? { email: await deps.keys.decrypt(u.emailEnc), firstName: u.displayName?.split(/\s+/)[0] || 'there' } : null;
}

const ofAppeal = async (db: Db, id: string) => (await db.select().from(accountAppeals).where(eq(accountAppeals.id, id)).limit(1))[0];

export const lockEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'account.locked': async (deps, p) => {
    const u = await repo.findUserById(deps.db, String(p.userId));
    const to = await recipientOf(deps, String(p.userId));
    if (!u?.lockReason || !u.lockedAt || !to) return;
    await sendEmail(deps, to.email, 'B13', {
      firstName: to.firstName,
      reasonText: u.lockReason,
      appealBy: emailDate(new Date(u.lockedAt.getTime() + LOCK_APPEAL.days * DAY)),
      appealPath: '/account/appeal',
    });
  },
  'account.unlocked': async (deps, p) => {
    const to = await recipientOf(deps, String(p.userId));
    if (to) await sendEmail(deps, to.email, 'B15', { firstName: to.firstName, why: 'unlocked', answer: '', about: 'lock' });
  },
  'account.appealed': async (deps, p) => {
    const a = await ofAppeal(deps.db, String(p.appealId));
    const to = a ? await recipientOf(deps, a.userId) : null;
    if (a && to) await sendEmail(deps, to.email, 'B19', { firstName: to.firstName, appealId: lockAppealRef(a.publicId), due: emailDate(a.dueAt), about: 'lock' });
  },
  'account.appeal_decided': async (deps, p) => {
    const a = await ofAppeal(deps.db, String(p.appealId));
    const to = a ? await recipientOf(deps, a.userId) : null;
    if (!a || !to || !a.outcome) return;
    if (a.outcome === 'unlocked') await sendEmail(deps, to.email, 'B15', { firstName: to.firstName, why: 'appeal', answer: a.answer ?? '', about: 'lock' });
    else await sendEmail(deps, to.email, 'B20', { firstName: to.firstName, appealId: lockAppealRef(a.publicId), answer: a.answer ?? '', about: 'lock' });
  },
};
