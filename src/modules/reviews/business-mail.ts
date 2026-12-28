/** What G01 tells a business's team about a review that just went live. Vendors decides who hears. */
import { and, asc, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { COMPANY_SIZE, labelOf, proofLine, ROLES } from './domain';
import { findById, isLive, LIVE } from './repo';
import { reviewDecisions, reviewReports, reviews, vendorReplies } from './tables';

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

/** Live reviews of one listing that went live in (after, until] and have no reply. */
export async function waitingForReply(db: Db, listingId: string, after: Date, until: Date): Promise<string[]> {
  const rows = await db
    .select({ id: reviews.id })
    .from(reviews)
    .leftJoin(vendorReplies, and(eq(vendorReplies.reviewId, reviews.id), eq(vendorReplies.status, 'published')))
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.status, LIVE), gt(reviews.publishedAt, after), lte(reviews.publishedAt, until), isNull(vendorReplies.id)))
    .orderBy(asc(reviews.publishedAt))
    .limit(100);
  return rows.map((r) => r.id);
}

export interface BusinessDecision {
  listingId: string;
  reviewId: string;
  publicId: string;
  kind: 'removal_request' | 'appeal';
  outcome: 'kept' | 'changed' | 'removed' | 'put_back';
}

/**
 * A decided appeal, only when it was against a removal this review's business asked for. Any other appeal is between
 * the reviewer and us: the business may not even know the review exists.
 */
export async function appealAfterRequest(db: Db, decisionId: string): Promise<BusinessDecision | undefined> {
  const [d] = await db.select().from(reviewDecisions).where(eq(reviewDecisions.id, decisionId)).limit(1);
  if (!d?.appealId) return undefined;
  const [asked] = await db
    .select({ id: reviewReports.id })
    .from(reviewReports)
    .where(and(eq(reviewReports.reviewId, d.reviewId), eq(reviewReports.reporterKind, 'vendor'), eq(reviewReports.status, 'upheld'), lte(reviewReports.decidedAt, d.decidedAt)))
    .limit(1);
  const r = asked ? await findById(db, d.reviewId) : undefined;
  if (!r) return undefined;
  return { listingId: r.listingId, reviewId: r.id, publicId: r.publicId, kind: 'appeal', outcome: d.action === 'publish' ? 'put_back' : d.action === 'fix' ? 'changed' : 'removed' };
}

/** A removal request that was decided. `outcome` is the desk's: keep, change or remove. */
export async function requestDecided(db: Db, reviewId: string, outcome: string): Promise<BusinessDecision | undefined> {
  const r = await findById(db, reviewId);
  if (!r) return undefined;
  return { listingId: r.listingId, reviewId: r.id, publicId: r.publicId, kind: 'removal_request', outcome: outcome === 'remove' ? 'removed' : outcome === 'change' ? 'changed' : 'kept' };
}
