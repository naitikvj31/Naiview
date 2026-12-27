/** The people side of checking reviews (sections 8, 26 and 27): the queue, decisions, fixes and one appeal. */
import { and, asc, count, desc, eq, gte, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit, hitLimit } from '../../platform/store';
import { tidyText } from '../../platform/text';
import { currentZone, dayStart, localDay } from '../../platform/zone';
import { ORDER_REASON_TEXT, REVIEW_REASON_TEXT } from '../../views/email/templates';
import { type EmailDraft, emailDate, previewEmail, sendDraft, sendEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { notify, recipientOf } from '../identity';
import {
  appealRef, checkAppeal, checkDecision, type DecisionForm, type DecisionReason, decisionRef, DESK, ORDER_REASON, reportDueAt, reviewRef, trustWeight, type ValidDecision,
} from './domain';
import { closeOpenEdit } from './edits';
import { attachProof, dropProofOf, proofFor, readProof } from './proofs';
import * as repo from './repo';
import type { ReviewRow } from './repo';
import { type DecisionAction, reviewAppeals, reviewDecisions, reviewProofs, reviewQueue, reviews } from './tables';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Who is deciding. Seniors also see risky reviews, questions from moderators, and appeals. */
export interface Decider {
  id: string;
  senior: boolean;
}

type QueueRow = typeof reviewQueue.$inferSelect;
type AppealRow = typeof reviewAppeals.$inferSelect;
type DecisionRow = typeof reviewDecisions.$inferSelect;

// ---- The queue -------------------------------------------------------------------------------------

export async function enqueue(tx: Db, reviewId: string, now: Date): Promise<void> {
  await tx.insert(reviewQueue).values({ reviewId, kind: 'new', dueAt: new Date(now.getTime() + DESK.dueHours * HOUR), createdAt: now });
}

/** After the automatic checks: either no person is needed, or the risk says who should look. */
export async function settleQueue(tx: Db, reviewId: string, result: { needsPerson: boolean; risk: number }): Promise<void> {
  if (!result.needsPerson) await tx.delete(reviewQueue).where(eq(reviewQueue.reviewId, reviewId));
  else if (result.risk > DESK.seniorRisk) await tx.update(reviewQueue).set({ senior: true }).where(eq(reviewQueue.reviewId, reviewId));
}

const visibleTo = (who: Decider) =>
  and(who.senior ? undefined : eq(reviewQueue.senior, false), or(isNull(reviewQueue.notFor), ne(reviewQueue.notFor, who.id)));

export interface QueueItem {
  queue: QueueRow;
  review: Pick<ReviewRow, 'publicId' | 'rating' | 'riskScore' | 'reasonCodes' | 'listingId'>;
  hasProof: boolean;
}

export async function queuePage(db: Db, who: Decider, limit = 50): Promise<QueueItem[]> {
  const rows = await db
    .select({
      queue: reviewQueue,
      review: { publicId: reviews.publicId, rating: reviews.rating, riskScore: reviews.riskScore, reasonCodes: reviews.reasonCodes, listingId: reviews.listingId },
      proofId: reviewProofs.id,
    })
    .from(reviewQueue)
    .innerJoin(reviews, eq(reviews.id, reviewQueue.reviewId))
    .leftJoin(reviewProofs, eq(reviewProofs.reviewId, reviewQueue.reviewId))
    .where(visibleTo(who))
    .orderBy(asc(reviewQueue.dueAt), asc(reviewQueue.reviewId))
    .limit(limit);
  return rows.map(({ proofId, ...r }) => ({ ...r, hasProof: proofId !== null }));
}

export interface QueueCounts {
  waiting: number;
  late: number;
  withProof: number;
  oldest: Date | null;
}

export async function queueCounts(db: Db, who: Decider, now: Date): Promise<QueueCounts> {
  const [r] = await db
    .select({
      waiting: count(),
      late: sql<number>`count(*) filter (where ${lt(reviewQueue.dueAt, now)})`.mapWith(Number),
      withProof: count(reviewProofs.id),
      oldest: sql<Date | null>`min(${reviewQueue.createdAt})`.mapWith(reviewQueue.createdAt),
    })
    .from(reviewQueue)
    .leftJoin(reviewProofs, eq(reviewProofs.reviewId, reviewQueue.reviewId))
    .where(visibleTo(who));
  return r ?? { waiting: 0, late: 0, withProof: 0, oldest: null };
}

/** One appeal against a review decision, as the desk’s Appeals page lists it (O03). */
export interface ReviewAppealLine {
  ref: string;
  reviewId: string;
  listingId: string;
  writer: string;
  createdAt: Date;
  dueAt: Date;
  /** What the first decision was, and who made it: they never decide the appeal. */
  firstAction: DecisionAction;
  firstBy: string;
  claimedBy: string | null;
  claimedUntil: Date | null;
  outcome: 'accepted' | 'upheld' | null;
}

/** One appeal, for the email to the people who may decide it (K11). */
export async function appealForTeam(db: Db, appealId: string): Promise<Pick<ReviewAppealLine, 'ref' | 'listingId' | 'dueAt' | 'firstAction' | 'firstBy'> | null> {
  const [row] = await db
    .select({ publicId: reviewAppeals.publicId, listingId: reviews.listingId, dueAt: reviewAppeals.dueAt, firstAction: reviewDecisions.action, firstBy: reviewDecisions.decidedBy })
    .from(reviewAppeals)
    .innerJoin(reviews, eq(reviews.id, reviewAppeals.reviewId))
    .innerJoin(reviewDecisions, eq(reviewDecisions.id, reviewAppeals.decisionId))
    .where(and(eq(reviewAppeals.id, appealId), isNull(reviewAppeals.outcome)))
    .limit(1);
  return row ? { ref: appealRef(row.publicId), listingId: row.listingId, dueAt: row.dueAt, firstAction: row.firstAction, firstBy: row.firstBy } : null;
}

/** Open appeals, soonest deadline first; or the latest 100 decided, newest first. */
export async function reviewAppealList(db: Db, show: 'open' | 'decided', limit = 100): Promise<ReviewAppealLine[]> {
  const rows = await db
    .select({
      publicId: reviewAppeals.publicId,
      reviewId: reviews.publicId,
      listingId: reviews.listingId,
      writer: reviews.displayName,
      createdAt: reviewAppeals.createdAt,
      dueAt: reviewAppeals.dueAt,
      firstAction: reviewDecisions.action,
      firstBy: reviewDecisions.decidedBy,
      claimedBy: reviewQueue.claimedBy,
      claimedUntil: reviewQueue.claimedUntil,
      outcome: reviewAppeals.outcome,
    })
    .from(reviewAppeals)
    .innerJoin(reviews, eq(reviews.id, reviewAppeals.reviewId))
    .innerJoin(reviewDecisions, eq(reviewDecisions.id, reviewAppeals.decisionId))
    .leftJoin(reviewQueue, and(eq(reviewQueue.reviewId, reviewAppeals.reviewId), eq(reviewQueue.kind, 'appeal')))
    .where(show === 'open' ? isNull(reviewAppeals.outcome) : sql`${reviewAppeals.outcome} is not null`)
    .orderBy(show === 'open' ? asc(reviewAppeals.dueAt) : desc(reviewAppeals.createdAt))
    .limit(limit);
  return rows.map(({ publicId, ...r }) => ({ ...r, ref: appealRef(publicId) }));
}

export async function openReviewAppealCount(db: Db): Promise<number> {
  const [r] = await db.select({ n: count() }).from(reviewAppeals).where(isNull(reviewAppeals.outcome));
  return r?.n ?? 0;
}

/** What this person decided since midnight, in their own zone. */
export async function decidedToday(db: Db, staffId: string, now: Date): Promise<Record<DecisionAction, number>> {
  const zone = currentZone();
  const midnight = new Date(dayStart(zone, localDay(now, zone)));
  const rows = await db
    .select({ action: reviewDecisions.action, n: count() })
    .from(reviewDecisions)
    .where(and(eq(reviewDecisions.decidedBy, staffId), gte(reviewDecisions.decidedAt, midnight)))
    .groupBy(reviewDecisions.action);
  const out = { publish: 0, fix: 0, reject: 0, remove: 0 };
  for (const r of rows) out[r.action] = r.n;
  return out;
}

const isFree = (now: Date) => or(isNull(reviewQueue.claimedUntil), lt(reviewQueue.claimedUntil, now));
const claim = (who: Decider, now: Date) => ({ claimedBy: who.id, claimedUntil: new Date(now.getTime() + DESK.claimMinutes * 60_000) });

/** The review this person already holds, or the oldest free one. Two people asking at once never get the same one. */
export async function takeNext(deps: Pick<Deps, 'db' | 'now'>, who: Decider): Promise<string | null> {
  const { db } = deps;
  const now = deps.now();
  const [mine] = await db
    .select({ id: reviewQueue.reviewId })
    .from(reviewQueue)
    .where(and(eq(reviewQueue.claimedBy, who.id), gte(reviewQueue.claimedUntil, now), visibleTo(who)))
    .orderBy(asc(reviewQueue.dueAt))
    .limit(1);
  let id = mine?.id;
  if (!id) {
    const next = db
      .select({ id: reviewQueue.reviewId })
      .from(reviewQueue)
      .where(and(visibleTo(who), isFree(now)))
      .orderBy(asc(reviewQueue.dueAt))
      .limit(1)
      .for('update', { skipLocked: true });
    // `=`, not `in`: PostgreSQL may run an `in` subquery once per row, and then lock and claim more than one review.
    const [taken] = await db.update(reviewQueue).set(claim(who, now)).where(sql`${reviewQueue.reviewId} = (${next})`).returning({ id: reviewQueue.reviewId });
    id = taken?.id;
  }
  return id ? ((await repo.findById(db, id))?.publicId ?? null) : null;
}

/** Takes one review, if it is free or already theirs. */
export async function takeReview(deps: Pick<Deps, 'db' | 'now'>, who: Decider, publicId: string): Promise<boolean> {
  const now = deps.now();
  const review = await repo.findByPublicId(deps.db, publicId);
  if (!review) return false;
  const rows = await deps.db
    .update(reviewQueue)
    .set(claim(who, now))
    .where(and(eq(reviewQueue.reviewId, review.id), visibleTo(who), or(isFree(now), eq(reviewQueue.claimedBy, who.id))))
    .returning({ id: reviewQueue.reviewId });
  return rows.length > 0;
}

/** Puts it back for someone else; with a question, only for a senior. */
export async function putBack(deps: Deps, who: Decider, publicId: string, question?: string): Promise<boolean> {
  const now = deps.now();
  const review = await repo.findByPublicId(deps.db, publicId);
  if (!review) return false;
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(reviewQueue)
      .set({ claimedBy: null, claimedUntil: null, ...(question ? { senior: true, question, askedBy: who.id } : {}) })
      .where(and(eq(reviewQueue.reviewId, review.id), eq(reviewQueue.claimedBy, who.id)))
      .returning({ id: reviewQueue.reviewId });
    if (rows.length && question) await audit(tx, { actorId: who.id, actorKind: 'staff', action: 'review.senior_asked', target: `review:${review.id}` }, now);
    return rows.length > 0;
  });
}

// ---- One review on the desk ------------------------------------------------------------------------

export interface HeldReview {
  review: ReviewRow;
  queue: QueueRow;
  proof: Awaited<ReturnType<typeof proofFor>>;
  appeal: AppealRow | undefined;
  /** Newest first. */
  decisions: DecisionRow[];
  authorReviews: number;
}

/** Everything about a review for the person holding it; null for everyone else. */
export async function heldReview(deps: Pick<Deps, 'db' | 'now'>, who: Decider, publicId: string): Promise<HeldReview | null> {
  const { db } = deps;
  const review = await repo.findByPublicId(db, publicId);
  if (!review) return null;
  const [queue] = await db
    .select()
    .from(reviewQueue)
    .where(and(eq(reviewQueue.reviewId, review.id), eq(reviewQueue.claimedBy, who.id), gte(reviewQueue.claimedUntil, deps.now())))
    .limit(1);
  if (!queue) return null;
  const [proof, appeal, decisions, [mine]] = await Promise.all([
    proofFor(db, review.id),
    queue.kind === 'appeal' ? appealOf(db, review.id) : undefined,
    decisionsOf(db, review.id),
    db.select({ n: count() }).from(reviews).where(eq(reviews.authorId, review.authorId)),
  ]);
  return { review, queue, proof, appeal, decisions, authorReviews: mine?.n ?? 1 };
}

/** The proof file, for the person holding the review. Every opening is written to the audit log. */
export async function openProof(deps: Deps, who: Decider, publicId: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string } | null> {
  const held = await heldReview(deps, who, publicId);
  if (!held?.proof) return null;
  const { proof, review } = held;
  const bytes = await readProof(deps, proof);
  if (!bytes) return null;
  await deps.db.transaction((tx) => audit(tx, { actorId: who.id, actorKind: 'staff', action: 'proof.opened', target: `review:${review.id}` }, deps.now()));
  return { bytes, contentType: proof.contentType };
}

const decisionsOf = (db: Db, reviewId: string) =>
  db.select().from(reviewDecisions).where(eq(reviewDecisions.reviewId, reviewId)).orderBy(desc(reviewDecisions.decidedAt)).limit(10);

const appealOf = async (db: Db, reviewId: string) => (await db.select().from(reviewAppeals).where(eq(reviewAppeals.reviewId, reviewId)).limit(1))[0];

// ---- Deciding --------------------------------------------------------------------------------------

export type DecideResult = { kind: 'done'; action: DecisionAction } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'gone' };

const replyBy = (d: Pick<ValidDecision, 'action' | 'reason'>, now: Date) =>
  d.action === 'fix' ? new Date(now.getTime() + (d.reason === 'no_proof' ? DESK.proofDays : DESK.fixDays) * DAY) : null;

/**
 * Decides a review. The decision, the new status, the end of its place in the queue and the end of its proof file are one
 * transaction: there is never a decided review whose proof can still be opened.
 */
export async function decideReview(deps: Deps, who: Decider, publicId: string, form: DecisionForm, product: string): Promise<DecideResult> {
  const now = deps.now();
  const review = await repo.findByPublicId(deps.db, publicId);
  if (!review) return { kind: 'gone' };
  return deps.db.transaction(async (tx): Promise<DecideResult> => {
    const [queue] = await tx
      .select()
      .from(reviewQueue)
      .where(and(eq(reviewQueue.reviewId, review.id), eq(reviewQueue.claimedBy, who.id)))
      .for('update');
    // An edit to a live review is decided by decideEdit: the review itself stays published.
    if (!queue || queue.kind === 'edit') return { kind: 'gone' };
    const appeal = queue.kind === 'appeal' ? await appealOf(tx, review.id) : undefined;
    const checked = checkDecision(form, { hasProof: !!(await proofFor(tx, review.id)), appeal: !!appeal, product });
    if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
    // Turning an appeal down keeps the first decision, so a review that needed one change can still be changed.
    const first = appeal ? (await decisionsOf(tx, review.id)).find((x) => x.id === appeal.decisionId) : undefined;
    const d = first && checked.value.action === 'reject' ? { ...checked.value, action: first.action, reason: first.reason as DecisionReason | null } : checked.value;
    const status = d.action === 'publish' ? 'published' : d.action === 'fix' ? 'needs_info' : d.action === 'remove' ? 'removed' : 'rejected';
    const shown = d.proof === 'invoice' || d.proof === 'screenshot' ? d.proof : null;

    await repo.updateReview(tx, review.id, {
      status,
      ...(shown ? { verificationLevel: 3, proofMethod: shown, trustWeight: trustWeight(3) } : {}),
      ...(status === 'published' ? { publishedAt: now, publicNote: null } : {}),
      updatedAt: now,
    });
    await repo.recordStatus(tx, { reviewId: review.id, from: review.status, to: status, actorId: who.id, actorKind: 'staff', reasonCode: d.reason }, now);
    const decisionId = uuidv7(now.getTime());
    await tx.insert(reviewDecisions).values({
      id: decisionId,
      publicId: randomId(8),
      reviewId: review.id,
      appealId: appeal?.id ?? null,
      action: d.action,
      reason: d.reason,
      note: d.note,
      teamNote: d.teamNote,
      proof: d.proof,
      decidedBy: who.id,
      decidedAt: now,
      replyBy: replyBy(d, now),
    });
    if (appeal) await tx.update(reviewAppeals).set({ outcome: d.action === 'publish' ? 'accepted' : 'upheld' }).where(eq(reviewAppeals.id, appeal.id));
    await tx.delete(reviewQueue).where(eq(reviewQueue.reviewId, review.id));
    const files = await dropProofOf(tx, review.id, now);
    await audit(
      tx,
      { actorId: who.id, actorKind: 'staff', action: 'review.decided', target: `review:${review.id}`, detail: { action: d.action, reason: d.reason, proof: d.proof, appeal: !!appeal, filesDeleted: files } },
      now,
    );
    if (status === 'published') await emit(tx, appeal ? 'review.status_changed' : 'review.published', { reviewId: review.id, listingId: review.listingId }, now);
    await emit(tx, 'review.decided', { decisionId }, now);
    return { kind: 'done', action: d.action };
  });
}

/** The in-app line for a decision, beside its email. Publishing has its own (C02's), so it has none here. */
function decisionNote(action: DecisionAction, reason: string | null, appeal: boolean, product: string): ((publicId: string) => { text: string; href: string }) | null {
  const fix = (publicId: string) => `/account/reviews/${publicId}/fix`;
  if (appeal) return () => ({ text: `We decided your appeal on the ${product} review.`, href: '/account/reviews' });
  if (action === 'publish') return null;
  if (action === 'reject') return () => ({ text: `We can’t publish your review of ${product}.`, href: '/account/reviews' });
  if (action === 'remove') return () => ({ text: `We removed your review of ${product}.`, href: '/account/reviews' });
  if (reason === 'no_proof') return (id) => ({ text: `Show us you use ${product}: add proof to your review.`, href: fix(id) });
  return (id) => ({ text: `One thing to fix in your ${product} review.`, href: fix(id) });
}

/** The email a decision sends, or null when publishing says it all (C02). */
function decisionEmail(
  d: { action: DecisionAction; reason: string | null; note: string; ref: string; replyBy: Date | null },
  r: { review: ReviewRow; product: string; productSlug: string; firstName: string; proofAccepted: boolean; appeal?: AppealRow },
): EmailDraft | null {
  const base = { firstName: r.firstName, product: r.product };
  const refs = { reviewId: reviewRef(r.review.publicId), decisionId: d.ref };
  const fixPath = `/account/reviews/${r.review.publicId}/fix`;
  const appealPath = `/appeals/new?d=${d.ref}`;
  const moderatorNote = d.note || undefined;
  if (r.appeal) {
    return {
      key: 'C21',
      values: {
        ...base,
        outcome: d.action === 'publish' ? 'overturned' : 'upheld',
        explanation: d.note,
        reviewPath: `/products/${r.productSlug}/reviews#r-${r.review.publicId}`,
        fix: d.action === 'fix' ? { path: fixPath, due: emailDate(d.replyBy!) } : undefined,
        appealId: appealRef(r.appeal.publicId),
      },
    };
  }
  if (d.action === 'publish') return null;
  const reasonText = REVIEW_REASON_TEXT[d.reason as DecisionReason];
  if (d.action === 'reject') return { key: 'C07', values: { ...base, ...refs, reasonText, moderatorNote, appealPath } };
  if (d.action === 'remove') return { key: 'C19', values: { ...base, ...refs, reasonText, moderatorNote, publicNote: r.review.publicNote ?? '', appealPath } };
  const due = emailDate(d.replyBy!);
  if (d.reason === 'no_proof') return { key: 'C03', values: { ...base, ...refs, moderatorNote, due, proofPath: fixPath } };
  return { key: 'C06', values: { ...base, ...refs, reasonText, moderatorNote, proofAccepted: r.proofAccepted, due, fixPath, appealPath } };
}

/** What the reviewer would get, shown before it is sent. Null when the form isn't ready or no email needs a look. */
export async function previewDecision(deps: Deps, held: HeldReview, form: DecisionForm, listing: { name: string; slug: string }): Promise<{ errors: FieldError[]; email: { subject: string; text: string } | null }> {
  const checked = checkDecision(form, { hasProof: !!held.proof, appeal: !!held.appeal, product: listing.name });
  if (!checked.ok) return { errors: checked.errors, email: null };
  const d = checked.value;
  const to = await recipientOf(deps, held.review.authorId);
  const draft = decisionEmail(
    { ...d, ref: 'D-XXXXXXXX', replyBy: replyBy(d, deps.now()) },
    { review: held.review, product: listing.name, productSlug: listing.slug, firstName: to?.firstName ?? 'there', proofAccepted: !!d.proof && d.proof !== 'no', appeal: held.appeal },
  );
  return { errors: [], email: draft ? previewEmail(deps, draft) : null };
}

// ---- The reviewer answers --------------------------------------------------------------------------

export interface DecisionView {
  ref: string;
  action: DecisionAction;
  reason: string | null;
  reasonText: string;
  note: string;
  replyBy: Date | null;
  canAppeal: boolean;
  appeal: { ref: string; dueAt: Date; decided: boolean } | null;
}

/** The newest decision about a review, as its writer sees it. The team's own note is never part of it. */
export async function decisionFor(deps: Pick<Deps, 'db' | 'now'>, review: ReviewRow): Promise<DecisionView | null> {
  const [[d], appeal] = await Promise.all([decisionsOf(deps.db, review.id), appealOf(deps.db, review.id)]);
  if (!d) return null;
  const inTime = deps.now().getTime() - d.decidedAt.getTime() <= DESK.appealDays * DAY;
  return {
    ref: decisionRef(d.publicId),
    action: d.action,
    reason: d.reason,
    reasonText: d.reason === ORDER_REASON ? ORDER_REASON_TEXT : d.reason ? REVIEW_REASON_TEXT[d.reason as DecisionReason] : '',
    note: d.note,
    replyBy: d.replyBy,
    // A court or government order isn't a moderator's to undo: the Grievance Officer hears those.
    canAppeal: !appeal && inTime && (review.status === 'rejected' || review.status === 'needs_info' || review.status === 'removed') && d.action !== 'publish' && d.reason !== ORDER_REASON,
    appeal: appeal ? { ref: appealRef(appeal.publicId), dueAt: appeal.dueAt, decided: appeal.outcome !== null } : null,
  };
}

/** The review behind a decision reference, for its writer only. */
export async function reviewByDecision(db: Db, authorId: string, ref: string): Promise<ReviewRow | undefined> {
  const id = /^D-([0-9a-z]{8})$/i.exec(ref)?.[1]?.toLowerCase();
  if (!id) return undefined;
  const [d] = await db.select({ reviewId: reviewDecisions.reviewId }).from(reviewDecisions).where(eq(reviewDecisions.publicId, id)).limit(1);
  const review = d ? await repo.findById(db, d.reviewId) : undefined;
  return review?.authorId === authorId ? review : undefined;
}

/** The request was answered, by a fix or an appeal: its clock stops. */
export async function stopClock(tx: Db, reviewId: string): Promise<void> {
  await tx.update(reviewDecisions).set({ replyBy: null }).where(eq(reviewDecisions.reviewId, reviewId));
}

const APPEALS_PER_DAY = 5;

export type AppealResult = { kind: 'ok' } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'closed' } | { kind: 'too_many'; retryAfterSec: number };

/** One appeal per review. It goes to a senior who did not make the first decision (section 27). */
export async function fileAppeal(deps: Deps, review: ReviewRow, text: string): Promise<AppealResult> {
  const now = deps.now();
  const view = await decisionFor(deps, review);
  if (!view?.canAppeal) return { kind: 'closed' };
  const body = tidyText(text);
  const errors = checkAppeal(body);
  if (errors.length) return { kind: 'invalid', errors };
  const limit = await hitLimit(deps.db, `appeal:${review.authorId}`, APPEALS_PER_DAY, 86_400, now);
  if (!limit.ok) return { kind: 'too_many', retryAfterSec: limit.retryAfterSec };
  return deps.db.transaction(async (tx): Promise<AppealResult> => {
    const [d] = await decisionsOf(tx, review.id);
    const id = uuidv7(now.getTime());
    const dueAt = reportDueAt(now, 'standard');
    const [added] = await tx
      .insert(reviewAppeals)
      .values({ id, publicId: randomId(8), reviewId: review.id, decisionId: d!.id, body, dueAt, createdAt: now })
      .onConflictDoNothing({ target: reviewAppeals.reviewId })
      .returning({ id: reviewAppeals.id });
    if (!added) return { kind: 'closed' };
    await repo.updateReview(tx, review.id, { status: 'in_review', updatedAt: now });
    await repo.recordStatus(tx, { reviewId: review.id, from: review.status, to: 'in_review', actorId: review.authorId, actorKind: 'user', reasonCode: 'appeal' }, now);
    await stopClock(tx, review.id);
    await closeOpenEdit(tx, review.id, now);
    await tx.insert(reviewQueue).values({ reviewId: review.id, kind: 'appeal', senior: true, dueAt, createdAt: now, notFor: d!.decidedBy });
    await attachProof(tx, { authorId: review.authorId, listingId: review.listingId, reviewId: review.id });
    await audit(tx, { actorId: review.authorId, actorKind: 'user', action: 'review.appealed', target: `review:${review.id}` }, now);
    await emit(tx, 'review.appealed', { appealId: id }, now);
    return { kind: 'ok' };
  });
}

/** Requests nobody answered in time: the review is withdrawn, so its writer can start a new one. */
export async function closeUnanswered(deps: Deps): Promise<number> {
  const now = deps.now();
  const late = await deps.db
    .select({ id: reviews.id, reason: reviewDecisions.reason, wasLive: sql<boolean>`${reviews.publishedAt} is not null` })
    .from(reviewDecisions)
    .innerJoin(reviews, eq(reviews.id, reviewDecisions.reviewId))
    .where(and(lt(reviewDecisions.replyBy, now), eq(reviews.status, 'needs_info')))
    .limit(200);
  for (const r of late) {
    await deps.db.transaction(async (tx) => {
      await repo.updateReview(tx, r.id, { status: 'withdrawn', updatedAt: now });
      await repo.recordStatus(tx, { reviewId: r.id, from: 'needs_info', to: 'withdrawn', actorId: null, actorKind: 'system', reasonCode: 'no_answer' }, now);
      await stopClock(tx, r.id);
      await emit(tx, 'review.unanswered', { reviewId: r.id, reason: r.reason, wasLive: r.wasLive }, now);
    });
  }
  return late.length;
}

/** Three days before the 14 days to add proof end, one reminder (C04). */
export async function remindProof(deps: Deps): Promise<number> {
  const now = deps.now();
  const soon = new Date(now.getTime() + 3 * DAY);
  const due = await deps.db
    .select({ id: reviewDecisions.id })
    .from(reviewDecisions)
    .innerJoin(reviews, eq(reviews.id, reviewDecisions.reviewId))
    .where(and(eq(reviewDecisions.reason, 'no_proof'), isNull(reviewDecisions.remindedAt), gte(reviewDecisions.replyBy, now), lt(reviewDecisions.replyBy, soon), eq(reviews.status, 'needs_info')))
    .limit(200);
  for (const d of due) {
    await deps.db.transaction(async (tx) => {
      const [marked] = await tx.update(reviewDecisions).set({ remindedAt: now }).where(and(eq(reviewDecisions.id, d.id), isNull(reviewDecisions.remindedAt))).returning({ id: reviewDecisions.id });
      if (marked) await emit(tx, 'review.proof_reminder', { decisionId: d.id }, now);
    });
  }
  return due.length;
}

/** Emails about decisions and appeals (group C). */
export const moderationHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.decided': async (deps, p) => {
    const [d] = await deps.db.select().from(reviewDecisions).where(eq(reviewDecisions.id, String(p.decisionId))).limit(1);
    const review = d ? await repo.findById(deps.db, d.reviewId) : undefined;
    if (!d || !review) return;
    const [to, listing, appeal] = await Promise.all([recipientOf(deps, review.authorId), listingById(deps.db, review.listingId), d.appealId ? appealOf(deps.db, review.id) : undefined]);
    if (!listing) return;
    const said = decisionNote(d.action, d.reason, !!appeal, listing.name);
    if (said) await notify(deps.db, review.authorId, { key: `decision:${d.id}`, kind: 'reviews', ...said(review.publicId) }, deps.now());
    if (!to) return;
    const draft = decisionEmail(
      { ...d, ref: decisionRef(d.publicId) },
      { review, product: listing.name, productSlug: listing.slug, firstName: to.firstName, proofAccepted: !!d.proof && d.proof !== 'no', appeal },
    );
    if (draft) await sendDraft(deps, to.email, draft);
  },

  'review.appealed': async (deps, p) => {
    const [a] = await deps.db.select().from(reviewAppeals).where(eq(reviewAppeals.id, String(p.appealId))).limit(1);
    const review = a ? await repo.findById(deps.db, a.reviewId) : undefined;
    if (!a || !review) return;
    const [to, listing] = await Promise.all([recipientOf(deps, review.authorId), listingById(deps.db, review.listingId)]);
    if (!to || !listing) return;
    await sendEmail(deps, to.email, 'C20', { firstName: to.firstName, product: listing.name, appealId: appealRef(a.publicId), due: emailDate(a.dueAt), reviewId: reviewRef(review.publicId) });
  },

  'review.proof_reminder': async (deps, p) => {
    const [d] = await deps.db.select().from(reviewDecisions).where(eq(reviewDecisions.id, String(p.decisionId))).limit(1);
    const review = d ? await repo.findById(deps.db, d.reviewId) : undefined;
    // Proof sent, or the review closed, since the reminder was queued: nothing to remind.
    if (!d?.replyBy || !review || review.status !== 'needs_info') return;
    const [to, listing] = await Promise.all([recipientOf(deps, review.authorId), listingById(deps.db, review.listingId)]);
    if (!to || !listing) return;
    await sendEmail(deps, to.email, 'C04', { firstName: to.firstName, product: listing.name, due: emailDate(d.replyBy), proofPath: `/account/reviews/${review.publicId}/fix`, reviewId: reviewRef(review.publicId) });
  },

  'review.unanswered': async (deps, p) => {
    const review = await repo.findById(deps.db, String(p.reviewId));
    if (!review) return;
    const [to, listing] = await Promise.all([recipientOf(deps, review.authorId), listingById(deps.db, review.listingId)]);
    if (!listing) return;
    const text = `Your review of ${listing.name} ${p.wasLive === true ? 'won’t come back' : 'wasn’t published'}: we didn’t hear back in time.`;
    await notify(deps.db, review.authorId, { key: `unanswered:${review.id}:${String(p.decisionId ?? p.reason)}`, kind: 'reviews', text, href: '/account/reviews' }, deps.now());
    if (!to) return;
    await sendEmail(deps, to.email, 'C05', {
      firstName: to.firstName,
      product: listing.name,
      asked: p.reason === 'no_proof' ? 'proof' : 'change',
      wasLive: p.wasLive === true,
      writePath: `/products/${listing.slug}/write`,
      reviewId: reviewRef(review.publicId),
    });
  },
};
