/**
 * Copyright notices (Y07): only the part of a review a notice names comes down, and it goes back up if the case ends
 * that way. Run inside the legal desk's transaction, so the case and the review change together.
 */
import { and, eq, lt } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { audit, emit } from '../../platform/store';
import { listingById } from '../catalog';
import { COPY_NOTE, PART_COLUMN, type ReviewPart } from './domain';
import { closeOpenEdit } from './edits';
import * as repo from './repo';
import { copyrightParts, reviews } from './tables';

/** As long as the legal request itself is kept. */
const KEEP_DAYS = 3 * 365;

async function locked(tx: Db, publicId: string) {
  return (await tx.select().from(reviews).where(eq(reviews.publicId, publicId)).limit(1).for('update'))[0];
}

/**
 * Replaces the part with the note. Returns what it said, 'down' when an earlier notice already took it down, or null
 * when there was nothing to take down.
 */
export async function removePart(tx: Db, staffId: string, publicId: string, part: ReviewPart, ref: string, now: Date): Promise<{ original: string } | 'down' | null> {
  const r = await locked(tx, publicId);
  const original = r ? r[PART_COLUMN[part]] : '';
  if (!r || r.status === 'withdrawn' || !original.trim()) return null;
  if (original === COPY_NOTE) return 'down';
  await repo.updateReview(tx, r.id, { [PART_COLUMN[part]]: COPY_NOTE, updatedAt: now });
  await tx.insert(copyrightParts).values({ reviewId: r.id, part, authorId: r.authorId, listingId: r.listingId, downAt: now });
  // An edit waiting for a moderator was written from the old words, so it could bring the material back.
  if (part === 'likes' || part === 'dislikes') await closeOpenEdit(tx, r.id, now);
  await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'review.part_removed', target: `review:${r.id}`, detail: { request: ref, part } }, now);
  await emit(tx, 'review.status_changed', { reviewId: r.id, listingId: r.listingId }, now);
  return { original };
}

/** Puts the original back. Returns false when the part no longer shows the note, because the review is gone. */
export async function restorePart(tx: Db, staffId: string, publicId: string, part: ReviewPart, original: string, ref: string, now: Date): Promise<boolean> {
  const r = await locked(tx, publicId);
  if (!r || r[PART_COLUMN[part]] !== COPY_NOTE) return false;
  await repo.updateReview(tx, r.id, { [PART_COLUMN[part]]: original, updatedAt: now });
  await tx.delete(copyrightParts).where(and(eq(copyrightParts.reviewId, r.id), eq(copyrightParts.part, part)));
  await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'review.part_restored', target: `review:${r.id}`, detail: { request: ref, part } }, now);
  await emit(tx, 'review.status_changed', { reviewId: r.id, listingId: r.listingId }, now);
  return true;
}

export async function sweepCopyrightParts(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
  return (await db.delete(copyrightParts).where(lt(copyrightParts.downAt, cutoff)).returning({ id: copyrightParts.reviewId })).length;
}

/** Who wrote a review, the product it is about and whether it is up: for the legal pages its writer answers on, and their emails. */
export async function writerOf(db: Db, publicId: string): Promise<{ authorId: string; product: string; live: boolean } | null> {
  const r = await repo.findByPublicId(db, publicId);
  const listing = r ? await listingById(db, r.listingId) : undefined;
  return r && listing ? { authorId: r.authorId, product: listing.name, live: repo.isLive(r.status) } : null;
}
