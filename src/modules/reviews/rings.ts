/**
 * Reviews taken down by a case: a review ring once a second trust lead approves (O04), or a business's strike (G15).
 * Run inside the case's own transaction. Each one is a decision like a moderator's: the writer is told why and can
 * appeal.
 */
import { eq, inArray } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import { audit, emit } from '../../platform/store';
import { emailDate } from '../../views/email/send';
import { listingsByIds } from '../catalog';
import { publicNote } from './domain';
import { closeOpenEdit } from './edits';
import { dropProofOf } from './proofs';
import * as repo from './repo';
import { reviewDecisions, reviewQueue, reviews } from './tables';

const HELD = new Set(['submitted', 'screening', 'in_review', 'needs_info']);

type TakeDownReason = 'fake' | 'conflict' | 'incentive_hidden';
type Why = { reason: TakeDownReason; teamNote: string; detail: Record<string, string> };

export const takeDownRing = (tx: Db, staffId: string, publicIds: string[], ref: string, now: Date) => takeDown(tx, staffId, publicIds, { reason: 'fake', teamNote: `Review ring ${ref}`, detail: { ring: ref } }, now);

/** Held ones aren't published; live or hidden ones are removed with a note on the page. One with an appeal waiting is left to it. */
export async function takeDown(tx: Db, staffId: string, publicIds: string[], why: Why, now: Date): Promise<{ rejected: number; removed: number; left: number }> {
  const out = { rejected: 0, removed: 0, left: 0 };
  if (!publicIds.length) return out;
  const rows = await tx.select().from(reviews).where(inArray(reviews.publicId, publicIds)).orderBy(reviews.id).for('update');
  const ids = rows.map((r) => r.id);
  const [queued, listings] = await Promise.all([
    ids.length ? tx.select({ reviewId: reviewQueue.reviewId, kind: reviewQueue.kind }).from(reviewQueue).where(inArray(reviewQueue.reviewId, ids)) : [],
    listingsByIds(tx, [...new Set(rows.map((r) => r.listingId))]),
  ]);
  const appealing = new Set(queued.filter((q) => q.kind === 'appeal').map((q) => q.reviewId));
  const product = new Map(listings.map((l) => [l.id, l.name]));
  for (const r of rows) {
    const live = r.status === 'published' || r.status === 'flagged';
    if (!live && !HELD.has(r.status)) continue;
    if (appealing.has(r.id)) {
      out.left++;
      continue;
    }
    const status = live ? 'removed' : 'rejected';
    await repo.updateReview(tx, r.id, { status, publicNote: live ? publicNote(why.reason, product.get(r.listingId) ?? 'this product', emailDate(now)) : null, updatedAt: now });
    if (live) await closeOpenEdit(tx, r.id, now);
    await repo.recordStatus(tx, { reviewId: r.id, from: r.status, to: status, actorId: staffId, actorKind: 'staff', reasonCode: why.reason }, now);
    const decisionId = uuidv7(now.getTime());
    await tx.insert(reviewDecisions).values({ id: decisionId, publicId: randomId(8), reviewId: r.id, action: live ? 'remove' : 'reject', reason: why.reason, teamNote: why.teamNote, decidedBy: staffId, decidedAt: now });
    await tx.delete(reviewQueue).where(eq(reviewQueue.reviewId, r.id));
    const files = await dropProofOf(tx, r.id, now);
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'review.decided', target: `review:${r.id}`, detail: { action: live ? 'remove' : 'reject', reason: why.reason, ...why.detail, filesDeleted: files } }, now);
    if (live) await emit(tx, 'review.status_changed', { reviewId: r.id, listingId: r.listingId }, now);
    await emit(tx, 'review.decided', { decisionId }, now);
    out[live ? 'removed' : 'rejected']++;
  }
  return out;
}
