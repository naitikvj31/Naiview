/**
 * Acting on a review ring (O04). Someone who can close clusters asks to lock its accounts, take down its reviews, or
 * both. Nothing changes until a trust lead other than them approves; the work itself is the caller's, inside the same
 * transaction, so the case and what it did can't part.
 */
import { and, asc, desc, eq, gte, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit } from '../../platform/store';
import { charCount, num } from '../../platform/text';
import { type Cluster, type ClusterKind, clusterRef } from './clusters';
import { ringCases, type RingResult } from './tables';

export const RING = { noteMin: 20, noteMax: 1000 };
export type RingCase = typeof ringCases.$inferSelect;
export interface RingAsk {
  lock: boolean;
  takeDown: boolean;
  /** The product whose business's invites pause, or null. */
  pauseFor: string | null;
  note: string;
}

/** `helped`: the product the ring helped, when it has a business whose invites can pause. */
export function checkRingAsk(f: { lock: boolean; takeDown: boolean; pause: boolean; note: string }, helped: string | null): { ok: true; value: RingAsk } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const pauseFor = f.pause ? helped : null;
  if (!f.lock && !f.takeDown && !pauseFor) errors.push({ field: 'act', message: 'Choose at least one action.' });
  const note = f.note.trim();
  const n = charCount(note);
  if (n < RING.noteMin || n > RING.noteMax) errors.push({ field: 'ringNote', message: `Write ${RING.noteMin} to ${num(RING.noteMax)} characters on why this is a ring. You have ${num(n)}.` });
  return errors.length ? { ok: false, errors } : { ok: true, value: { lock: f.lock, takeDown: f.takeDown, pauseFor, note } };
}

/** False when a case already waits for this cluster: one at a time. */
export async function askRing(deps: Pick<Deps, 'db' | 'now'>, staffId: string, c: Cluster, a: RingAsk): Promise<boolean> {
  const now = deps.now();
  const userIds = [...new Set(c.reviews.map((r) => r.authorId))];
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(ringCases)
      .values({ id: uuidv7(now.getTime()), kind: c.kind, hash: c.hash, lockAccounts: a.lock, takeDown: a.takeDown, pauseFor: a.pauseFor, note: a.note, userIds, reviewIds: c.reviews.map((r) => r.publicId), askedBy: staffId, askedAt: now })
      .onConflictDoNothing()
      .returning({ id: ringCases.id });
    if (!row) return false;
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'trust.ring_asked', target: c.ref, detail: { lock: a.lock, takeDown: a.takeDown, pause: !!a.pauseFor, accounts: userIds.length, reviews: c.reviews.length } }, now);
    return true;
  });
}

/** The newest case of each cluster asked about since then, and any still waiting. */
export async function ringCasesSince(db: Db, since: Date): Promise<RingCase[]> {
  // One case waits at a time, so the waiting one is the newest; then the last decided. Approved wins a tie, as it ends the run.
  const rows = await db
    .select()
    .from(ringCases)
    .where(or(gte(ringCases.askedAt, since), eq(ringCases.state, 'waiting')))
    .orderBy(desc(sql`${ringCases.state} = 'waiting'`), desc(sql`coalesce(${ringCases.decidedAt}, ${ringCases.askedAt})`), desc(sql`${ringCases.state} = 'approved'`));
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(`${r.kind}:${r.hash}`) && !!seen.add(`${r.kind}:${r.hash}`));
}

/** For Approvals: every case waiting, oldest first. */
export async function ringsWaiting(db: Db): Promise<RingCase[]> {
  return db.select().from(ringCases).where(eq(ringCases.state, 'waiting')).orderBy(asc(ringCases.askedAt));
}

type RingAct = (tx: Db, c: RingCase & { ref: string }, now: Date) => Promise<RingResult>;
export type RingApproval = { kind: 'done'; result: RingResult } | { kind: 'gone' } | { kind: 'same-person' };

export async function approveRing(deps: Pick<Deps, 'db' | 'now'>, staffId: string, kind: ClusterKind, hash: string, act: RingAct): Promise<RingApproval> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<RingApproval> => {
    const [row] = await tx.select().from(ringCases).where(and(eq(ringCases.kind, kind), eq(ringCases.hash, hash), eq(ringCases.state, 'waiting'))).for('update');
    if (!row) return { kind: 'gone' };
    if (row.askedBy === staffId) return { kind: 'same-person' };
    const ref = clusterRef(kind, hash);
    const result = await act(tx, { ...row, ref }, now);
    await tx.update(ringCases).set({ state: 'approved', decidedBy: staffId, decidedAt: now, result }).where(eq(ringCases.id, row.id));
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'trust.ring_approved', target: ref, detail: { ...result, askedBy: row.askedBy } }, now);
    return { kind: 'done', result };
  });
}

/** The asker takes it back, or a trust lead disagrees. Nothing changed, and the cluster can be asked about again. */
export async function sendBackRing(deps: Pick<Deps, 'db' | 'now'>, staffId: string, kind: ClusterKind, hash: string, may: (askedBy: string) => boolean): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(ringCases).where(and(eq(ringCases.kind, kind), eq(ringCases.hash, hash), eq(ringCases.state, 'waiting'))).for('update');
    if (!row || !may(row.askedBy)) return false;
    await tx.update(ringCases).set({ state: 'sent_back', decidedBy: staffId, decidedAt: now }).where(eq(ringCases.id, row.id));
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'trust.ring_sent_back', target: clusterRef(kind, hash), detail: { askedBy: row.askedBy } }, now);
    return true;
  });
}
