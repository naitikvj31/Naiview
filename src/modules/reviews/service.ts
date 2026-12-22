/** Reviews use cases: submit, then screen through the trust engine (sections 8, 10, 36, 48). */
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { charCount, displayNameFor, hostBelongsTo, isDisposableEmailDomain, jaccard, shingles, tidyText } from '../../platform/text';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById, type ListingRow, listingsOfVendor } from '../catalog';
import { emailStopPath, recipientOf } from '../identity';
import { hasIncentiveLanguage, isBlocked, linkDevice, type NetworkKind, networkKind, otherAccountsOnDevice, scoreReview, teamsOnNetwork } from '../trust';
import {
  checkReply, checkReport, MEMBER_REASONS, proofLine, REPLY_RATE, replyRate, REPORT_REASON_TEXT, reportDueAt, reportPriority, reportRef, requestDates, requestRef, reviewRef, trustWeight,
  type ValidReview, VENDOR_REASONS,
} from './domain';
import { closeUnanswered, enqueue, moderationHandlers, remindProof, settleQueue, stopClock } from './moderation';
import { attachProof, dropProofOf, proofHandlers, sweepProofs } from './proofs';
import { closeOrphanReports, pausedUntil, reportHandlers } from './reports';
import * as repo from './repo';
import type { ReportRow, ReviewRow } from './repo';
import type { ReportReason, ReviewStatus } from './tables';

const SUBMITS_PER_HOUR = 3;

export function isOwnCompany(viewer: Pick<Viewer, 'emailDomain'>, listing: Pick<ListingRow, 'websiteDomain'>): boolean {
  return hostBelongsTo(viewer.emailDomain, listing.websiteDomain);
}

export function displayFor(viewer: Pick<Viewer, 'displayName'>, style: ValidReview['display']): string {
  if (style === 'anonymous' || !viewer.displayName) return 'Anonymous reviewer';
  return displayNameFor(viewer.displayName, style);
}

export type SubmitResult =
  | { kind: 'ok'; publicId: string; status: ReviewStatus }
  | { kind: 'own_company' }
  | { kind: 'already'; publicId: string }
  | { kind: 'rate_limited'; retryAfterSec: number };

interface Sending {
  viewer: Viewer;
  listing: ListingRow;
  review: ValidReview;
  formSeconds: number | null;
  ipPrefix: string;
  /** Cloudflare's AS number and country for the address; never stored. */
  network: { asn: number | null; country: string | null };
  deviceId: string | null;
  /** The invite link it came through, if the form says so. Only invites checks that it really is this person's. */
  invite?: string | null;
}

/** What the writer says, as columns: the same for a new review and for one sent again after a fix. */
function contentOf(viewer: Viewer, review: ValidReview) {
  return {
    rating: review.rating,
    parts: review.parts,
    needAnswers: review.needAnswers,
    recommendScore: review.recommend,
    title: review.title,
    likesText: review.likes,
    dislikesText: review.dislikes,
    problemText: review.problem,
    relationship: review.relationship,
    usageDuration: review.duration,
    usageFrequency: review.frequency,
    reviewerRole: review.role,
    companySizeBand: review.companySize,
    industry: review.industry,
    outsideReward: 'no',
    displayName: displayFor(viewer, review.display),
  };
}

const origin = async (keys: Deps['keys'], input: Sending) => ({
  formSeconds: input.formSeconds,
  ipPrefixHash: await keys.hash('ip-prefix', input.ipPrefix),
  network: networkKind(input.network.asn, input.network.country),
  deviceHash: input.deviceId ? await keys.hash('device', input.deviceId) : null,
});

/**
 * A review written through a business's invite shows "Invited by the business" (section 17). Its proof level stays:
 * the business's list says who it emailed, not that they use the product.
 */
export async function markInvited(deps: Deps, reviewId: string, linkId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const changed = await repo.setInvited(tx, reviewId, now);
    if (changed) await audit(tx, { actorId: null, actorKind: 'system', action: 'review.invited', target: `review:${reviewId}`, detail: { linkId } }, now);
    return changed;
  });
}

export async function submitReview(deps: Deps, input: Sending): Promise<SubmitResult> {
  const { db, keys } = deps;
  const { viewer, listing, review } = input;
  const now = deps.now();

  if (isOwnCompany(viewer, listing)) return { kind: 'own_company' };
  const existing = await repo.findOpenByAuthor(db, listing.id, viewer.id);
  if (existing) return { kind: 'already', publicId: existing.publicId };

  const limit = await hitLimit(db, `review-submit:${viewer.id}`, SUBMITS_PER_HOUR, 3600, now);
  if (!limit.ok) return { kind: 'rate_limited', retryAfterSec: limit.retryAfterSec };

  const id = uuidv7(now.getTime());
  const publicId = randomId(8);
  const from = await origin(keys, input);
  const level = Math.min(viewer.verificationLevel, 1);

  let hasProof = false;
  try {
    hasProof = await db.transaction(async (tx) => {
      await repo.insertReview(tx, {
        id,
        publicId,
        listingId: listing.id,
        authorId: viewer.id,
        status: 'submitted',
        source: 'organic',
        ...contentOf(viewer, review),
        verificationLevel: level,
        proofMethod: null,
        trustWeight: trustWeight(level),
        ...from,
        createdAt: now,
        updatedAt: now,
      });
      await repo.recordStatus(tx, { reviewId: id, from: null, to: 'submitted', actorId: viewer.id, actorKind: 'user' }, now);
      await enqueue(tx, id, now);
      await emit(tx, 'review.submitted', { reviewId: id, listingId: listing.id, authorId: viewer.id, ...(input.invite ? { invite: input.invite } : {}) }, now);
      return attachProof(tx, { authorId: viewer.id, listingId: listing.id, reviewId: id });
    });
  } catch (err) {
    // The unique index allows one open review per person per product; a double click lands here.
    const again = await repo.findOpenByAuthor(db, listing.id, viewer.id);
    if (again) return { kind: 'already', publicId: again.publicId };
    throw err;
  }

  const status = await screen(deps, { id, listing, viewer, review, ...from, hasProof });
  return { kind: 'ok', publicId, status };
}

/** The writer changed what a moderator asked for. The review goes through every check again, keeping any proof already accepted. */
export async function resubmitReview(deps: Deps, before: ReviewRow, input: Sending): Promise<SubmitResult> {
  const { db, keys } = deps;
  const { viewer, listing, review } = input;
  const now = deps.now();
  const limit = await hitLimit(db, `review-submit:${viewer.id}`, SUBMITS_PER_HOUR, 3600, now);
  if (!limit.ok) return { kind: 'rate_limited', retryAfterSec: limit.retryAfterSec };
  const from = await origin(keys, input);
  const hasProof = await db.transaction(async (tx) => {
    // A second click finds the review already sent and changes nothing.
    if (!(await repo.updateIfStatus(tx, before.id, 'needs_info', { ...contentOf(viewer, review), ...from, status: 'submitted', updatedAt: now }))) return null;
    await repo.recordStatus(tx, { reviewId: before.id, from: 'needs_info', to: 'submitted', actorId: viewer.id, actorKind: 'user' }, now);
    await stopClock(tx, before.id);
    await enqueue(tx, before.id, now);
    await emit(tx, 'review.submitted', { reviewId: before.id, listingId: listing.id }, now);
    return attachProof(tx, { authorId: viewer.id, listingId: listing.id, reviewId: before.id });
  });
  if (hasProof === null) return { kind: 'already', publicId: before.publicId };
  // A review that was live once and came down after a report goes back up only when a person says so.
  const status = await screen(deps, { id: before.id, listing, viewer, review, ...from, hasProof, personFirst: before.publishedAt !== null });
  return { kind: 'ok', publicId: before.publicId, status };
}

/** Gathers signals, scores them and moves the review on. A failure leaves it "submitted" for a person. */
async function screen(
  deps: Deps,
  r: {
    id: string;
    listing: ListingRow;
    viewer: Viewer;
    review: ValidReview;
    ipPrefixHash: string;
    network: NetworkKind;
    deviceHash: string | null;
    formSeconds: number | null;
    hasProof: boolean;
    personFirst?: boolean;
  },
): Promise<ReviewStatus> {
  const { db, keys } = deps;
  const now = deps.now();
  const week = new Date(now.getTime() - 7 * 86_400_000);
  try {
    return await db.transaction(async (tx) => {
      await repo.updateReview(tx, r.id, { status: 'screening', updatedAt: now });
      await repo.recordStatus(tx, { reviewId: r.id, from: 'submitted', to: 'screening', actorId: null, actorKind: 'system' }, now);

      let deviceNewToday = false;
      let clusterCount = 0;
      if (r.deviceHash) {
        const firstSeen = await linkDevice(tx, r.deviceHash, r.viewer.id, now);
        deviceNewToday = now.getTime() - firstSeen.getTime() < 86_400_000;
        const others = await otherAccountsOnDevice(tx, r.deviceHash, r.viewer.id, now);
        clusterCount = await repo.countByAuthorsSince(tx, r.listing.id, others, week);
      }
      const sameNetwork = await repo.countByNetworkSince(tx, r.listing.id, r.ipPrefixHash, r.viewer.id, week);
      const networkAuthorsToday = await repo.countNetworkAuthorsSince(tx, r.ipPrefixHash, r.viewer.id, new Date(now.getTime() - 86_400_000));
      const teams = await teamsOnNetwork(tx, r.ipPrefixHash, now);
      const ownTeamNetwork = r.listing.vendorId !== null && teams.includes(r.listing.vendorId);
      let rivalTeamNetwork = false;
      for (const vendorId of teams) {
        if (vendorId === r.listing.vendorId) continue;
        if ((await listingsOfVendor(tx, vendorId)).some((l) => l.primaryCategoryId === r.listing.primaryCategoryId)) {
          rivalTeamNetwork = true;
          break;
        }
      }
      const text = `${r.review.likes}\n${r.review.dislikes}\n${r.review.problem}`;
      const mine = shingles(text);
      let maxSimilarity = 0;
      for (const other of await repo.otherTexts(tx, r.listing.id, r.id)) {
        maxSimilarity = Math.max(maxSimilarity, jaccard(mine, shingles(other)));
        if (maxSimilarity >= 0.85) break;
      }
      const blockHashes = [await keys.hash('user', r.viewer.id), ...(r.deviceHash ? [r.deviceHash] : [])];

      const result = await scoreReview(deps, tx, r.id, {
        vendorDomainMatch: isOwnCompany(r.viewer, r.listing),
        blocked: await isBlocked(tx, blockHashes, now),
        accountAgeMinutes: (now.getTime() - r.viewer.createdAt.getTime()) / 60_000,
        disposableEmail: isDisposableEmailDomain(r.viewer.emailDomain),
        deviceNewToday,
        otherAccountsOnDeviceReviewedListing7d: clusterCount,
        sameNetworkReviewsOfListing7d: sameNetwork,
        network: r.network,
        ownTeamNetwork,
        rivalTeamNetwork,
        networkAuthorsToday,
        formSeconds: r.formSeconds,
        totalChars: charCount(text) + charCount(r.review.title),
        maxSimilarity,
        rating: r.review.rating,
        recommend: r.review.recommend,
        incentiveLanguage: hasIncentiveLanguage(`${r.review.title}\n${text}`),
        verificationLevel: Math.min(r.viewer.verificationLevel, 1),
      });

      // A proof file is worth nothing until someone looks at it, so a review that has one always goes to a person.
      const to: ReviewStatus = (r.hasProof || r.personFirst) && result.decision === 'published' ? 'in_review' : result.decision;
      const hardCode = result.decision === 'rejected' ? (result.reasons[0]?.code ?? null) : null;
      await repo.updateReview(tx, r.id, {
        status: to,
        riskScore: result.score,
        reasonCodes: result.reasons.map((x) => x.code),
        publishedAt: to === 'published' ? now : null,
        updatedAt: now,
      });
      await repo.recordStatus(tx, { reviewId: r.id, from: 'screening', to, actorId: null, actorKind: 'system', reasonCode: hardCode }, now);
      await settleQueue(tx, r.id, { needsPerson: to === 'in_review', risk: result.score });
      if (to === 'rejected') await dropProofOf(tx, r.id, now);
      await emit(tx, 'review.scored', { reviewId: r.id, score: result.score, decision: to }, now);
      if (to === 'published') await emit(tx, 'review.published', { reviewId: r.id, listingId: r.listing.id }, now);
      return to;
    });
  } catch (err) {
    deps.log('error', 'review screening failed; left for a person', { reviewId: r.id, error: String(err) });
    return 'submitted';
  }
}

export async function myReviews(deps: Deps, authorId: string) {
  return repo.listByAuthor(deps.db, authorId);
}

export async function findMine(deps: Deps, authorId: string, publicId: string) {
  const r = await repo.findByPublicId(deps.db, publicId);
  return r && r.authorId === authorId ? r : undefined;
}

export async function findMineForListing(deps: Deps, authorId: string, listingId: string) {
  return repo.findOpenByAuthor(deps.db, listingId, authorId);
}

const REPLIES_PER_HOUR = 30;

export type ReplyResult =
  | { kind: 'saved'; edited: boolean }
  | { kind: 'invalid'; errors: FieldError[] }
  | { kind: 'not_live' }
  | { kind: 'too_many' };

/**
 * A business's public reply to one of its listing's reviews (section 11). The caller has checked that
 * the person may edit this listing. One reply per review; an edit replaces the text and keeps every
 * version. Replies are checked like reviews, and only live reviews can be answered.
 */
export async function saveReply(
  deps: Deps,
  input: { review: ReviewRow; listingId: string; vendorId: string; vendorName: string; authorId: string; text: string },
): Promise<ReplyResult> {
  const now = deps.now();
  if (input.review.listingId !== input.listingId || !repo.LIVE.includes(input.review.status)) return { kind: 'not_live' };
  const body = tidyText(input.text);
  const errors = checkReply(body);
  if (errors.length) return { kind: 'invalid', errors };
  if (!(await hitLimit(deps.db, `reply:${input.vendorId}`, REPLIES_PER_HOUR, 3600, now)).ok) return { kind: 'too_many' };
  return deps.db.transaction(async (tx) => {
    const existing = await repo.replyOf(tx, input.review.id);
    if (existing?.body === body && existing.status === 'published') return { kind: 'saved' as const, edited: true };
    await repo.writeReply(tx, { existing, reviewId: input.review.id, listingId: input.listingId, vendorId: input.vendorId, vendorName: input.vendorName, body, authorId: input.authorId }, now);
    await audit(tx, { actorId: input.authorId, actorKind: 'user', action: existing ? 'reply.edited' : 'reply.posted', target: `review:${input.review.id}` }, now);
    await emit(tx, existing ? 'reply.updated' : 'reply.published', { reviewId: input.review.id, listingId: input.listingId, vendorId: input.vendorId }, now);
    return { kind: 'saved' as const, edited: !!existing };
  });
}

/**
 * The reply rate for a claimed listing's page (section 11), or null when too few reviews count.
 * Only reviews that came in after the claim count: before it, the business could not reply. Never used in ranking.
 */
export async function replyRateFor(deps: Pick<Deps, 'db' | 'now'>, listing: Pick<ListingRow, 'id' | 'claimedAt'>): Promise<number | null> {
  if (!listing.claimedAt) return null;
  const now = deps.now();
  const window = new Date(now.getTime() - REPLY_RATE.windowDays * 86_400_000);
  const since = listing.claimedAt > window ? listing.claimedAt : window;
  return replyRate(await repo.replyTimes(deps.db, listing.id, since), now);
}

// ---- Reports (section 49 K04; section 26) --------------------------------------------------------

const REPORTS_PER_DAY = 10;

export type ReportResult =
  | { kind: 'ok'; report: ReportRow }
  | { kind: 'invalid'; errors: FieldError[] }
  | { kind: 'not_live' }
  | { kind: 'own_review' }
  | { kind: 'already'; report: ReportRow }
  | { kind: 'too_many'; retryAfterSec: number }
  | { kind: 'paused'; until: Date };

/**
 * Files a report for the Trust desk. The review stays live: a report alone never hides it, or anyone could hide an
 * honest review by picking "personal details". Urgent reasons get a 24-hour deadline instead. A business's report is a
 * removal request: its reviewer gets 7 days to answer, then a senior decides within 3 working days.
 */
export async function fileReport(
  deps: Deps,
  input: { review: ReviewRow; reporterId: string; kind: 'member' | 'vendor'; reason: string; details: string },
): Promise<ReportResult> {
  const now = deps.now();
  const r = input.review;
  if (!repo.isLive(r.status)) return { kind: 'not_live' };
  if (r.authorId === input.reporterId) return { kind: 'own_review' };
  const existing = await repo.reportBy(deps.db, r.id, input.reporterId);
  if (existing) return { kind: 'already', report: existing };
  const details = tidyText(input.details);
  const errors = checkReport({ reason: input.reason, details }, input.kind === 'vendor' ? VENDOR_REASONS : MEMBER_REASONS);
  if (errors.length) return { kind: 'invalid', errors };
  if (input.kind === 'vendor') {
    const until = await pausedUntil(deps.db, r.listingId, now);
    if (until) return { kind: 'paused', until };
  }
  const limit = await hitLimit(deps.db, `report:${input.reporterId}`, REPORTS_PER_DAY, 86_400, now);
  if (!limit.ok) return { kind: 'too_many', retryAfterSec: limit.retryAfterSec };
  const reason = input.reason as ReportReason;
  const priority = reportPriority(reason);
  const dates = input.kind === 'vendor' ? requestDates(now) : { respondBy: null, dueAt: reportDueAt(now, priority) };
  return deps.db.transaction(async (tx): Promise<ReportResult> => {
    const report = await repo.insertReport(tx, {
      id: uuidv7(now.getTime()),
      reviewId: r.id,
      listingId: r.listingId,
      reporterId: input.reporterId,
      reporterKind: input.kind,
      reason,
      details,
      priority,
      status: 'open',
      ...dates,
      createdAt: now,
    });
    // Two tabs sending at once: the second finds the first.
    if (!report) {
      const first = await repo.reportBy(tx, r.id, input.reporterId);
      return first ? { kind: 'already', report: first } : { kind: 'not_live' };
    }
    await audit(tx, { actorId: input.reporterId, actorKind: 'user', action: 'review.reported', target: `review:${r.id}`, detail: { reason, by: input.kind } }, now);
    await emit(tx, 'review.reported', { reportId: report.id, reviewId: r.id, listingId: r.listingId, priority, dueAt: report.dueAt.toISOString() }, now);
    return { kind: 'ok', report };
  });
}

/** This person's report on this review, if any. */
export async function reportOf(deps: Pick<Deps, 'db'>, reviewId: string, reporterId: string): Promise<ReportRow | undefined> {
  return repo.reportBy(deps.db, reviewId, reporterId);
}

type EmailHandler = (deps: Deps, p: Record<string, unknown>) => Promise<void>;

const reviewPath = (slug: string, publicId: string) => `/products/${slug}/reviews#r-${publicId}`;
const REPLY_EXCERPT = 400;

/** What follows a change to a review: its emails (blueprint section 91, groups C and D) and deleting proof files. */
export const reviewHandlers: Record<string, EmailHandler> = {
  ...proofHandlers,
  ...moderationHandlers,
  ...reportHandlers,

  // C01 Review received. Checks may already have published it (C02 then) or turned it down, so look first.
  'review.submitted': async (deps, p) => {
    const r = await repo.findById(deps.db, String(p.reviewId));
    if (!r || repo.isLive(r.status) || r.status === 'rejected' || r.status === 'withdrawn') return;
    const [to, listing] = await Promise.all([recipientOf(deps, r.authorId), listingById(deps.db, r.listingId)]);
    if (to && listing) await sendEmail(deps, to.email, 'C01', { firstName: to.firstName, product: listing.name, reviewId: reviewRef(r.publicId) });
  },

  // C02 Review published.
  'review.published': async (deps, p) => {
    const r = await repo.findById(deps.db, String(p.reviewId));
    if (!r || !repo.isLive(r.status)) return;
    const [to, listing] = await Promise.all([recipientOf(deps, r.authorId), listingById(deps.db, r.listingId)]);
    if (!to || !listing) return;
    await sendEmail(deps, to.email, 'C02', { firstName: to.firstName, product: listing.name, reviewId: reviewRef(r.publicId), proofLabel: proofLine(r), reviewPath: reviewPath(listing.slug, r.publicId) });
  },

  // C12 {business} replied to your review. Optional: the reviewer can stop it with one click.
  'reply.published': async (deps, p) => {
    const r = await repo.findById(deps.db, String(p.reviewId));
    const reply = r ? await repo.replyOf(deps.db, r.id) : undefined;
    if (!r || !reply || reply.status !== 'published' || !repo.isLive(r.status)) return;
    const [to, listing] = await Promise.all([recipientOf(deps, r.authorId), listingById(deps.db, r.listingId)]);
    if (!to?.replyEmails || !listing) return;
    const text = [...reply.body].length > REPLY_EXCERPT ? `${[...reply.body].slice(0, REPLY_EXCERPT).join('').trimEnd()}…` : reply.body;
    await sendEmail(deps, to.email, 'C12', {
      firstName: to.firstName,
      business: reply.vendorName,
      product: listing.name,
      reply: text,
      reviewPath: reviewPath(listing.slug, r.publicId),
      stopPath: await emailStopPath(deps, r.authorId, 'replies'),
    });
  },

  // D01 Report received. A removal request instead: G04 to the business, C13 to the reviewer.
  'review.reported': async (deps, p) => {
    const report = await repo.findReport(deps.db, String(p.reportId));
    if (!report) return;
    const [to, listing] = await Promise.all([recipientOf(deps, report.reporterId), listingById(deps.db, report.listingId)]);
    if (!listing) return;
    if (report.reporterKind === 'vendor') {
      const reason = REPORT_REASON_TEXT[report.reason];
      if (to) await sendEmail(deps, to.email, 'G04', { firstName: to.firstName, product: listing.name, requestId: requestRef(report.id), reason, due: emailDate(report.dueAt) });
      const review = await repo.findById(deps.db, report.reviewId);
      const writer = review && repo.isLive(review.status) ? await recipientOf(deps, review.authorId) : undefined;
      if (review && writer) {
        await sendEmail(deps, writer.email, 'C13', {
          firstName: writer.firstName,
          product: listing.name,
          reason,
          due: emailDate(report.respondBy ?? report.dueAt),
          respondPath: `/account/reviews/${review.publicId}/respond`,
          reviewId: reviewRef(review.publicId),
          requestId: requestRef(report.id),
        });
      }
      return;
    }
    if (!to) return;
    await sendEmail(deps, to.email, 'D01', {
      firstName: to.firstName,
      product: listing.name,
      reportId: reportRef(report.id),
      reason: REPORT_REASON_TEXT[report.reason],
      due: emailDate(report.dueAt),
    });
  },
};

/** Hourly: proof files past their time, reminders, requests nobody answered, and reports left on reviews that are gone. */
export async function sweepReviews(deps: Deps): Promise<Record<string, number>> {
  return {
    proofFiles: await sweepProofs(deps),
    proofReminders: await remindProof(deps),
    unansweredReviews: await closeUnanswered(deps),
    orphanReports: await closeOrphanReports(deps),
  };
}
