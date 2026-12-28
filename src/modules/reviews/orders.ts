/**
 * Reviews taken down because a court or government ordered it (Y07). Run inside the legal desk's approval, so the
 * request and the removals are one transaction. Moderators can't put such a review back: an appeal isn't offered.
 */
import { eq, inArray } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { publicDate } from '../../platform/text';
import { audit, emit } from '../../platform/store';
import { ORDER_REASON_TEXT } from '../../views/email/templates';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { notify, recipientOf } from '../identity';
import { decisionRef, ORDER_REASON, reviewRef } from './domain';
import { closeOpenEdit } from './edits';
import * as repo from './repo';
import { reviewDecisions, reviews } from './tables';

const COUNTRY_NAME: Record<string, string> = { IN: 'India' };
const orderNote = (date: string) => `A review was removed here on ${date} because of a court or government order.`;

/** Takes down each live review named. Returns how many came down; ones already gone are skipped. */
export async function removeByOrder(tx: Db, staffId: string, publicIds: string[], o: { ref: string; tell: boolean }, now: Date): Promise<number> {
  if (!publicIds.length) return 0;
  const rows = await tx.select().from(reviews).where(inArray(reviews.publicId, publicIds)).for('update');
  let removed = 0;
  for (const r of rows) {
    if (r.status !== 'published' && r.status !== 'flagged') continue;
    await repo.updateReview(tx, r.id, { status: 'removed', publicNote: orderNote(publicDate(now)), updatedAt: now });
    await closeOpenEdit(tx, r.id, now);
    await repo.recordStatus(tx, { reviewId: r.id, from: r.status, to: 'removed', actorId: staffId, actorKind: 'staff', reasonCode: ORDER_REASON }, now);
    const decisionId = uuidv7(now.getTime());
    await tx.insert(reviewDecisions).values({ id: decisionId, publicId: randomId(8), reviewId: r.id, action: 'remove', reason: ORDER_REASON, teamNote: o.ref, decidedBy: staffId, decidedAt: now });
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'review.removed_by_order', target: `review:${r.id}`, detail: { request: o.ref, told: o.tell } }, now);
    await emit(tx, 'review.status_changed', { reviewId: r.id, listingId: r.listingId }, now);
    // Some orders forbid telling the writer. Then nothing reaches them, and the request records why.
    if (o.tell) await emit(tx, 'review.removed_by_order', { decisionId }, now);
    removed++;
  }
  return removed;
}

/**
 * Hides each live review named in one country, for a government notice, which applies only there. The review stays
 * live everywhere else, so its status and scores don't change. Returns how many were newly hidden.
 */
export async function withholdByOrder(
  tx: Db,
  staffId: string,
  publicIds: string[],
  o: { ref: string; tell: boolean; country: string; authority: string; received: Date },
  now: Date,
): Promise<number> {
  if (!publicIds.length) return 0;
  const rows = await tx.select().from(reviews).where(inArray(reviews.publicId, publicIds)).for('update');
  let hidden = 0;
  for (const r of rows) {
    if ((r.status !== 'published' && r.status !== 'flagged') || r.withheldIn === o.country) continue;
    await repo.updateReview(tx, r.id, { withheldIn: o.country, updatedAt: now });
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'review.withheld_by_order', target: `review:${r.id}`, detail: { request: o.ref, country: o.country, told: o.tell } }, now);
    // Clears the cached product pages, which must now differ by country.
    await emit(tx, 'review.status_changed', { reviewId: r.id, listingId: r.listingId }, now);
    if (o.tell) await emit(tx, 'review.withheld_by_order', { reviewId: r.id, country: o.country, authority: o.authority, received: o.received.toISOString() }, now);
    hidden++;
  }
  return hidden;
}

/** The order ended or was withdrawn: each review hidden in that country shows there again. Returns how many. */
export async function releaseByOrder(tx: Db, staffId: string, publicIds: string[], o: { ref: string; tell: boolean; country: string }, now: Date): Promise<number> {
  if (!publicIds.length) return 0;
  const rows = await tx.select().from(reviews).where(inArray(reviews.publicId, publicIds)).for('update');
  let shown = 0;
  for (const r of rows) {
    if (r.withheldIn !== o.country) continue;
    await repo.updateReview(tx, r.id, { withheldIn: null, updatedAt: now });
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'review.released_by_order', target: `review:${r.id}`, detail: { request: o.ref, country: o.country } }, now);
    await emit(tx, 'review.status_changed', { reviewId: r.id, listingId: r.listingId }, now);
    if (o.tell) await emit(tx, 'review.released_by_order', { reviewId: r.id, country: o.country }, now);
    shown++;
  }
  return shown;
}

export const orderHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.removed_by_order': async (deps, p) => {
    const [d] = await deps.db.select().from(reviewDecisions).where(eq(reviewDecisions.id, String(p.decisionId))).limit(1);
    const review = d ? await repo.findById(deps.db, d.reviewId) : undefined;
    if (!d || review?.status !== 'removed') return;
    const [to, listing] = await Promise.all([recipientOf(deps, review.authorId), listingById(deps.db, review.listingId)]);
    if (!listing) return;
    await notify(deps.db, review.authorId, { key: `decision:${d.id}`, kind: 'reviews', text: `We removed your ${listing.name} review because of a court or government order.`, href: '/account/reviews' }, deps.now());
    if (!to) return;
    await sendEmail(deps, to.email, 'C19', {
      firstName: to.firstName,
      product: listing.name,
      reasonText: ORDER_REASON_TEXT,
      moderatorNote: undefined,
      publicNote: review.publicNote ?? '',
      appealPath: '',
      reviewId: reviewRef(review.publicId),
      decisionId: decisionRef(d.publicId),
    });
  },
  'review.released_by_order': async (deps, p) => {
    const review = await repo.findById(deps.db, String(p.reviewId));
    const country = String(p.country);
    if (!review || review.withheldIn) return;
    const listing = await listingById(deps.db, review.listingId);
    if (!listing) return;
    await notify(deps.db, review.authorId, { key: `released:${review.id}:${country}`, kind: 'reviews', text: `Your ${listing.name} review shows in ${COUNTRY_NAME[country] ?? country} again: the order to hide it ended.`, href: '/account/reviews' }, deps.now());
  },
  'review.withheld_by_order': async (deps, p) => {
    const review = await repo.findById(deps.db, String(p.reviewId));
    const country = String(p.country);
    if (!review || review.withheldIn !== country) return;
    const [to, listing] = await Promise.all([recipientOf(deps, review.authorId), listingById(deps.db, review.listingId)]);
    if (!listing) return;
    const where = COUNTRY_NAME[country] ?? country;
    await notify(deps.db, review.authorId, { key: `withheld:${review.id}:${country}`, kind: 'reviews', text: `Your ${listing.name} review is hidden in ${where} because of a government order.`, href: '/account/reviews' }, deps.now());
    if (!to) return;
    await sendEmail(deps, to.email, 'L01', {
      firstName: to.firstName,
      product: listing.name,
      authority: String(p.authority),
      orderDate: emailDate(new Date(String(p.received))),
      where,
      reviewId: reviewRef(review.publicId),
    });
  },
};
