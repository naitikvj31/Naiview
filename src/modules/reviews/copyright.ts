/**
 * Copyright notices (Y07): only the part of a review a notice names comes down, and it goes back up if the case ends
 * that way. Run inside the legal desk's transaction, so the case and the review change together.
 */
import { eq } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { audit, emit } from '../../platform/store';
import { listingById } from '../catalog';
import { closeOpenEdit } from './edits';
import * as repo from './repo';
import { reviews } from './tables';

type Part = 'title' | 'likes' | 'dislikes' | 'problem';
const COLUMN = { title: 'title', likes: 'likesText', dislikes: 'dislikesText', problem: 'problemText' } as const;

async function locked(tx: Db, publicId: string) {
  return (await tx.select().from(reviews).where(eq(reviews.publicId, publicId)).limit(1).for('update'))[0];
}

/** Replaces the part with the legal desk's note. Returns what it said, or null when there was nothing to take down. */
export async function removePart(tx: Db, staffId: string, publicId: string, part: Part, o: { ref: string; note: string }, now: Date): Promise<string | null> {
  const r = await locked(tx, publicId);
  const original = r ? r[COLUMN[part]] : '';
  if (!r || r.status === 'withdrawn' || !original.trim() || original === o.note) return null;
  await repo.updateReview(tx, r.id, { [COLUMN[part]]: o.note, updatedAt: now });
  // An edit waiting for a moderator was written from the old words, so it could bring the material back.
  if (part === 'likes' || part === 'dislikes') await closeOpenEdit(tx, r.id, now);
  await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'review.part_removed', target: `review:${r.id}`, detail: { request: o.ref, part } }, now);
  await emit(tx, 'review.status_changed', { reviewId: r.id, listingId: r.listingId }, now);
  return original;
}

/** Puts the original back. Returns false when the part no longer shows the note, because the writer changed it since. */
export async function restorePart(tx: Db, staffId: string, publicId: string, part: Part, original: string, o: { ref: string; note: string }, now: Date): Promise<boolean> {
  const r = await locked(tx, publicId);
  if (!r || r[COLUMN[part]] !== o.note) return false;
  await repo.updateReview(tx, r.id, { [COLUMN[part]]: original, updatedAt: now });
  await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'review.part_restored', target: `review:${r.id}`, detail: { request: o.ref, part } }, now);
  await emit(tx, 'review.status_changed', { reviewId: r.id, listingId: r.listingId }, now);
  return true;
}

/** Who wrote a review and the product it is about: for the legal pages its writer answers on, and their emails. */
export async function writerOf(db: Db, publicId: string): Promise<{ authorId: string; product: string } | null> {
  const r = await repo.findByPublicId(db, publicId);
  const listing = r ? await listingById(db, r.listingId) : undefined;
  return r && listing ? { authorId: r.authorId, product: listing.name } : null;
}
