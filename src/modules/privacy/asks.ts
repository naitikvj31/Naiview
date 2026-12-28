/** Privacy requests (B09, B10): what someone can't do on their privacy page themselves, answered on the desk. */
import { and, asc, count, desc, eq, isNull, lt } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { recipientOf } from '../identity';
import { ASK, type AskKind, askLabel, type EmailedKind } from './domain';
import { privacyAsks } from './tables';

const DAY = 86_400_000;
export type AskRow = typeof privacyAsks.$inferSelect;
type Asked = { kind: 'asked'; ref: string } | { kind: 'error'; message: string };

/** Only signed-in people ask here, so we know it's them. */
export async function askPrivacy(deps: Deps, viewer: Viewer, v: { kind: AskKind; body: string }): Promise<Asked> {
  const now = deps.now();
  const [open] = await deps.db.select({ n: count() }).from(privacyAsks).where(and(eq(privacyAsks.userId, viewer.id), eq(privacyAsks.status, 'open')));
  if (Number(open?.n ?? 0) >= ASK.openMax) return { kind: 'error', message: `You have ${ASK.openMax} requests waiting. We’ll answer those first.` };
  if (!(await hitLimit(deps.db, `privacy-ask:${viewer.id}`, ASK.perDay, 86_400, now)).ok) return { kind: 'error', message: `That’s ${ASK.perDay} requests today. You can send another tomorrow.` };
  const dueAt = new Date(now.getTime() + ASK.days * DAY);
  return deps.db.transaction(async (tx) => {
    for (;;) {
      const ref = `PR-${randomId(6).toUpperCase()}`;
      const [row] = await tx
        .insert(privacyAsks)
        .values({ id: uuidv7(now.getTime()), ref, userId: viewer.id, kind: v.kind, body: v.body, createdAt: now, dueAt })
        .onConflictDoNothing({ target: privacyAsks.ref })
        .returning({ id: privacyAsks.id });
      if (!row) continue;
      await audit(tx, { actorKind: 'user', actorId: viewer.id, action: 'privacy.asked', target: ref, detail: { kind: v.kind } }, now);
      await emit(tx, 'privacy.asked', { id: row.id }, now);
      return { kind: 'asked', ref };
    }
  });
}

/** Their latest requests, for their privacy page. */
export async function asksOf(db: Db, userId: string): Promise<AskRow[]> {
  return db.select().from(privacyAsks).where(eq(privacyAsks.userId, userId)).orderBy(desc(privacyAsks.createdAt)).limit(10);
}

export async function asksExport(db: Db, userId: string) {
  return (await db.select().from(privacyAsks).where(eq(privacyAsks.userId, userId)).orderBy(asc(privacyAsks.createdAt))).map((a) => ({
    request: a.ref,
    askedFor: askLabel(a.kind),
    whatYouWrote: a.body,
    sentAt: (a.arrivedAt ?? a.createdAt).toISOString(),
    ...(a.loggedBy ? { sentByEmail: true, confirmedAt: a.confirmedAt?.toISOString() ?? null } : {}),
    answerBy: a.dueAt.toISOString(),
    answer: a.answer,
    answeredAt: a.answeredAt?.toISOString() ?? null,
  }));
}

export async function forgetAsks(tx: Db, userId: string, now: Date): Promise<void> {
  const gone = await tx.delete(privacyAsks).where(eq(privacyAsks.userId, userId)).returning({ proofKey: privacyAsks.proofKey });
  for (const { proofKey } of gone) if (proofKey) await emit(tx, 'privacy.copy_dropped', { storeKey: proofKey }, now);
}

export async function sweepAsks(db: Db, now: Date): Promise<number> {
  const gone = await db
    .delete(privacyAsks)
    .where(and(eq(privacyAsks.status, 'answered'), lt(privacyAsks.answeredAt, new Date(now.getTime() - ASK.keepDays * DAY))))
    .returning({ id: privacyAsks.id });
  return gone.length;
}

export interface DeskAsk {
  ref: string;
  kind: string;
  body: string;
  status: 'open' | 'answered';
  answer: string | null;
  createdAt: Date;
  dueAt: Date;
  answeredAt: Date | null;
  /** Null once their account is gone. */
  who: { firstName: string; email: string } | null;
  /** A nominee's request: the account it's about, and their proof until the answer deletes it. */
  nominee: { about: { firstName: string; email: string } | null; proof: { type: string; size: number; at: Date } | null } | null;
  /** Emailed to us by someone who can't sign in. */
  emailed: {
    kind: EmailedKind;
    userId: string;
    arrivedAt: Date;
    loggedBy: string;
    links: number;
    linkUntil: Date | null;
    confirmedAt: Date | null;
    keepReviews: boolean | null;
    outcome: AskRow['outcome'];
    answeredBy: string | null;
  } | null;
}

async function deskView(deps: Deps, a: AskRow): Promise<DeskAsk> {
  const [to, about] = await Promise.all([recipientOf(deps, a.userId), a.aboutUserId ? recipientOf(deps, a.aboutUserId) : null]);
  const proof = a.proofKey && a.proofType && a.proofAt ? { type: a.proofType, size: a.proofSize ?? 0, at: a.proofAt } : null;
  return {
    ref: a.ref,
    kind: a.kind,
    body: a.body,
    status: a.status,
    answer: a.answer,
    createdAt: a.createdAt,
    dueAt: a.dueAt,
    answeredAt: a.answeredAt,
    who: to ? { firstName: to.firstName, email: to.email } : null,
    nominee: a.aboutUserId ? { about: about ? { firstName: about.firstName, email: about.email } : null, proof } : null,
    emailed:
      a.loggedBy && a.arrivedAt
        ? {
            kind: a.kind as EmailedKind,
            userId: a.userId,
            arrivedAt: a.arrivedAt,
            loggedBy: a.loggedBy,
            links: a.checkSends,
            linkUntil: a.checkUntil,
            confirmedAt: a.confirmedAt,
            keepReviews: a.keepReviews,
            outcome: a.outcome,
            answeredBy: a.answeredBy,
          }
        : null,
  };
}

export async function askCounts(deps: Deps): Promise<{ open: number; answered: number }> {
  const rows = await deps.db.select({ status: privacyAsks.status, n: count() }).from(privacyAsks).groupBy(privacyAsks.status);
  const n = (s: 'open' | 'answered') => Number(rows.find((r) => r.status === s)?.n ?? 0);
  return { open: n('open'), answered: n('answered') };
}

/** Open ones by deadline, soonest first; answered ones newest first. */
export async function askList(deps: Deps, show: 'open' | 'answered', limit = 100): Promise<DeskAsk[]> {
  const order = show === 'open' ? asc(privacyAsks.dueAt) : desc(privacyAsks.answeredAt);
  const rows = await deps.db.select().from(privacyAsks).where(eq(privacyAsks.status, show)).orderBy(order).limit(limit);
  return Promise.all(rows.map((r) => deskView(deps, r)));
}

export async function askByRef(deps: Deps, ref: string): Promise<DeskAsk | null> {
  if (!/^PR-[0-9A-Z]{6}$/.test(ref)) return null;
  const [row] = await deps.db.select().from(privacyAsks).where(eq(privacyAsks.ref, ref)).limit(1);
  return row ? deskView(deps, row) : null;
}

/** False when someone already answered it. The answer goes to them word for word, in B10. */
export async function answerAsk(deps: Deps, staffId: string, ref: string, answer: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(privacyAsks)
      .set({ status: 'answered', answer, answeredBy: staffId, answeredAt: now })
      .where(and(eq(privacyAsks.ref, ref), eq(privacyAsks.status, 'open'), isNull(privacyAsks.aboutUserId), isNull(privacyAsks.loggedBy)))
      .returning({ id: privacyAsks.id, dueAt: privacyAsks.dueAt });
    const row = rows[0];
    if (!row) return false;
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'privacy.answered', target: ref, detail: { late: now > row.dueAt } }, now);
    await emit(tx, 'privacy.answered', { id: row.id }, now);
    return true;
  });
}

async function byId(db: Db, id: string): Promise<AskRow | undefined> {
  return (await db.select().from(privacyAsks).where(eq(privacyAsks.id, id)).limit(1))[0];
}

export const askHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'privacy.asked': async (deps, p) => {
    const a = await byId(deps.db, String(p.id));
    const to = a ? await recipientOf(deps, a.userId) : null;
    if (a && to) await sendEmail(deps, to.email, 'B09', { firstName: to.firstName, requestId: a.ref, ask: askLabel(a.kind), due: emailDate(a.dueAt) });
  },
  'privacy.answered': async (deps, p) => {
    const a = await byId(deps.db, String(p.id));
    const to = a?.answer ? await recipientOf(deps, a.userId) : null;
    if (a?.answer && to) await sendEmail(deps, to.email, 'B10', { firstName: to.firstName, requestId: a.ref, outcome: a.answer, signedOut: !!a.loggedBy });
  },
};
