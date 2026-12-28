/**
 * Reports on published reviews, decided by a person (section 26): the queue, one review's case, and the decision.
 * A case is a review with open reports, however many. A business's report is a removal request: only seniors see it,
 * and nothing but hiding can be decided until its reviewer has answered or their 7 days have passed.
 */
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit } from '../../platform/store';
import { addWorkingDays } from '../../platform/zone';
import { REVIEW_REASON_TEXT } from '../../views/email/templates';
import { emailDate, previewEmail, sendDraft, type EmailDraft } from '../../views/email/send';
import { listingById } from '../catalog';
import { recipientOf } from '../identity';
import {
  checkAnswer, checkReportDecision, decisionRef, DESK, publicNote, REMOVE_REASONS, REQUEST, type ReportDecisionForm, type ReportOutcome, reportRef, requestRef, reviewRef,
  type ValidReportDecision,
} from './domain';
import type { Decider } from './moderation';
import { closeOpenEdit } from './edits';
import { dropProofOf, proofFor, readProof } from './proofs';
import { formatDate, publicDate, tidyText } from '../../platform/text';
import * as repo from './repo';
import type { ReportRow, ReviewRow } from './repo';
import { attachProof } from './proofs';
import { type ReportReason, requestPauses, reviewDecisions, reviewReports, reviews } from './tables';

const DAY = 86_400_000;

/** The reasons that may put privacy or safety at risk: a review reported for one can be hidden before it is decided. */
const HIDE_FIRST: readonly ReportReason[] = ['personal_data', 'abuse', 'extortion'];

export type ReportShow = 'all' | 'urgent' | 'late' | 'business';

export interface ReportCaseRow {
  publicId: string;
  listingId: string;
  status: ReviewRow['status'];
  dueAt: Date;
  reports: number;
  reason: ReportReason;
  business: boolean;
  urgent: boolean;
  /** A removal request's reviewer can still answer until then. */
  waitingUntil: Date | null;
  answered: boolean;
}

const due = sql<Date>`min(${reviewReports.dueAt})`.mapWith(reviewReports.dueAt);
const business = sql<boolean>`bool_or(${reviewReports.reporterKind} = 'vendor')`;
const urgent = sql<boolean>`bool_or(${reviewReports.priority} = 'urgent')`;
const waiting = sql<Date | null>`max(${reviewReports.respondBy}) filter (where ${reviewReports.reporterKind} = 'vendor' and ${reviewReports.answeredAt} is null)`.mapWith(reviewReports.respondBy);
const answered = sql<boolean>`bool_or(${reviewReports.answeredAt} is not null)`;
const firstReason = sql<ReportReason>`(array_agg(${reviewReports.reason} order by ${reviewReports.createdAt}))[1]`;

/** Open reports on reviews that are still up, or hidden while a person checks. */
const openOnShown = and(eq(reviewReports.status, 'open'), inArray(reviews.status, ['published', 'flagged']));

/** Moderators never see removal requests: a senior outside sales decides those (section 26). */
const visibleTo = (who: Decider) => (who.senior ? undefined : sql`not bool_or(${reviewReports.reporterKind} = 'vendor')`);

function showing(show: ReportShow, who: Decider, now: Date) {
  if (show === 'urgent') return urgent;
  if (show === 'late') return sql`min(${reviewReports.dueAt}) < ${now.toISOString()}`;
  if (show === 'business' && who.senior) return business;
  return undefined;
}

export async function reportCases(db: Db, who: Decider, show: ReportShow, now: Date, limit = 50): Promise<ReportCaseRow[]> {
  const rows = await db
    .select({ publicId: reviews.publicId, listingId: reviews.listingId, status: reviews.status, dueAt: due, reports: count(), reason: firstReason, business, urgent, waitingUntil: waiting, answered })
    .from(reviewReports)
    .innerJoin(reviews, eq(reviews.id, reviewReports.reviewId))
    .where(openOnShown)
    .groupBy(reviewReports.reviewId, reviews.publicId, reviews.listingId, reviews.status)
    .having(and(visibleTo(who), showing(show, who, now)))
    // Anything that may put privacy or safety at risk and is still showing comes first, then the earliest deadline.
    .orderBy(sql`(bool_or(${reviewReports.priority} = 'urgent') and ${reviews.status} = 'published') desc`, asc(due), asc(reviewReports.reviewId))
    .limit(limit);
  return rows.map((r) => ({ ...r, waitingUntil: r.waitingUntil && r.waitingUntil > now ? r.waitingUntil : null }));
}

export interface ReportCounts {
  open: number;
  late: number;
  urgent: number;
  business: number;
  waiting: number;
  oldest: Date | null;
}

export async function reportCounts(db: Db, who: Decider, now: Date): Promise<ReportCounts> {
  const cases = db
    .select({
      due: due.as('due'),
      created: sql<Date>`min(${reviewReports.createdAt})`.as('created'),
      business: business.as('business'),
      urgent: urgent.as('urgent'),
      waiting: waiting.as('waiting'),
    })
    .from(reviewReports)
    .innerJoin(reviews, eq(reviews.id, reviewReports.reviewId))
    .where(openOnShown)
    .groupBy(reviewReports.reviewId)
    .having(visibleTo(who))
    .as('cases');
  const at = now.toISOString();
  const [r] = await db
    .select({
      open: count(),
      late: sql<number>`count(*) filter (where ${cases.due} < ${at})`.mapWith(Number),
      urgent: sql<number>`count(*) filter (where ${cases.urgent})`.mapWith(Number),
      business: sql<number>`count(*) filter (where ${cases.business})`.mapWith(Number),
      waiting: sql<number>`count(*) filter (where ${cases.waiting} > ${at})`.mapWith(Number),
      oldest: sql<Date | null>`min(${cases.created})`.mapWith(reviewReports.createdAt),
    })
    .from(cases);
  return r ?? { open: 0, late: 0, urgent: 0, business: 0, waiting: 0, oldest: null };
}

// ---- One case --------------------------------------------------------------------------------------

export interface ReportCase {
  review: ReviewRow;
  /** Oldest first. */
  reports: ReportRow[];
  dueAt: Date;
  business: boolean;
  waitingUntil: Date | null;
  canHide: boolean;
  proof: Awaited<ReturnType<typeof proofFor>>;
}

const openReportsOf = (db: Db, reviewId: string) =>
  db.select().from(reviewReports).where(and(eq(reviewReports.reviewId, reviewId), eq(reviewReports.status, 'open'))).orderBy(asc(reviewReports.createdAt));

function caseOf(review: ReviewRow, reports: ReportRow[], proof: ReportCase['proof'], now: Date): ReportCase {
  const asks = reports.filter((r) => r.reporterKind === 'vendor');
  const pending = asks.filter((r) => !r.answeredAt && r.respondBy && r.respondBy > now).map((r) => r.respondBy!.getTime());
  return {
    review,
    reports,
    dueAt: new Date(Math.min(...reports.map((r) => r.dueAt.getTime()))),
    business: asks.length > 0,
    waitingUntil: pending.length ? new Date(Math.max(...pending)) : null,
    canHide: review.status === 'published' && reports.some((r) => HIDE_FIRST.includes(r.reason)),
    proof,
  };
}

/** A review with open reports, for someone allowed to decide it; null when there is nothing left to decide. */
export async function reportCase(deps: Pick<Deps, 'db' | 'now'>, who: Decider, publicId: string): Promise<ReportCase | null> {
  const review = await repo.findByPublicId(deps.db, publicId);
  if (!review || (review.status !== 'published' && review.status !== 'flagged')) return null;
  const [reports, proof] = await Promise.all([openReportsOf(deps.db, review.id), proofFor(deps.db, review.id)]);
  if (!reports.length) return null;
  const found = caseOf(review, reports, proof, deps.now());
  return found.business && !who.senior ? null : found;
}

/** A proof file the reviewer sent with their answer. Every opening is written to the audit log. */
export async function openCaseProof(deps: Deps, who: Decider, publicId: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string } | null> {
  const found = await reportCase(deps, who, publicId);
  if (!found?.proof) return null;
  const bytes = await readProof(deps, found.proof);
  if (!bytes) return null;
  await deps.db.transaction((tx) => audit(tx, { actorId: who.id, actorKind: 'staff', action: 'proof.opened', target: `review:${found.review.id}` }, deps.now()));
  return { bytes, contentType: found.proof.contentType };
}

// ---- Deciding --------------------------------------------------------------------------------------

export type ReportDecideResult = { kind: 'done'; outcome: ReportOutcome } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'gone' };

const STATUS_AFTER = { keep: 'published', hide: 'flagged', change: 'needs_info', remove: 'removed' } as const;
const REPORT_STATUS = { keep: 'dismissed', change: 'upheld', remove: 'upheld' } as const;

/**
 * Decides every open report on a review at once. The reports, the review's new status, its decision record and the end
 * of any proof file are one transaction, and the reports are locked first: two people deciding at once can't both win.
 */
export async function decideReport(deps: Deps, who: Decider, publicId: string, form: ReportDecisionForm, product: string): Promise<ReportDecideResult> {
  const now = deps.now();
  const review = await repo.findByPublicId(deps.db, publicId);
  if (!review) return { kind: 'gone' };
  return deps.db.transaction(async (tx): Promise<ReportDecideResult> => {
    const reports = await tx
      .select()
      .from(reviewReports)
      .where(and(eq(reviewReports.reviewId, review.id), eq(reviewReports.status, 'open')))
      .orderBy(asc(reviewReports.createdAt))
      .for('update');
    const [fresh] = await tx.select().from(reviews).where(eq(reviews.id, review.id)).for('update');
    if (!reports.length || !fresh || (fresh.status !== 'published' && fresh.status !== 'flagged')) return { kind: 'gone' };
    const found = caseOf(fresh, reports, undefined, now);
    if (found.business && !who.senior) return { kind: 'gone' };
    const checked = checkReportDecision(form, { canHide: found.canHide, waitingUntil: found.waitingUntil ? formatDate(found.waitingUntil) : null });
    if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
    const d = checked.value;
    const status = STATUS_AFTER[d.outcome];
    const note = d.outcome === 'remove' ? publicNote(d.reason as (typeof REMOVE_REASONS)[number], product, publicDate(now)) : null;

    if (status !== fresh.status) {
      await repo.updateReview(tx, fresh.id, { status, publicNote: note, updatedAt: now });
      if (status !== 'published') await closeOpenEdit(tx, fresh.id, now);
      await repo.recordStatus(tx, { reviewId: fresh.id, from: fresh.status, to: status, actorId: who.id, actorKind: 'staff', reasonCode: d.reason ?? `report_${d.outcome}` }, now);
      await emit(tx, 'review.status_changed', { reviewId: fresh.id, listingId: fresh.listingId }, now);
    }
    await audit(
      tx,
      { actorId: who.id, actorKind: 'staff', action: 'report.decided', target: `review:${fresh.id}`, detail: { outcome: d.outcome, reason: d.reason, reports: reports.length, teamNote: d.teamNote || undefined } },
      now,
    );

    if (d.outcome === 'hide') {
      // Hidden, the harm has stopped; a careful look within 3 working days, as the reviewer's email says.
      const later = addWorkingDays(now, 3);
      await tx.update(reviewReports).set({ dueAt: sql`greatest(${reviewReports.dueAt}, ${later.toISOString()}::timestamptz)` }).where(inArray(reviewReports.id, reports.map((r) => r.id)));
      await emit(tx, 'report.hidden', { reviewId: fresh.id, part: d.note }, now);
      return { kind: 'done', outcome: 'hide' };
    }

    let decisionId: string | null = null;
    if (d.outcome === 'change' || d.outcome === 'remove') {
      decisionId = uuidv7(now.getTime());
      await tx.insert(reviewDecisions).values({
        id: decisionId,
        publicId: randomId(8),
        reviewId: fresh.id,
        action: d.outcome === 'change' ? 'fix' : 'remove',
        reason: d.reason,
        note: d.note,
        teamNote: d.teamNote,
        decidedBy: who.id,
        decidedAt: now,
        replyBy: d.outcome === 'change' ? new Date(now.getTime() + DESK.fixDays * DAY) : null,
      });
    }
    await tx
      .update(reviewReports)
      .set({ status: REPORT_STATUS[d.outcome], decidedAt: now, decidedBy: who.id, note: d.note })
      .where(inArray(reviewReports.id, reports.map((r) => r.id)));
    const files = await dropProofOf(tx, fresh.id, now);
    if (files) await audit(tx, { actorId: who.id, actorKind: 'staff', action: 'proof.deleted', target: `review:${fresh.id}`, detail: { files } }, now);
    if (d.outcome === 'keep' && found.business) await pauseIfTooMany(tx, fresh.listingId, reports.find((r) => r.reporterKind === 'vendor')!.reporterId, now);
    await emit(
      tx,
      'report.decided',
      { reviewId: fresh.id, outcome: d.outcome, decisionId, reportIds: reports.map((r) => r.id), wasHidden: fresh.status === 'flagged', business: found.business },
      now,
    );
    return { kind: 'done', outcome: d.outcome };
  });
}

// ---- Who hears what --------------------------------------------------------------------------------

interface Told {
  review: ReviewRow;
  product: string;
  slug: string;
  reviewer: string;
  decisionRef: string | null;
  replyBy: Date | null;
}

const reviewPath = (slug: string, publicId: string) => `/products/${slug}/reviews#r-${publicId}`;

/** What the writer of the review gets, or null when they never knew about the reports and nothing changed for them. */
function toReviewer(d: Pick<ValidReportDecision, 'outcome' | 'reason' | 'note'>, t: Told, o: { told: boolean; requestId?: string }): EmailDraft | null {
  const base = { firstName: t.reviewer, product: t.product, reviewId: reviewRef(t.review.publicId) };
  if (d.outcome === 'hide') return { key: 'C14', values: { ...base, part: d.note } };
  if (d.outcome === 'keep') return o.told ? { key: 'C15', values: { ...base, reviewPath: reviewPath(t.slug, t.review.publicId), requestId: o.requestId } } : null;
  const ref = t.decisionRef ?? 'D-XXXXXXXX';
  const reasonText = REVIEW_REASON_TEXT[d.reason!];
  const appealPath = `/appeals/new?d=${ref}`;
  if (d.outcome === 'change') {
    return {
      key: 'C16',
      values: { ...base, reasonText, moderatorNote: d.note, due: emailDate(t.replyBy ?? new Date()), editPath: `/account/reviews/${t.review.publicId}/fix`, appealPath, decisionId: ref },
    };
  }
  return { key: 'C19', values: { ...base, reasonText, moderatorNote: d.note, publicNote: t.review.publicNote ?? '', appealPath, decisionId: ref } };
}

const ACTED = {
  change: 'Hid the review until its writer changes the part that breaks our guidelines.',
  remove: 'Removed the review. A public note on the page says why.',
} as const;

/** What the person who reported gets: D02 or D03 for a reader, G06 for the business. */
function toReporter(d: Pick<ValidReportDecision, 'outcome' | 'note'>, report: ReportRow, firstName: string, product: string): EmailDraft | null {
  if (d.outcome === 'hide') return null;
  if (report.reporterKind === 'vendor') {
    const outcome = d.outcome === 'keep' ? 'kept' : d.outcome === 'change' ? 'edit' : 'removed';
    return { key: 'G06', values: { firstName, product, requestId: requestRef(report.id), outcome, reasons: d.note } };
  }
  if (d.outcome === 'keep') return { key: 'D03', values: { firstName, product, reportId: reportRef(report.id), why: d.note } };
  return { key: 'D02', values: { firstName, product, reportId: reportRef(report.id), action: ACTED[d.outcome] } };
}

/** The emails a decision would send, shown before it is made. Nothing is sent and nothing changes. */
export async function previewReportDecision(
  deps: Deps,
  found: ReportCase,
  form: ReportDecisionForm,
  listing: { name: string; slug: string },
): Promise<{ errors: FieldError[]; emails: { to: string; subject: string; text: string }[] }> {
  const checked = checkReportDecision(form, { canHide: found.canHide, waitingUntil: found.waitingUntil ? formatDate(found.waitingUntil) : null });
  if (!checked.ok) return { errors: checked.errors, emails: [] };
  const d = checked.value;
  const now = deps.now();
  const writer = await recipientOf(deps, found.review.authorId);
  const review = d.outcome === 'remove' ? { ...found.review, publicNote: publicNote(d.reason as (typeof REMOVE_REASONS)[number], listing.name, publicDate(now)) } : found.review;
  const told: Told = { review, product: listing.name, slug: listing.slug, reviewer: writer?.firstName ?? 'there', decisionRef: null, replyBy: new Date(now.getTime() + DESK.fixDays * DAY) };
  const emails: { to: string; subject: string; text: string }[] = [];
  const first = found.reports[0]!;
  const forReporter = toReporter(d, first, 'there', listing.name);
  if (forReporter) emails.push({ to: found.reports.length > 1 ? `Each of the ${found.reports.length} who reported it` : first.reporterKind === 'vendor' ? 'The business' : 'The person who reported it', ...previewEmail(deps, forReporter) });
  const forWriter = toReviewer(d, told, { told: found.business || found.review.status === 'flagged', requestId: found.business ? requestRef(found.reports.find((r) => r.reporterKind === 'vendor')!.id) : undefined });
  if (forWriter) emails.push({ to: 'The reviewer', ...previewEmail(deps, forWriter) });
  return { errors: [], emails };
}

/** For each decision, who gets an email and its subject: shown beside the choices before anything is decided. */
export function whoHears(deps: Pick<Deps, 'config'>, found: ReportCase, listing: { name: string; slug: string }): Record<ReportOutcome, { to: string; subject: string }[]> {
  const told: Told = { review: { ...found.review, publicNote: '' }, product: listing.name, slug: listing.slug, reviewer: 'there', decisionRef: null, replyBy: new Date() };
  const first = found.reports[0]!;
  const request = found.reports.find((r) => r.reporterKind === 'vendor');
  const reporterLabel = found.business ? 'To the business' : found.reports.length > 1 ? `To the ${found.reports.length} who reported it` : 'To the person who reported it';
  const out = {} as Record<ReportOutcome, { to: string; subject: string }[]>;
  for (const outcome of ['keep', 'hide', 'change', 'remove'] as const) {
    const d = { outcome, reason: outcome === 'change' ? ('personal_info' as const) : outcome === 'remove' ? ('fake' as const) : null, note: 'x' };
    const lines: { to: string; subject: string }[] = [];
    const a = toReporter(d, request ?? first, 'there', listing.name);
    lines.push({ to: reporterLabel, subject: a ? previewEmail(deps, a).subject : 'Nothing yet. They hear when you decide.' });
    const b = toReviewer(d, told, { told: found.business || found.review.status === 'flagged', requestId: request ? requestRef(request.id) : undefined });
    lines.push({ to: 'To the reviewer', subject: b ? previewEmail(deps, b).subject : 'Nothing. They never knew about the report.' });
    out[outcome] = lines;
  }
  return out;
}

async function context(deps: Deps, reviewId: string): Promise<{ review: ReviewRow; listing: { name: string; slug: string }; reviewer: { email: string; firstName: string } | null } | null> {
  const review = await repo.findById(deps.db, reviewId);
  const listing = review ? await listingById(deps.db, review.listingId) : undefined;
  if (!review || !listing) return null;
  return { review, listing, reviewer: (await recipientOf(deps, review.authorId)) ?? null };
}

/** Emails about decided reports (groups C, D and G). */
export const reportHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'requests.paused': async (deps, p) => {
    const [to, listing] = await Promise.all([recipientOf(deps, String(p.reporterId)), listingById(deps.db, String(p.listingId))]);
    if (to && listing) await sendDraft(deps, to.email, { key: 'G07', values: { firstName: to.firstName, business: listing.companyName, count: Number(p.count), until: emailDate(new Date(String(p.until))) } });
  },

  'report.hidden': async (deps, p) => {
    const c = await context(deps, String(p.reviewId));
    if (!c?.reviewer || c.review.status !== 'flagged') return;
    const draft = toReviewer({ outcome: 'hide', reason: null, note: String(p.part) }, { review: c.review, product: c.listing.name, slug: c.listing.slug, reviewer: c.reviewer.firstName, decisionRef: null, replyBy: null }, { told: true });
    if (draft) await sendDraft(deps, c.reviewer.email, draft);
  },

  'report.decided': async (deps, p) => {
    const c = await context(deps, String(p.reviewId));
    if (!c) return;
    const ids = (p.reportIds as unknown[]).map(String);
    const reports = await deps.db.select().from(reviewReports).where(inArray(reviewReports.id, ids));
    const outcome = p.outcome as Exclude<ReportOutcome, 'hide'>;
    const [decision] = p.decisionId ? await deps.db.select().from(reviewDecisions).where(eq(reviewDecisions.id, String(p.decisionId))).limit(1) : [];
    const d = { outcome, reason: (decision?.reason ?? null) as ValidReportDecision['reason'], note: reports[0]?.note ?? '' };
    for (const report of reports) {
      const to = await recipientOf(deps, report.reporterId);
      const draft = to ? toReporter(d, report, to.firstName, c.listing.name) : null;
      if (to && draft) await sendDraft(deps, to.email, draft);
    }
    if (!c.reviewer) return;
    const request = reports.find((r) => r.reporterKind === 'vendor');
    const draft = toReviewer(
      d,
      { review: c.review, product: c.listing.name, slug: c.listing.slug, reviewer: c.reviewer.firstName, decisionRef: decision ? decisionRef(decision.publicId) : null, replyBy: decision?.replyBy ?? null },
      { told: Boolean(p.business || p.wasHidden), requestId: request ? requestRef(request.id) : undefined },
    );
    if (draft) await sendDraft(deps, c.reviewer.email, draft);
  },
};

/** Reports still open on a review that has since gone, by its writer or a decision elsewhere: nothing is left to decide. */
export async function closeOrphanReports(deps: Pick<Deps, 'db' | 'now'>): Promise<number> {
  const gone = await deps.db
    .update(reviewReports)
    .set({ status: 'dismissed', decidedAt: deps.now(), note: 'The review is no longer on NaiView.' })
    .where(
      and(
        eq(reviewReports.status, 'open'),
        sql`exists (select 1 from ${reviews} where ${reviews.id} = ${reviewReports.reviewId} and ${reviews.status} not in ('published', 'flagged'))`,
      ),
    )
    .returning({ id: reviewReports.id });
  return gone.length;
}

// ---- Removal requests: the reviewer's answer, and the pause ----------------------------------------

/** The open removal request on one of this person's reviews that they can still answer. */
export async function requestToAnswer(deps: Pick<Deps, 'db' | 'now'>, review: ReviewRow): Promise<ReportRow | null> {
  if (!repo.isLive(review.status) && review.status !== 'flagged') return null;
  const asks = (await openReportsOf(deps.db, review.id)).filter((r) => r.reporterKind === 'vendor');
  const now = deps.now();
  return asks.find((r) => !r.answeredAt && r.respondBy && r.respondBy > now) ?? null;
}

export type AnswerResult = { kind: 'ok'; dueAt: Date } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'closed' };

/**
 * The reviewer's one answer: a note, a proof file they chose on the form, or both. It answers every open request on the
 * review, and the senior can decide at once instead of waiting for the 7 days to end.
 */
export async function answerRequest(deps: Deps, review: ReviewRow, text: string): Promise<AnswerResult> {
  const now = deps.now();
  const answer = tidyText(text);
  const errors = checkAnswer(answer);
  if (errors.length) return { kind: 'invalid', errors };
  return deps.db.transaction(async (tx): Promise<AnswerResult> => {
    const hasFile = await attachProof(tx, { authorId: review.authorId, listingId: review.listingId, reviewId: review.id });
    if (!answer && !hasFile) return { kind: 'invalid', errors: [{ field: 'answer', message: 'Add a note or a file. Or leave it: a senior moderator decides either way.' }] };
    const done = await tx
      .update(reviewReports)
      .set({ answer: answer || null, answeredAt: now })
      .where(and(eq(reviewReports.reviewId, review.id), eq(reviewReports.status, 'open'), eq(reviewReports.reporterKind, 'vendor'), sql`${reviewReports.answeredAt} is null`, sql`${reviewReports.respondBy} > ${now.toISOString()}`))
      .returning({ dueAt: reviewReports.dueAt });
    if (!done.length) throw new Closed();
    await audit(tx, { actorId: review.authorId, actorKind: 'user', action: 'request.answered', target: `review:${review.id}`, detail: { file: hasFile, note: answer.length > 0 } }, now);
    return { kind: 'ok', dueAt: new Date(Math.min(...done.map((r) => r.dueAt.getTime()))) };
  }).catch((e: unknown) => {
    // Answered in another tab, or the time ran out: undo the file too, by rolling back.
    if (e instanceof Closed) return { kind: 'closed' } as const;
    throw e;
  });
}

class Closed extends Error {}

/** Until when this listing's business can't file removal requests, if it can't now. */
export async function pausedUntil(db: Db, listingId: string, now: Date): Promise<Date | null> {
  const [p] = await db.select({ until: requestPauses.until }).from(requestPauses).where(eq(requestPauses.listingId, listingId)).limit(1);
  return p && p.until > now ? p.until : null;
}

/** More than 5 removal requests turned down in 30 days: new ones pause for 30 days (G07). */
async function pauseIfTooMany(tx: Db, listingId: string, reporterId: string, now: Date): Promise<void> {
  const since = new Date(now.getTime() - REQUEST.pauseDays * DAY);
  const [n] = await tx
    .select({ n: count() })
    .from(reviewReports)
    .where(and(eq(reviewReports.listingId, listingId), eq(reviewReports.reporterKind, 'vendor'), eq(reviewReports.status, 'dismissed'), sql`${reviewReports.decidedAt} >= ${since.toISOString()}`));
  if ((n?.n ?? 0) <= REQUEST.pauseAfter) return;
  const until = new Date(now.getTime() + REQUEST.pauseDays * DAY);
  const [set] = await tx
    .insert(requestPauses)
    .values({ listingId, until, createdAt: now })
    .onConflictDoUpdate({ target: requestPauses.listingId, set: { until, createdAt: now }, where: sql`${requestPauses.until} <= ${now.toISOString()}` })
    .returning({ until: requestPauses.until });
  if (set) await emit(tx, 'requests.paused', { listingId, reporterId, count: n!.n, until: until.toISOString() }, now);
}
