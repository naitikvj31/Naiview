/**
 * G01: each new review of a business's product, to its owners and admins unless they stopped it, and to editors who turned
 * it on. Its button is a reply, so roles that can't reply don't get it.
 */
import { and, eq } from 'drizzle-orm';
import type { Deps } from '../../platform/deps';
import { sendEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { type BusinessRole, emailStopPath, recipientOf } from '../identity';
import { newReviewFacts } from '../reviews';
import { canEditListing, type VendorRole } from './domain';
import * as repo from './repo';
import { vendorMembers } from './tables';

const LEADS = new Set(['owner', 'admin']);

/** For the account page's email choices. */
export async function businessRoleOf(deps: Pick<Deps, 'db'>, userId: string): Promise<BusinessRole> {
  const active = (await repo.membershipsOf(deps.db, userId)).filter((m) => m.status === 'active' && canEditListing(m.role as VendorRole));
  if (!active.length) return null;
  return active.some((m) => LEADS.has(m.role)) ? 'lead' : 'member';
}

export const reviewMailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.published': async (deps, p) => {
    const review = await newReviewFacts(deps.db, String(p.reviewId));
    const listing = review ? await listingById(deps.db, review.listingId) : undefined;
    if (!review || !listing?.vendorId || listing.state !== 'claimed') return;
    const team = await deps.db
      .select({ userId: vendorMembers.userId, role: vendorMembers.role })
      .from(vendorMembers)
      .where(and(eq(vendorMembers.vendorId, listing.vendorId), eq(vendorMembers.status, 'active')));
    for (const m of team) {
      if (!canEditListing(m.role as VendorRole)) continue;
      const to = await recipientOf(deps, m.userId);
      if (!to || !(to.reviewEmails ?? LEADS.has(m.role))) continue;
      await sendEmail(deps, to.email, 'G01', {
        product: listing.name,
        stars: review.stars,
        title: review.title,
        excerpt: review.excerpt,
        by: review.by,
        replyPath: `/business/listings/${listing.slug}/reviews/${review.publicId}/reply`,
        stopPath: await emailStopPath(deps, m.userId, 'reviews'),
      });
    }
  },
};
