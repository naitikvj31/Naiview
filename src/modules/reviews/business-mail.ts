/** What G01 tells a business's team about a review that just went live. Vendors decides who hears. */
import type { Db } from '../../platform/db/client';
import { COMPANY_SIZE, labelOf, proofLine, ROLES } from './domain';
import { findById, isLive } from './repo';

const EXCERPT = 240;

export interface NewReviewFacts {
  listingId: string;
  publicId: string;
  stars: number;
  title: string;
  excerpt: string;
  by: string;
}

export async function newReviewFacts(db: Db, reviewId: string): Promise<NewReviewFacts | undefined> {
  const r = await findById(db, reviewId);
  if (!r || !isLive(r.status)) return undefined;
  const words = [...`${r.likesText} ${r.dislikesText}`.trim()];
  return {
    listingId: r.listingId,
    publicId: r.publicId,
    stars: r.rating,
    title: r.title,
    excerpt: words.length > EXCERPT ? `${words.slice(0, EXCERPT).join('').trimEnd()}…` : words.join(''),
    by: [r.displayName, labelOf(ROLES, r.reviewerRole), labelOf(COMPANY_SIZE, r.companySizeBand), proofLine(r)].filter(Boolean).join(' · '),
  };
}
