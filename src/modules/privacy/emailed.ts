/**
 * Requests emailed to privacy@naiview.com by someone who can't sign in, such as a banned member. An email proves
 * nothing about who sent it, so the desk logs the request and the account's own address gets a signed link (B22). Only
 * that link can confirm it; staff can send it but never see it.
 */
import { and, asc, eq, gte, isNotNull, isNull, lt, sum } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit } from '../../platform/store';
import { emailDate, emailMoment, sendEmail } from '../../views/email/send';
import { recipientOf } from '../identity';
import type { AskRow } from './asks';
import { DAY_MS, EMAILED, type EmailedKind } from './domain';
import { privacyAsks } from './tables';

const linkEnds = (now: Date) => new Date(now.getTime() + EMAILED.linkHours * 3_600_000);

/** The number of the send is signed too, so a newer link ends the older ones. */
const checkPath = async (deps: Pick<Deps, 'keys'>, id: string, send: number): Promise<string> =>
  `/privacy/request/${id}.${send}.${await deps.keys.sign('privacy-request', `${id}:${send}`)}`;

export async function readCheckToken(deps: Pick<Deps, 'keys'>, token: string): Promise<{ id: string; send: number } | null> {
  const m = /^([0-9a-f-]{36})\.(\d{1,2})\.([0-9a-f]{32})$/.exec(token);
  return m && (await deps.keys.verify('privacy-request', `${m[1]}:${m[2]}`, m[3]!)) ? { id: m[1]!, send: Number(m[2]) } : null;
}

/** Whether this link can still confirm this request. */
export const linkWorks = (a: AskRow, send: number, now: Date): boolean => a.status === 'open' && !!a.loggedBy && !a.confirmedAt && a.checkSends === send && !!a.checkUntil && a.checkUntil > now;

/** When the account's address may get another link, or null when it may now. Counts every link of every request. */
export async function nextLinkOn(tx: Db, userId: string, now: Date): Promise<Date | null> {
  const since = new Date(now.getTime() - EMAILED.windowDays * DAY_MS);
  const mine = and(eq(privacyAsks.userId, userId), isNotNull(privacyAsks.loggedBy), gte(privacyAsks.checkSentAt, since));
  const [r] = await tx.select({ n: sum(privacyAsks.checkSends) }).from(privacyAsks).where(mine);
  if (Number(r?.n ?? 0) < EMAILED.sendsMax) return null;
  const [oldest] = await tx.select({ at: privacyAsks.checkSentAt }).from(privacyAsks).where(mine).orderBy(asc(privacyAsks.checkSentAt)).limit(1);
  return new Date((oldest?.at ?? now).getTime() + EMAILED.windowDays * DAY_MS);
}

/** The columns of a request whose first link goes now. */
export const firstLink = (now: Date) => ({ checkSends: 1, checkSentAt: now, checkUntil: linkEnds(now) });

/** Marks a request's next link as sent, and queues it. The caller holds the row. */
export async function sendNextLink(tx: Db, a: AskRow, now: Date): Promise<number> {
  const send = a.checkSends + 1;
  await tx.update(privacyAsks).set({ checkSends: send, checkSentAt: now, checkUntil: linkEnds(now) }).where(eq(privacyAsks.id, a.id));
  await emit(tx, 'privacy.check_sent', { id: a.id, send }, now);
  return send;
}

/** For Approvals: confirmed deletions waiting for a second person, oldest first. */
export async function emailedDeletionsWaiting(db: Db): Promise<{ ref: string; by: string; at: Date }[]> {
  const rows = await db
    .select({ ref: privacyAsks.ref, by: privacyAsks.loggedBy, at: privacyAsks.confirmedAt })
    .from(privacyAsks)
    .where(and(eq(privacyAsks.status, 'open'), eq(privacyAsks.kind, 'emailed_delete' satisfies EmailedKind), isNotNull(privacyAsks.confirmedAt)))
    .orderBy(asc(privacyAsks.confirmedAt));
  return rows.map((r) => ({ ref: r.ref, by: r.by!, at: r.at! }));
}

export const UNCONFIRMED = 'Closed: nobody confirmed it from the link we emailed.';

/** Closes requests nobody confirmed by their due date, once the last link has ended. No email: nobody showed it was theirs. */
export async function closeUnconfirmed(db: Db, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(privacyAsks)
      .set({ status: 'answered', outcome: 'unconfirmed', answer: UNCONFIRMED, answeredAt: now })
      .where(and(eq(privacyAsks.status, 'open'), isNotNull(privacyAsks.loggedBy), isNull(privacyAsks.confirmedAt), lt(privacyAsks.dueAt, now), lt(privacyAsks.checkUntil, now)))
      .returning({ ref: privacyAsks.ref });
    for (const { ref } of rows) await audit(tx, { actorKind: 'system', actorId: null, action: 'privacy.closed', target: ref, detail: { outcome: 'unconfirmed' } }, now);
    return rows.length;
  });
}

export const emailedHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'privacy.check_sent': async (deps, p) => {
    const [a] = await deps.db.select().from(privacyAsks).where(eq(privacyAsks.id, String(p.id))).limit(1);
    const send = Number(p.send);
    if (!a?.arrivedAt || !a.checkUntil || !linkWorks(a, send, deps.now())) return;
    const to = await recipientOf(deps, a.userId);
    if (!to) return;
    await sendEmail(deps, to.email, 'B22', {
      firstName: to.firstName,
      what: a.kind === 'emailed_delete' ? 'delete' : 'copy',
      requestId: a.ref,
      arrived: emailDate(a.arrivedAt),
      due: emailDate(a.dueAt),
      until: emailMoment(a.checkUntil),
      path: await checkPath(deps, a.id, send),
    });
  },
};
