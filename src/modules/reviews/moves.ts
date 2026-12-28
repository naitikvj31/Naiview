/** Moving a published review to the right product of the same company (C17). Only a trust lead does it, with a reason. */
import { and, eq, ne } from 'drizzle-orm';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { listingById, listingBySlug } from '../catalog';
import { recipientOf } from '../identity';
import { isPublicId, reviewRef } from './domain';
import { isLive } from './repo';
import { copyrightParts, reviews } from './tables';

export const MOVE = { reasonMin: 20, reasonMax: 300 };

export interface MoveForm {
  review: string;
  to: string;
  reason: string;
}

type MoveCheck = { ok: true; value: { publicId: string; slug: string; reason: string } } | { ok: false; errors: FieldError[] };

/** Takes the review ID as staff see it (R-ABCD1234) and the product as its page address or slug. */
export function checkMove(f: MoveForm): MoveCheck {
  const errors: FieldError[] = [];
  const publicId = f.review.trim().toLowerCase().replace(/^r-/, '');
  if (!isPublicId(publicId)) errors.push({ field: 'review', message: 'Enter the review ID, like R-AB12CD34.' });
  const slug = /([a-z0-9-]+)\/?(?:reviews\/?)?$/.exec(f.to.trim().toLowerCase().replace(/[?#].*$/, ''))?.[1] ?? '';
  if (!slug) errors.push({ field: 'to', message: 'Enter the product’s page address, like /products/patang-crm.' });
  const reason = f.reason.trim().replace(/\s+/g, ' ');
  if (reason.length < MOVE.reasonMin) errors.push({ field: 'reason', message: `Say why in at least ${MOVE.reasonMin} characters.` });
  else if (reason.length > MOVE.reasonMax) errors.push({ field: 'reason', message: `Keep it to ${MOVE.reasonMax} characters.` });
  return errors.length ? { ok: false, errors } : { ok: true, value: { publicId, slug, reason } };
}

export type Moved = 'ok' | 'missing' | 'no-product' | 'same' | 'other-company' | 'already';

const company = (name: string) => name.trim().toLowerCase();

/** The words, rating, proof, votes and reply go with it; both products' numbers and pages update. */
export async function moveReview(deps: Deps, staffId: string, v: { publicId: string; slug: string; reason: string }): Promise<Moved> {
  const to = await listingBySlug(deps.db, v.slug);
  if (!to || (to.state !== 'claimed' && to.state !== 'unclaimed')) return 'no-product';
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [r] = await tx
      .select({ id: reviews.id, listingId: reviews.listingId, authorId: reviews.authorId, status: reviews.status })
      .from(reviews)
      .where(eq(reviews.publicId, v.publicId))
      .limit(1)
      .for('update');
    if (!r || !isLive(r.status)) return 'missing';
    if (r.listingId === to.id) return 'same';
    const from = await listingById(tx, r.listingId);
    // Another company's page would put the review under a business it never used.
    if (!from || company(from.companyName) !== company(to.companyName)) return 'other-company';
    const [taken] = await tx
      .select({ id: reviews.id })
      .from(reviews)
      .where(and(eq(reviews.authorId, r.authorId), eq(reviews.listingId, to.id), ne(reviews.status, 'withdrawn')))
      .limit(1);
    if (taken) return 'already';
    await tx.update(reviews).set({ listingId: to.id }).where(eq(reviews.id, r.id));
    await tx.update(copyrightParts).set({ listingId: to.id }).where(eq(copyrightParts.reviewId, r.id));
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'review.moved', target: v.publicId, detail: { from: from.slug, to: to.slug, reason: v.reason } }, now);
    await emit(tx, 'review.moved', { reviewId: r.id, listingId: to.id, fromListingId: from.id }, now);
    return 'ok';
  });
}

export const moveHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.moved': async (deps, p) => {
    const [r] = await deps.db.select({ authorId: reviews.authorId, publicId: reviews.publicId }).from(reviews).where(eq(reviews.id, String(p.reviewId))).limit(1);
    const [from, to] = await Promise.all([listingById(deps.db, String(p.fromListingId)), listingById(deps.db, String(p.listingId))]);
    const who = r ? await recipientOf(deps, r.authorId) : null;
    if (!r || !from || !to || !who) return;
    await sendEmail(deps, who.email, 'C17', {
      firstName: who.firstName,
      from: from.name,
      to: to.name,
      reviewPath: `/products/${to.slug}/reviews#r-${r.publicId}`,
      reviewId: reviewRef(r.publicId),
    });
  },
};
