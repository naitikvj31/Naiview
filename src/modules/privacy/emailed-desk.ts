/** What happens to a request emailed by someone who can't sign in: the desk logs it, they confirm it, and a second person approves a deletion. */
import { eq } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit } from '../../platform/store';
import { formatDate } from '../../platform/text';
import { emailDate } from '../../views/email/send';
import { holdAccounts, isBanned, pendingDeletion } from '../identity';
import { liveReviewCount } from '../reviews';
import type { AskRow } from './asks';
import { ASK, DAY_MS, DELETION, EMAILED, type EmailedKind, EXPORT_PARTS } from './domain';
import { firstLink, linkWorks, nextLinkOn, readCheckToken, sendNextLink, UNCONFIRMED } from './emailed';
import { nextCopyOn, Refused, scheduleDeletion, startCopy } from './service';
import { privacyAsks } from './tables';

type Done = { kind: 'ok'; ref: string } | { kind: 'gone' } | { kind: 'refused'; message: string };
const refuse = (message: string) => ({ kind: 'refused' as const, message });

const CAN_SIGN_IN = 'They can sign in, so the request is theirs to make on Your data and privacy.';
const tooMany = (on: Date) => refuse(`This address already got ${EMAILED.sendsMax} links in ${EMAILED.windowDays} days. Another can go on ${formatDate(on)}.`);

/**
 * Only for an account that can't sign in. Anyone else asks from their own page, where a two-step account has given its
 * second step; this way in proves only that they read the account's email.
 */
export async function logEmailed(deps: Deps, staffId: string, userId: string, v: { kind: EmailedKind; arrivedAt: Date }): Promise<Done> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Done> => {
    // One at a time for each account, so two people logging the same email can't send two links.
    await holdAccounts(tx, [userId]);
    const deletion = await pendingDeletion({ db: tx }, userId);
    if (deletion === undefined) return { kind: 'gone' };
    if (!(await isBanned(tx, userId))) return refuse(CAN_SIGN_IN);
    if (v.kind === 'emailed_delete' && deletion) return refuse(`This account is already set to be deleted on ${formatDate(deletion.at)}.`);
    const copyOn = v.kind === 'emailed_copy' ? await nextCopyOn(tx, userId, now) : null;
    if (copyOn) return refuse(`This account already had 2 copies in 30 days. Another can start on ${formatDate(copyOn)}.`);
    const linkOn = await nextLinkOn(tx, userId, now);
    if (linkOn) return tooMany(linkOn);
    for (;;) {
      const id = uuidv7(now.getTime());
      const ref = `PR-${randomId(6).toUpperCase()}`;
      const [row] = await tx
        .insert(privacyAsks)
        .values({ id, ref, userId, kind: v.kind, body: '', loggedBy: staffId, arrivedAt: v.arrivedAt, ...firstLink(now), createdAt: now, dueAt: new Date(v.arrivedAt.getTime() + ASK.days * DAY_MS) })
        .onConflictDoNothing()
        .returning({ id: privacyAsks.id });
      if (!row) {
        const open = await tx.select({ kind: privacyAsks.kind, status: privacyAsks.status }).from(privacyAsks).where(eq(privacyAsks.userId, userId));
        if (open.some((o) => o.kind === v.kind && o.status === 'open')) return refuse('The same request is already open for this account.');
        continue;
      }
      await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'privacy.emailed_logged', target: ref, detail: { kind: v.kind, arrived: v.arrivedAt.toISOString() } }, now);
      await emit(tx, 'privacy.check_sent', { id, send: 1 }, now);
      return { kind: 'ok', ref };
    }
  });
}

/** The request with its account and its own row held, in that order, as an erasure takes them. */
async function held(tx: Db, by: { ref: string } | { id: string }): Promise<AskRow | undefined> {
  const which = 'ref' in by ? eq(privacyAsks.ref, by.ref) : eq(privacyAsks.id, by.id);
  const [found] = await tx.select({ userId: privacyAsks.userId }).from(privacyAsks).where(which).limit(1);
  if (!found) return undefined;
  await holdAccounts(tx, [found.userId]);
  const [a] = await tx.select().from(privacyAsks).where(which).limit(1).for('update');
  return a?.loggedBy && a.status === 'open' ? a : undefined;
}

export async function resendLink(deps: Deps, staffId: string, ref: string): Promise<Done> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Done> => {
    const a = await held(tx, { ref });
    if (!a || a.confirmedAt) return { kind: 'gone' };
    if (!(await isBanned(tx, a.userId))) return refuse(CAN_SIGN_IN);
    const on = await nextLinkOn(tx, a.userId, now);
    if (on) return tooMany(on);
    const send = await sendNextLink(tx, a, now);
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'privacy.link_resent', target: ref, detail: { send } }, now);
    return { kind: 'ok', ref };
  });
}

/** Closes a request nobody has confirmed. No email: whoever wrote to us hasn't shown the account is theirs. */
export async function closeEmailed(deps: Deps, staffId: string, ref: string): Promise<Done> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Done> => {
    const a = await held(tx, { ref });
    if (!a || a.confirmedAt) return { kind: 'gone' };
    await tx.update(privacyAsks).set({ status: 'answered', outcome: 'unconfirmed', answer: UNCONFIRMED, answeredBy: staffId, answeredAt: now }).where(eq(privacyAsks.id, a.id));
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'privacy.closed', target: ref, detail: { outcome: 'unconfirmed' } }, now);
    return { kind: 'ok', ref };
  });
}

/** Says no to a deletion they confirmed. The answer goes to them word for word (B10). */
export async function turnDownEmailed(deps: Deps, staffId: string, ref: string, answer: string): Promise<Done> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Done> => {
    const a = await held(tx, { ref });
    if (!a?.confirmedAt) return { kind: 'gone' };
    await tx.update(privacyAsks).set({ status: 'answered', outcome: 'turned_down', answer, answeredBy: staffId, answeredAt: now }).where(eq(privacyAsks.id, a.id));
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'privacy.answered', target: ref, detail: { late: now > a.dueAt, outcome: 'turned_down' } }, now);
    await emit(tx, 'privacy.answered', { id: a.id }, now);
    return { kind: 'ok', ref };
  });
}

/** The second person's yes to a deletion: the usual 30 days and B03, with a link to keep the account. */
export async function approveEmailedDeletion(deps: Deps, staffId: string, ref: string): Promise<Done> {
  const now = deps.now();
  try {
    return await deps.db.transaction(async (tx): Promise<Done> => {
      const a = await held(tx, { ref });
      if (!a?.confirmedAt || a.kind !== 'emailed_delete') return { kind: 'gone' };
      if (a.loggedBy === staffId) return refuse('You logged this request, so someone else approves it.');
      await scheduleDeletion(tx, a.userId, a.keepReviews ?? false, now, staffId);
      const answer = `We set your account to be deleted on ${emailDate(new Date(now.getTime() + DELETION.graceDays * DAY_MS))}.`;
      await tx.update(privacyAsks).set({ status: 'answered', outcome: 'done', answer, answeredBy: staffId, answeredAt: now }).where(eq(privacyAsks.id, a.id));
      await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'privacy.answered', target: ref, detail: { late: now > a.dueAt, outcome: 'done', loggedBy: a.loggedBy } }, now);
      return { kind: 'ok', ref };
    });
  } catch (err) {
    if (err instanceof Refused) return refuse(err.message);
    throw err;
  }
}

// ---- The person's side: the link in B22 is the only key ----

export type CheckView = { state: 'open'; kind: EmailedKind; ref: string; arrivedAt: Date; liveReviews: number } | { state: 'ended' };

/** Null when the link was never ours. */
export async function checkView(deps: Deps, token: string): Promise<CheckView | null> {
  const t = await readCheckToken(deps, token);
  if (!t) return null;
  const [a] = await deps.db.select().from(privacyAsks).where(eq(privacyAsks.id, t.id)).limit(1);
  if (!a?.arrivedAt || !linkWorks(a, t.send, deps.now())) return { state: 'ended' };
  return { state: 'open', kind: a.kind as EmailedKind, ref: a.ref, arrivedAt: a.arrivedAt, liveReviews: await liveReviewCount(deps.db, a.userId) };
}

export type CheckResult = { kind: 'copy' | 'delete' | 'not_me' | 'ended' | 'signin' } | { kind: 'refused'; message: string };

export async function answerCheck(deps: Deps, token: string, v: { mine: boolean; keepReviews: boolean }): Promise<CheckResult> {
  const now = deps.now();
  const t = await readCheckToken(deps, token);
  if (!t) return { kind: 'ended' };
  try {
    return await deps.db.transaction(async (tx): Promise<CheckResult> => {
      const a = await held(tx, { id: t.id });
      if (!a || !linkWorks(a, t.send, now)) return { kind: 'ended' };
      const by = { actorKind: 'user' as const, actorId: a.userId, target: a.ref };
      if (!v.mine) {
        await tx.update(privacyAsks).set({ status: 'answered', outcome: 'not_me', answer: 'Closed: you told us you didn’t ask for this.', answeredAt: now }).where(eq(privacyAsks.id, a.id));
        await audit(tx, { ...by, action: 'privacy.closed', detail: { outcome: 'not_me' } }, now);
        return { kind: 'not_me' };
      }
      // The ban was lifted since: they ask again signed in, where a two-step account needs its second step.
      if (!(await isBanned(tx, a.userId))) return { kind: 'signin' };
      await audit(tx, { ...by, action: 'privacy.confirmed', detail: { kind: a.kind } }, now);
      if (a.kind === 'emailed_delete') {
        await tx.update(privacyAsks).set({ confirmedAt: now, keepReviews: v.keepReviews }).where(eq(privacyAsks.id, a.id));
        return { kind: 'delete' };
      }
      await startCopy(tx, a.userId, [...EXPORT_PARTS], now, { byLink: true });
      await tx
        .update(privacyAsks)
        .set({ status: 'answered', outcome: 'done', confirmedAt: now, answer: 'We made your copy and emailed you a link to download it.', answeredAt: now })
        .where(eq(privacyAsks.id, a.id));
      return { kind: 'copy' };
    });
  } catch (err) {
    if (err instanceof Refused) return { kind: 'refused', message: err.message };
    throw err;
  }
}
