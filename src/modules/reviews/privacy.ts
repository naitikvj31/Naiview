/**
 * A reviewer's own data (section 59): what their download holds, and what erasing their account does to their reviews.
 * Our check results (risk scores, reason codes, trust weight) stay out of the download: they would teach people how to
 * get a fake review past us.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit, hitLimit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { allNeeds, listingsByIds } from '../catalog';
import { recipientOf } from '../identity';
import { forgetScores } from '../trust';
import {
  COMPANY_SIZE, DECISION_REASONS, type DecisionReason, DURATION, FREQUENCY, INDUSTRY, labelOf, NEED_ANSWERS, PARTS, RELATIONSHIP, REPORT_REASON_SHORT, reviewRef, ROLES, THUMB_ANSWERS,
} from './domain';
import { extraAnswerText } from './question-rules';
import { editsExport, eraseEdits } from './edits';
import { readProof } from './proofs';
import { eraseDrafts } from './drafts';
import { eraseReminders } from './reminders';
import { isLive, LIVE, repliesFor } from './repo';
import {
  copyrightParts, reviewAppeals, reviewDecisions, reviewEdits, reviewerBadges, reviewProofs, reviewQueue, reviewReports, reviews, reviewStatusHistory, vendorReplies, vendorReplyVersions,
} from './tables';
import { STATUS_LABEL } from './views';
import { dropVotesOn } from './votes';

/** The name kept reviews show once their writer's account is erased. */
const FORMER_MEMBER = 'Former member';

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const DECIDED: Record<string, string> = { publish: 'Published', fix: 'Asked you for a change', reject: 'Not published', remove: 'Taken down' };
const REPORT_STATUS: Record<string, string> = { open: 'Waiting for a decision', upheld: 'We agreed', dismissed: 'We didn’t agree' };
const EDIT_WHY: Record<string, string> = { mistake: 'Fixed a mistake or added detail', changed: 'Experience changed', fixed: 'The business fixed a problem', asked: 'The business asked' };
const EDIT_OUTCOME: Record<string, string> = { checking: 'Being checked', in_review: 'Being checked', published: 'Published', rejected: 'Not published', replaced: 'Replaced by a newer edit' };

export async function liveReviewCount(db: Db, authorId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(reviews).where(and(eq(reviews.authorId, authorId), inArray(reviews.status, LIVE)));
  return row?.n ?? 0;
}

/** Every review this person wrote, in words, with what we and the business said about it. */
export async function reviewsExport(db: Db, authorId: string) {
  const rows = await db.select().from(reviews).where(eq(reviews.authorId, authorId)).orderBy(reviews.createdAt);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [listings, needs, decisions, appeals, replies, requests, versions] = await Promise.all([
    listingsByIds(db, [...new Set(rows.map((r) => r.listingId))]),
    allNeeds(db),
    db.select().from(reviewDecisions).where(inArray(reviewDecisions.reviewId, ids)).orderBy(reviewDecisions.decidedAt),
    db.select().from(reviewAppeals).where(inArray(reviewAppeals.reviewId, ids)),
    repliesFor(db, ids),
    db.select().from(reviewReports).where(and(inArray(reviewReports.reviewId, ids), eq(reviewReports.reporterKind, 'vendor'))),
    editsExport(db, authorId),
  ]);
  const product = new Map(listings.map((l) => [l.id, l.name]));
  const needName = new Map(needs.map((n) => [n.id, n.name]));
  return rows.map((r) => {
    const company = product.get(r.listingId) ?? 'the company';
    const reply = replies.get(r.id);
    const appeal = appeals.find((a) => a.reviewId === r.id);
    return {
      id: r.publicId,
      product: product.get(r.listingId) ?? null,
      status: STATUS_LABEL[r.status]?.[0] ?? r.status,
      nameShown: r.displayName,
      stars: r.rating,
      partStars: Object.fromEntries(PARTS.map(([k, label]) => [label, r.parts[k] ?? null])),
      wouldRecommend: `${r.recommendScore} of 10`,
      title: r.title,
      likes: r.likesText,
      dislikes: r.dislikesText,
      problemItSolves: r.problemText,
      doesTheJob: Object.fromEntries(Object.entries(r.needAnswers).map(([id, works]) => [needName.get(id) ?? id, labelOf(NEED_ANSWERS, works ? 'yes' : 'no') ?? String(works)])),
      features: Object.fromEntries(Object.entries(r.featureThumbs).map(([name, up]) => [name, labelOf(THUMB_ANSWERS, up ? 'up' : 'down') ?? String(up)])),
      moreQuestions: r.extraAnswers.map((a) => ({ asked: a.text, answered: extraAnswerText(a) })),
      aboutYou: {
        relationship: labelOf(RELATIONSHIP(company), r.relationship),
        role: labelOf(ROLES, r.reviewerRole),
        usedFor: labelOf(DURATION, r.usageDuration),
        howOften: labelOf(FREQUENCY, r.usageFrequency),
        companySize: labelOf(COMPANY_SIZE, r.companySizeBand),
        industry: labelOf(INDUSTRY, r.industry),
        rewardOutsideNaiView: r.outsideReward,
      },
      source: r.source,
      helpfulVotes: r.helpfulCount,
      written: iso(r.createdAt),
      published: iso(r.publishedAt),
      edited: iso(r.editedAt),
      yourEdits: (versions.get(r.id) ?? []).map((e) => ({
        sent: iso(e.createdAt),
        why: EDIT_WHY[e.reason],
        outcome: EDIT_OUTCOME[e.status],
        before: { stars: e.before.rating, likes: e.before.likes, dislikes: e.before.dislikes },
        after: { stars: e.rating, likes: e.likesText, dislikes: e.dislikesText },
      })),
      removedNote: r.publicNote,
      ourDecisions: decisions
        .filter((d) => d.reviewId === r.id)
        .map((d) => ({ when: iso(d.decidedAt), what: DECIDED[d.action] ?? d.action, why: d.reason ? (DECISION_REASONS[d.reason as DecisionReason] ?? d.reason) : null, ourNote: d.note || null })),
      yourAppeal: appeal ? { sent: iso(appeal.createdAt), words: appeal.body, outcome: appeal.outcome ?? 'Waiting' } : null,
      businessReply: reply ? { from: reply.vendorName, words: reply.body, when: iso(reply.editedAt ?? reply.createdAt) } : null,
      removalRequests: requests
        .filter((q) => q.reviewId === r.id)
        .map((q) => ({ asked: iso(q.createdAt), why: REPORT_REASON_SHORT[q.reason], yourAnswer: q.answer, outcome: REPORT_STATUS[q.status] })),
    };
  });
}

/** Reports this person sent about other people's reviews. */
export async function reportsExport(db: Db, reporterId: string) {
  const rows = await db
    .select({ r: reviewReports, publicId: reviews.publicId })
    .from(reviewReports)
    .leftJoin(reviews, eq(reviews.id, reviewReports.reviewId))
    .where(eq(reviewReports.reporterId, reporterId))
    .orderBy(reviewReports.createdAt);
  const listings = await listingsByIds(db, [...new Set(rows.map((x) => x.r.listingId))]);
  const product = new Map(listings.map((l) => [l.id, l.name]));
  return rows.map(({ r, publicId }) => ({
    review: publicId,
    product: product.get(r.listingId) ?? null,
    sentAs: r.reporterKind === 'vendor' ? 'The business' : 'You',
    why: REPORT_REASON_SHORT[r.reason],
    yourWords: r.details,
    sent: iso(r.createdAt),
    outcome: REPORT_STATUS[r.status],
    decided: iso(r.decidedAt),
    ourNote: r.note || null,
  }));
}

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Proof files still waiting for a moderator. Decided ones are already deleted. */
export async function proofFilesOf(deps: Deps, authorId: string): Promise<{ name: string; data: Uint8Array }[]> {
  const rows = await deps.db
    .select({ p: reviewProofs, publicId: reviews.publicId })
    .from(reviewProofs)
    .leftJoin(reviews, eq(reviews.id, reviewProofs.reviewId))
    .where(eq(reviewProofs.authorId, authorId));
  const out: { name: string; data: Uint8Array }[] = [];
  for (const [i, { p, publicId }] of rows.entries()) {
    const bytes = await readProof(deps, p);
    if (bytes) out.push({ name: `proof-files/${publicId ?? `not-sent-${i + 1}`}.${EXT[p.contentType] ?? 'bin'}`, data: bytes });
  }
  return out;
}

/** These reviews go with everything about them: replies, reports, appeals, decisions, queue, history, scores and votes. */
async function dropReviews(tx: Db, ids: string[]): Promise<void> {
  const replyIds = (await tx.select({ id: vendorReplies.id }).from(vendorReplies).where(inArray(vendorReplies.reviewId, ids))).map((r) => r.id);
  if (replyIds.length) await tx.delete(vendorReplyVersions).where(inArray(vendorReplyVersions.replyId, replyIds));
  await tx.delete(vendorReplies).where(inArray(vendorReplies.reviewId, ids));
  await tx.delete(reviewReports).where(inArray(reviewReports.reviewId, ids));
  await tx.delete(reviewAppeals).where(inArray(reviewAppeals.reviewId, ids));
  await tx.delete(reviewDecisions).where(inArray(reviewDecisions.reviewId, ids));
  await tx.delete(reviewQueue).where(inArray(reviewQueue.reviewId, ids));
  await tx.delete(reviewStatusHistory).where(inArray(reviewStatusHistory.reviewId, ids));
  await forgetScores(tx, ids);
  await dropVotesOn(tx, ids);
  await tx.delete(reviews).where(inArray(reviews.id, ids));
}

/** Reviews a writer may delete. A review we took down keeps its public note, and a withdrawn one is already gone. */
export const canDelete = (status: string): boolean => status !== 'removed' && status !== 'withdrawn';

/** Deletes a writer makes in a day. Far above real use; it stops anyone testing our checks by posting and deleting. */
const DELETES_PER_DAY = 5;

/**
 * The writer deletes one of their own reviews (K05), with everything about it, as when an account is erased. The audit
 * log keeps that it happened, the product and the status it had, not its words.
 */
export async function deleteOwnReview(deps: Deps, authorId: string, publicId: string): Promise<'deleted' | 'busy' | null> {
  const now = deps.now();
  const [r] = await deps.db
    .select({ id: reviews.id, status: reviews.status, listingId: reviews.listingId, rating: reviews.rating })
    .from(reviews)
    .where(and(eq(reviews.publicId, publicId), eq(reviews.authorId, authorId)))
    .limit(1);
  if (!r || !canDelete(r.status)) return null;
  if (!(await hitLimit(deps.db, `review-delete:${authorId}`, DELETES_PER_DAY, 86_400, now)).ok) return 'busy';
  await deps.db.transaction(async (tx) => {
    const files = await tx.delete(reviewProofs).where(eq(reviewProofs.reviewId, r.id)).returning({ storeKey: reviewProofs.storeKey });
    for (const { storeKey } of files) await emit(tx, 'proof.dropped', { storeKey }, now);
    await tx.delete(reviewEdits).where(eq(reviewEdits.reviewId, r.id));
    await dropReviews(tx, [r.id]);
    await audit(tx, { actorId: authorId, actorKind: 'user', action: 'review.deleted_by_writer', target: `review:${r.id}`, detail: { listingId: r.listingId, status: r.status, rating: r.rating } }, now);
    if (isLive(r.status)) await emit(tx, 'review.erased', { listingId: r.listingId }, now);
    await emit(tx, 'review.deleted_by_writer', { authorId, listingId: r.listingId, publicId }, now);
  });
  return 'deleted';
}

/** C09 tells the writer, so a review deleted by someone holding their session doesn't go unnoticed. */
export const deleteHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.deleted_by_writer': async (deps, p) => {
    const [to, [listing]] = await Promise.all([recipientOf(deps, String(p.authorId)), listingsByIds(deps.db, [String(p.listingId)])]);
    if (to && listing) await sendEmail(deps, to.email, 'C09', { firstName: to.firstName, product: listing.name, reviewId: reviewRef(String(p.publicId)) });
  },
};

/**
 * Erasing an account (section 59). Live reviews stay under "Former member" when the person chose that; every other
 * review goes with everything about it. A review taken down keeps only its public note, so buyers still see that a
 * review was removed there, without its words. Reports the person sent stay: they are the record of our decisions.
 * Run inside the erasing transaction.
 */
export async function eraseAuthor(tx: Db, authorId: string, keepLive: boolean, now: Date): Promise<{ kept: number; deleted: number }> {
  const rows = await tx.select({ id: reviews.id, publicId: reviews.publicId, status: reviews.status, listingId: reviews.listingId }).from(reviews).where(eq(reviews.authorId, authorId));
  const kept = keepLive ? rows.filter((r) => isLive(r.status)) : [];
  const notes = rows.filter((r) => r.status === 'removed');
  const gone = rows.filter((r) => !kept.includes(r) && !notes.includes(r));
  const forget = { displayName: FORMER_MEMBER, ipPrefixHash: null, deviceHash: null, updatedAt: now };
  if (kept.length) await tx.update(reviews).set(forget).where(inArray(reviews.id, kept.map((r) => r.id)));
  if (notes.length) {
    await tx.update(reviews).set({ ...forget, title: '', likesText: '', dislikesText: '', problemText: '', extraAnswers: [] }).where(inArray(reviews.id, notes.map((r) => r.id)));
  }
  await eraseEdits(tx, authorId);
  await eraseReminders(tx, authorId);
  await eraseDrafts(tx, authorId);
  await tx.delete(copyrightParts).where(eq(copyrightParts.authorId, authorId));
  await tx.delete(reviewerBadges).where(eq(reviewerBadges.userId, authorId));
  // Every proof file this person added, sent or not: the rows hold the only keys, and the files follow.
  const files = await tx.delete(reviewProofs).where(eq(reviewProofs.authorId, authorId)).returning({ storeKey: reviewProofs.storeKey });
  for (const { storeKey } of files) await emit(tx, 'proof.dropped', { storeKey }, now);
  if (gone.length) await dropReviews(tx, gone.map((r) => r.id));
  // Stats and every cached page that showed these reviews or this name.
  const touched = new Set([...kept, ...notes, ...gone.filter((r) => isLive(r.status))].map((r) => r.listingId));
  for (const listingId of touched) await emit(tx, 'review.erased', { listingId }, now);
  // What the writer sent the legal desk about these reviews, kept or not.
  if (rows.length) await emit(tx, 'review.writer_left', { publicIds: rows.map((r) => r.publicId) }, now);
  return { kept: kept.length, deleted: gone.length };
}
