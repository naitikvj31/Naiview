/**
 * Banning a member account (B14). A trust lead asks, with a reason from a fixed list and a note; nothing changes until a
 * different trust lead approves, and the database refuses the same person. The approval bans the account in one
 * transaction. The person may appeal once, within 30 days, to a trust lead who neither asked nor approved.
 */
import { and, asc, count, desc, eq, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit, hitLimit } from '../../platform/store';
import { tidyText } from '../../platform/text';
import { addWorkingDays } from '../../platform/zone';
import { emailDate, sendEmail } from '../../views/email/send';
import { BAN_REASON_TEXT } from '../../views/email/templates';
import { BAN, BAN_REASONS, type BanReason, banRef, checkBanAnswer, checkBanAsk, checkLockAppeal, LOCK_APPEAL } from './domain';
import * as repo from './repo';
import { dropOpenEmailChange, recipientOf } from './service';
import { accountAppeals, accountBans, users } from './tables';

const DAY = 86_400_000;

type BanRow = typeof accountBans.$inferSelect;

const appealByOf = (decidedAt: Date) => new Date(decidedAt.getTime() + BAN.appealDays * DAY);

/** Why an account can't be banned now, or null when it can. */
async function refusal(tx: Db, u: repo.UserRow | undefined): Promise<string | null> {
  if (!u) return 'This account no longer exists.';
  if (u.kind !== 'member') return 'Only a member account can be banned here.';
  if (u.state === 'banned') return 'This account is already banned.';
  // Deciding the lock appeal first means the person never gets an answer about a lock after their ban.
  const [open] = await tx
    .select({ id: accountAppeals.id })
    .from(accountAppeals)
    .where(and(eq(accountAppeals.userId, u.id), isNull(accountAppeals.outcome)))
    .limit(1);
  return open ? 'Their appeal against the lock is still open. Decide it first.' : null;
}

export type BanAskResult = { kind: 'ok'; publicId: string } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'refused'; message: string };

export async function askBan(deps: Pick<Deps, 'db' | 'now'>, a: { userId: string; by: string; reason: string; note: string }): Promise<BanAskResult> {
  const now = deps.now();
  const checked = checkBanAsk(a.reason, tidyText(a.note).trim());
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  return deps.db.transaction(async (tx): Promise<BanAskResult> => {
    const why = await refusal(tx, await repo.findUserById(tx, a.userId));
    if (why) return { kind: 'refused', message: why };
    const publicId = randomId(8);
    const [row] = await tx
      .insert(accountBans)
      .values({ id: uuidv7(now.getTime()), publicId, userId: a.userId, reason: checked.reason, note: checked.note, askedBy: a.by, askedAt: now })
      .onConflictDoNothing()
      .returning({ id: accountBans.id });
    if (!row) return { kind: 'refused', message: 'A ban already waits for a second trust lead.' };
    await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'account.ban_asked', target: `user:${a.userId}`, detail: { ban: banRef(publicId), reason: checked.reason } }, now);
    return { kind: 'ok', publicId };
  });
}

const NO_THIRD = 'A ban needs a third active trust lead, to decide an appeal. Ask an admin to add one, then approve it.';

export type BanApproval = { kind: 'ok' } | { kind: 'gone' } | { kind: 'same-person' } | { kind: 'refused'; message: string };

/**
 * The second trust lead's yes. `leads` are the active trust leads: without a third, nobody could decide the appeal the
 * person is promised. Every session ends; a sign-in waiting for its second step, reset links and a waiting
 * change of email go too. Published reviews, drafts, invites and business teams stay, as they do for a lock.
 */
export async function approveBan(deps: Pick<Deps, 'db' | 'now'>, publicId: string, by: string, leads: string[]): Promise<BanApproval> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<BanApproval> => {
    const [ban] = await tx
      .select()
      .from(accountBans)
      .where(and(eq(accountBans.publicId, publicId), eq(accountBans.state, 'waiting')))
      .limit(1)
      .for('update');
    if (!ban) return { kind: 'gone' };
    if (ban.askedBy === by) return { kind: 'same-person' };
    if (!leads.some((id) => id !== ban.askedBy && id !== by)) return { kind: 'refused', message: NO_THIRD };
    const [u] = await repo.lockUsers(tx, [ban.userId]);
    const why = await refusal(tx, u);
    if (why || !u) return { kind: 'refused', message: why ?? 'This account no longer exists.' };
    await repo.updateUser(tx, u.id, { state: 'banned', lockReason: null, lockedAt: null, lockedBy: null, updatedAt: now });
    const sessions = await repo.revokeAllSessions(tx, u.id, now);
    await repo.deletePendingOf(tx, u.id);
    await repo.endPasswordResetsOf(tx, u.id, now);
    await dropOpenEmailChange(tx, u.id, now, 'banned', { id: by, kind: 'staff' });
    await tx.update(accountBans).set({ state: 'banned', decidedBy: by, decidedAt: now }).where(eq(accountBans.id, ban.id));
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'account.banned', target: `user:${u.id}`, detail: { ban: banRef(ban.publicId), reason: ban.reason, askedBy: ban.askedBy, sessions } }, now);
    await emit(tx, 'account.banned', { banId: ban.id }, now);
    // Product pages link to a public profile, which a ban hides.
    await emit(tx, 'profile.changed', { userId: u.id }, now);
    return { kind: 'ok' };
  });
}

/** The asker takes it back, or another trust lead disagrees. Nothing happened to the account, so nobody is told. */
export async function sendBackBan(deps: Pick<Deps, 'db' | 'now'>, publicId: string, by: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [ban] = await tx
      .select()
      .from(accountBans)
      .where(and(eq(accountBans.publicId, publicId), eq(accountBans.state, 'waiting')))
      .limit(1)
      .for('update');
    if (!ban) return false;
    await tx.update(accountBans).set({ state: 'sent_back', decidedBy: by, decidedAt: now }).where(eq(accountBans.id, ban.id));
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'account.ban_sent_back', target: `user:${ban.userId}`, detail: { ban: banRef(ban.publicId), askedBy: ban.askedBy } }, now);
    return true;
  });
}

/** One ban as the desk sees it. */
export interface BanLine {
  publicId: string;
  ref: string;
  userId: string;
  name: string | null;
  reason: BanReason;
  note: string;
  state: BanRow['state'];
  askedBy: string;
  askedAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  /** The last day to appeal, once the ban stands. */
  appealBy: Date | null;
  appealBody: string | null;
  appealedAt: Date | null;
  appealDueAt: Date | null;
  appealOutcome: 'lifted' | 'kept' | null;
  appealAnswer: string | null;
  appealDecidedBy: string | null;
  appealDecidedAt: Date | null;
}

const lineSelect = {
  publicId: accountBans.publicId,
  userId: accountBans.userId,
  name: users.displayName,
  reason: accountBans.reason,
  note: accountBans.note,
  state: accountBans.state,
  askedBy: accountBans.askedBy,
  askedAt: accountBans.askedAt,
  decidedBy: accountBans.decidedBy,
  decidedAt: accountBans.decidedAt,
  appealBody: accountBans.appealBody,
  appealedAt: accountBans.appealedAt,
  appealDueAt: accountBans.appealDueAt,
  appealOutcome: accountBans.appealOutcome,
  appealAnswer: accountBans.appealAnswer,
  appealDecidedBy: accountBans.appealDecidedBy,
  appealDecidedAt: accountBans.appealDecidedAt,
};

type Selected = Omit<BanLine, 'ref' | 'reason' | 'appealBy'> & { reason: string };

const lineOf = (r: Selected): BanLine => ({
  ...r,
  ref: banRef(r.publicId),
  reason: r.reason as BanReason,
  appealBy: r.state !== 'waiting' && r.state !== 'sent_back' && r.decidedAt ? appealByOf(r.decidedAt) : null,
});

const lines = (db: Db) => db.select(lineSelect).from(accountBans).innerJoin(users, eq(users.id, accountBans.userId));

export async function banByRef(db: Db, publicId: string): Promise<BanLine | null> {
  if (!/^[a-z0-9]{8}$/.test(publicId)) return null;
  const [r] = await lines(db).where(eq(accountBans.publicId, publicId)).limit(1);
  return r ? lineOf(r) : null;
}

async function banById(db: Db, id: string): Promise<BanLine | null> {
  const [r] = await lines(db).where(eq(accountBans.id, id)).limit(1);
  return r ? lineOf(r) : null;
}

/** For Approvals and My work: every ban waiting for a second trust lead, oldest first. */
export async function bansWaiting(db: Db): Promise<BanLine[]> {
  return (await lines(db).where(eq(accountBans.state, 'waiting')).orderBy(asc(accountBans.askedAt))).map(lineOf);
}

/** The person page's ban: the one waiting for approval, else the one that stands. */
export async function banOfPerson(db: Db, userId: string): Promise<BanLine | null> {
  const [r] = await lines(db)
    .where(and(eq(accountBans.userId, userId), or(eq(accountBans.state, 'waiting'), eq(accountBans.state, 'banned'))))
    .limit(1);
  return r ? lineOf(r) : null;
}

const appealOpen = and(isNotNull(accountBans.appealedAt), isNull(accountBans.appealOutcome));

/** Open appeals, soonest deadline first; or the latest decided. */
export async function banAppealList(db: Db, show: 'open' | 'decided', limit = 100): Promise<BanLine[]> {
  const rows = await lines(db)
    .where(show === 'open' ? appealOpen : isNotNull(accountBans.appealOutcome))
    .orderBy(show === 'open' ? asc(accountBans.appealDueAt) : desc(accountBans.appealDecidedAt))
    .limit(limit);
  return rows.map(lineOf);
}

export async function openBanAppealCount(db: Db): Promise<number> {
  const [r] = await db.select({ n: count() }).from(accountBans).where(appealOpen);
  return r?.n ?? 0;
}

// ---- The person's side ----

/** The link in B14, and where a sign-in of a banned account lands. Signed; it works while the account is banned. */
export async function banPath(deps: Pick<Deps, 'keys'>, userId: string): Promise<string> {
  return `/account/ban/${userId}.${await deps.keys.sign('account-ban', userId)}`;
}

export async function banTokenUser(deps: Pick<Deps, 'keys'>, token: string): Promise<string | null> {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{32})$/.exec(token);
  return m && (await deps.keys.verify('account-ban', m[1]!, m[2]!)) ? m[1]! : null;
}

/** Keep my account, for someone who can't sign in: signed for one deletion, so a later one needs its own link. */
export async function keepPath(deps: Pick<Deps, 'keys'>, userId: string, deleteAt: Date): Promise<string> {
  const at = deleteAt.getTime();
  return `/privacy/keep/${userId}.${at}.${await deps.keys.sign('keep-account', `${userId}:${at}`)}`;
}

export async function readKeepToken(deps: Pick<Deps, 'keys'>, token: string): Promise<{ userId: string; at: Date } | null> {
  const m = /^([0-9a-f-]{36})\.(\d{1,16})\.([0-9a-f]{32})$/.exec(token);
  return m && (await deps.keys.verify('keep-account', `${m[1]}:${m[2]}`, m[3]!)) ? { userId: m[1]!, at: new Date(Number(m[2])) } : null;
}

async function standingBan(db: Db, userId: string): Promise<BanRow | undefined> {
  const [b] = await db
    .select()
    .from(accountBans)
    .where(and(eq(accountBans.userId, userId), eq(accountBans.state, 'banned')))
    .limit(1);
  return b;
}

/** Checked at the end of every sign-in: either the account's state or a standing ban is enough to refuse. */
export async function isBanned(db: Db, userId: string): Promise<boolean> {
  const u = await repo.findUserById(db, userId);
  return u?.state === 'banned' || !!(await standingBan(db, userId));
}

/** What the banned person sees. Null when the account isn't banned. */
export interface BanState {
  ref: string | null;
  reasonText: string | null;
  at: Date | null;
  appealBy: Date | null;
  canAppeal: boolean;
  appeal: { sentAt: Date; dueAt: Date; outcome: 'lifted' | 'kept' | null; answer: string | null; decidedAt: Date | null } | null;
}

export async function banStateOf(deps: Pick<Deps, 'db' | 'now'>, userId: string): Promise<BanState | null> {
  const b = await standingBan(deps.db, userId);
  if (!b?.decidedAt) return (await repo.findUserById(deps.db, userId))?.state === 'banned' ? { ref: null, reasonText: null, at: null, appealBy: null, canAppeal: false, appeal: null } : null;
  const appealBy = appealByOf(b.decidedAt);
  return {
    ref: banRef(b.publicId),
    reasonText: BAN_REASON_TEXT[b.reason as BanReason],
    at: b.decidedAt,
    appealBy,
    canAppeal: !b.appealedAt && deps.now() <= appealBy,
    appeal: b.appealedAt && b.appealDueAt ? { sentAt: b.appealedAt, dueAt: b.appealDueAt, outcome: b.appealOutcome, answer: b.appealAnswer, decidedAt: b.appealDecidedAt } : null,
  };
}

export type BanAppealResult = { kind: 'ok' } | { kind: 'closed' } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'too_many'; retryAfterSec: number };

export async function fileBanAppeal(deps: Pick<Deps, 'db' | 'now'>, userId: string, text: string): Promise<BanAppealResult> {
  const now = deps.now();
  const state = await banStateOf(deps, userId);
  if (!state?.canAppeal) return { kind: 'closed' };
  const body = tidyText(text);
  const errors = checkLockAppeal(body);
  if (errors.length) return { kind: 'invalid', errors };
  const limit = await hitLimit(deps.db, `ban-appeal:${userId}`, LOCK_APPEAL.perDay, 86_400, now);
  if (!limit.ok) return { kind: 'too_many', retryAfterSec: limit.retryAfterSec };
  return deps.db.transaction(async (tx): Promise<BanAppealResult> => {
    const [b] = await tx
      .update(accountBans)
      .set({ appealBody: body, appealedAt: now, appealDueAt: addWorkingDays(now, BAN.decideWorkingDays) })
      .where(and(eq(accountBans.userId, userId), eq(accountBans.state, 'banned'), isNull(accountBans.appealedAt)))
      .returning({ id: accountBans.id, publicId: accountBans.publicId });
    if (!b) return { kind: 'closed' };
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'account.ban_appealed', target: `user:${userId}`, detail: { ban: banRef(b.publicId) } }, now);
    await emit(tx, 'account.ban_appealed', { banId: b.id }, now);
    return { kind: 'ok' };
  });
}

export type BanAppealDecision = { kind: 'ok' } | { kind: 'gone' } | { kind: 'own' } | { kind: 'invalid'; errors: FieldError[] };

/** Lifts the ban or keeps it. Nobody who asked for the ban or approved it decides; the database refuses them too. */
export async function decideBanAppeal(deps: Pick<Deps, 'db' | 'now'>, a: { publicId: string; by: string; outcome: string; answer: string }): Promise<BanAppealDecision> {
  const now = deps.now();
  const answer = tidyText(a.answer);
  const errors = checkBanAnswer(a.outcome, answer);
  if (errors.length) return { kind: 'invalid', errors };
  const outcome = a.outcome as 'lifted' | 'kept';
  return deps.db.transaction(async (tx): Promise<BanAppealDecision> => {
    const [b] = await tx.select().from(accountBans).where(eq(accountBans.publicId, a.publicId)).limit(1).for('update');
    if (!b || b.state !== 'banned' || !b.appealedAt || b.appealOutcome) return { kind: 'gone' };
    if (b.askedBy === a.by || b.decidedBy === a.by) return { kind: 'own' };
    await tx
      .update(accountBans)
      .set({ state: outcome === 'lifted' ? 'lifted' : 'banned', appealOutcome: outcome, appealAnswer: answer, appealDecidedBy: a.by, appealDecidedAt: now })
      .where(eq(accountBans.id, b.id));
    const ref = banRef(b.publicId);
    if (outcome === 'lifted') {
      await emit(tx, 'profile.changed', { userId: b.userId }, now);
      const u = await repo.findUserById(tx, b.userId);
      if (u?.state === 'banned') await repo.updateUser(tx, u.id, { state: u.displayName ? 'active' : 'pending_details', updatedAt: now });
      await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'account.ban_lifted', target: `user:${b.userId}`, detail: { ban: ref } }, now);
    }
    await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'account.ban_appeal_decided', target: `user:${b.userId}`, detail: { ban: ref, outcome } }, now);
    await emit(tx, 'account.ban_appeal_decided', { banId: b.id }, now);
    return { kind: 'ok' };
  });
}

/** For the team's K11: who may decide this appeal, and by when. */
export async function banAppealForTeam(db: Db, banId: string): Promise<BanLine | null> {
  const b = await banById(db, banId);
  return b?.appealedAt && !b.appealOutcome ? b : null;
}

/** Bans that took effect, for the person's data download. The asker's note and who decided stay out, as for a lock. */
export async function bansOf(db: Db, userId: string) {
  const rows = await db
    .select()
    .from(accountBans)
    .where(and(eq(accountBans.userId, userId), or(eq(accountBans.state, 'banned'), eq(accountBans.state, 'lifted'))))
    .orderBy(asc(accountBans.decidedAt));
  return rows.map((b) => ({
    decision: banRef(b.publicId),
    banned: b.decidedAt?.toISOString() ?? null,
    reason: BAN_REASONS[b.reason as BanReason],
    appeal: b.appealedAt
      ? {
          sent: b.appealedAt.toISOString(),
          yourWords: b.appealBody,
          outcome: b.appealOutcome === 'lifted' ? 'Ban lifted' : b.appealOutcome === 'kept' ? 'Ban kept' : 'Waiting',
          answer: b.appealAnswer,
          decided: b.appealDecidedAt?.toISOString() ?? null,
        }
      : null,
  }));
}

/** A ban that was sent back or lifted goes a year after that. One that stands stays with the account. */
export async function sweepBans(deps: Pick<Deps, 'db' | 'now'>): Promise<{ accountBans: number }> {
  const before = new Date(deps.now().getTime() - BAN.keepDays * DAY);
  const rows = await deps.db
    .delete(accountBans)
    .where(or(and(eq(accountBans.state, 'sent_back'), lt(accountBans.decidedAt, before)), and(eq(accountBans.state, 'lifted'), lt(accountBans.appealDecidedAt, before))))
    .returning({ id: accountBans.id });
  return { accountBans: rows.length };
}

const rowOf = async (db: Db, id: string) => (await db.select().from(accountBans).where(eq(accountBans.id, id)).limit(1))[0];

export const banEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'account.banned': async (deps, p) => {
    const b = await rowOf(deps.db, String(p.banId));
    const to = b ? await recipientOf(deps, b.userId) : null;
    if (!b?.decidedAt || !to) return;
    await sendEmail(deps, to.email, 'B14', {
      firstName: to.firstName,
      reasonText: BAN_REASON_TEXT[b.reason as BanReason],
      appealBy: emailDate(appealByOf(b.decidedAt)),
      appealPath: await banPath(deps, b.userId),
      decisionId: banRef(b.publicId),
    });
  },
  'account.ban_appealed': async (deps, p) => {
    const b = await rowOf(deps.db, String(p.banId));
    const to = b ? await recipientOf(deps, b.userId) : null;
    if (b?.appealDueAt && to) await sendEmail(deps, to.email, 'B19', { firstName: to.firstName, appealId: banRef(b.publicId), due: emailDate(b.appealDueAt), about: 'ban' });
  },
  'account.ban_appeal_decided': async (deps, p) => {
    const b = await rowOf(deps.db, String(p.banId));
    const to = b ? await recipientOf(deps, b.userId) : null;
    if (!b?.appealOutcome || !to) return;
    if (b.appealOutcome === 'lifted') await sendEmail(deps, to.email, 'B15', { firstName: to.firstName, why: 'appeal', answer: b.appealAnswer ?? '', about: 'ban' });
    else await sendEmail(deps, to.email, 'B20', { firstName: to.firstName, appealId: banRef(b.publicId), answer: b.appealAnswer ?? '', about: 'ban' });
  },
};
