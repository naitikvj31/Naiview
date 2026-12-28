/** Asking, answering, marking the answer that helped, reports, and taking posts down, with the emails each sends (C26 to C28). */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { EDGE_TAG } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { type ListingRow, listingById, listingsByIds } from '../catalog';
import { emailStopPath, recipientOf } from '../identity';
import { liveReviewersOf } from '../reviews';
import { checkAnswer, checkQuestion, checkRemove, checkReport, postRef, QA, type QuestionForm, type RemoveForm, removeReasonLabel, removeReasonText, REMOVE_REASONS, REPORT_REASONS, standingLine } from './domain';
import * as repo from './repo';
import { answers, type PostKind, postReports, questions, type ReportReason } from './tables';

const DAY = 86_400_000;
const dayBefore = (now: Date) => new Date(now.getTime() - DAY);

/** The name kept posts show once their writer's account is erased, as kept reviews do. */
const FORMER_MEMBER = 'Former member';

export const questionPath = (slug: string, publicId: string) => `/products/${slug}/questions/${publicId}`;

export type AskResult = { kind: 'ok'; publicId: string } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'too_many' };

export async function ask(deps: Deps, a: { listing: ListingRow; authorId: string; authorName: string; form: QuestionForm }): Promise<AskResult> {
  const now = deps.now();
  const checked = checkQuestion(a.form);
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  if ((await repo.postedSince(deps.db, 'question', a.authorId, dayBefore(now))) >= QA.questionsPerDay) return { kind: 'too_many' };
  const row = { id: uuidv7(now.getTime()), publicId: randomId(8), listingId: a.listing.id, authorId: a.authorId, authorName: a.authorName, body: checked.value.body, details: checked.value.details, createdAt: now };
  await deps.db.transaction(async (tx) => {
    await tx.insert(questions).values(row);
    await audit(tx, { actorId: a.authorId, actorKind: 'user', action: 'community.asked', target: `question:${row.id}`, detail: { listingId: a.listing.id } }, now);
  });
  return { kind: 'ok', publicId: row.publicId };
}

export type AnswerResult = { kind: 'ok'; publicId: string } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'too_many' } | { kind: 'already' } | { kind: 'closed' };

/** `vendorId` is the listing's business when the writer answers for it. */
export async function answer(
  deps: Deps,
  a: { question: repo.QuestionRow; authorId: string; authorName: string; vendorId: string | null; body: string },
): Promise<AnswerResult> {
  const now = deps.now();
  if (a.question.status !== 'live' || a.question.authorId === a.authorId) return { kind: 'closed' };
  const checked = checkAnswer(a.body);
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  if (await repo.answerBy(deps.db, a.question.id, a.authorId)) return { kind: 'already' };
  if ((await repo.postedSince(deps.db, 'answer', a.authorId, dayBefore(now))) >= QA.answersPerDay) return { kind: 'too_many' };
  const row = { id: uuidv7(now.getTime()), publicId: randomId(8), questionId: a.question.id, authorId: a.authorId, authorName: a.authorName, vendorId: a.vendorId, body: checked.value, createdAt: now };
  return deps.db.transaction(async (tx): Promise<AnswerResult> => {
    // Two tabs sending at once: the second finds the first.
    const added = await tx.insert(answers).values(row).onConflictDoNothing().returning({ id: answers.id });
    if (!added.length) return { kind: 'already' };
    await audit(tx, { actorId: a.authorId, actorKind: 'user', action: 'community.answered', target: `answer:${row.id}`, detail: { questionId: a.question.id, forBusiness: a.vendorId !== null } }, now);
    await emit(tx, 'question.answered', { answerId: row.id }, now);
    return { kind: 'ok', publicId: row.publicId };
  });
}

/** The asker marks the answer that helped. Moving the mark is allowed; C27 goes only the first time an answer gets it. */
export async function accept(deps: Deps, q: repo.QuestionRow, askerId: string, answerPublicId: string): Promise<'ok' | 'same' | 'gone'> {
  const now = deps.now();
  if (q.authorId !== askerId || q.status !== 'live') return 'gone';
  const a = await repo.answerByPublicId(deps.db, answerPublicId);
  if (!a || a.questionId !== q.id || a.status !== 'live') return 'gone';
  if (q.acceptedAnswerId === a.id) return 'same';
  return deps.db.transaction(async (tx) => {
    const marked = await tx.update(questions).set({ acceptedAnswerId: a.id }).where(and(eq(questions.id, q.id), eq(questions.status, 'live'))).returning({ id: questions.id });
    if (!marked.length) return 'gone';
    const first = await tx.update(answers).set({ acceptedAt: now }).where(and(eq(answers.id, a.id), isNull(answers.acceptedAt))).returning({ id: answers.id });
    await audit(tx, { actorId: askerId, actorKind: 'user', action: 'community.accepted', target: `answer:${a.id}`, detail: { questionId: q.id } }, now);
    if (first.length) await emit(tx, 'answer.accepted', { answerId: a.id }, now);
    return 'ok';
  });
}

export type ReportResult = 'ok' | 'already' | 'own' | 'too_many' | { errors: FieldError[] };

export async function report(deps: Deps, kind: PostKind, post: { id: string; authorId: string }, reporterId: string, reason: string): Promise<ReportResult> {
  const now = deps.now();
  if (post.authorId === reporterId) return 'own';
  if (await repo.reportBy(deps.db, post.id, reporterId)) return 'already';
  const checked = checkReport(reason);
  if (!checked.ok) return { errors: checked.errors };
  if (!(await hitLimit(deps.db, `qa-report:${reporterId}`, QA.reportsPerDay, 86_400, now)).ok) return 'too_many';
  return deps.db.transaction(async (tx) => {
    const added = await tx
      .insert(postReports)
      .values({ id: uuidv7(now.getTime()), kind, postId: post.id, reporterId, reason: checked.value, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: postReports.id });
    if (!added.length) return 'already';
    await audit(tx, { actorId: reporterId, actorKind: 'user', action: 'community.reported', target: `${kind}:${post.id}`, detail: { reason: checked.value } }, now);
    return 'ok';
  });
}

// ---- The desk's "Questions and answers" page --------------------------------------------------------------------

export interface ReportedLine {
  kind: PostKind;
  publicId: string;
  ref: string;
  body: string;
  author: string;
  product: string;
  reports: number;
  reasons: ReportReason[];
  first: Date;
}

export async function reportedPosts(deps: Pick<Deps, 'db'>, limit = 100): Promise<ReportedLine[]> {
  const db = deps.db;
  const open = await repo.openReported(db, limit);
  if (!open.length) return [];
  const ids = open.map((o) => o.postId);
  const [qs, as, reasons] = await Promise.all([
    repo.questionsByIds(db, open.filter((o) => o.kind === 'question').map((o) => o.postId)),
    repo.answersByIds(db, open.filter((o) => o.kind === 'answer').map((o) => o.postId)),
    db.selectDistinct({ postId: postReports.postId, reason: postReports.reason }).from(postReports).where(and(inArray(postReports.postId, ids), eq(postReports.status, 'open'))),
  ]);
  const parents = await repo.questionsByIds(db, [...new Set(as.map((a) => a.questionId))]);
  const qById = new Map([...qs, ...parents].map((q) => [q.id, q]));
  const listings = new Map((await listingsByIds(db, [...new Set([...qById.values()].map((q) => q.listingId))])).map((l) => [l.id, l.name]));
  const aById = new Map(as.map((a) => [a.id, a]));
  return open.flatMap((o) => {
    const post = o.kind === 'question' ? qById.get(o.postId) : aById.get(o.postId);
    const q = o.kind === 'question' ? qById.get(o.postId) : qById.get(aById.get(o.postId)?.questionId ?? '');
    if (!post || !q) return [];
    const order = REPORT_REASONS.map(([k]) => k);
    return [{
      kind: o.kind,
      publicId: post.publicId,
      ref: postRef(o.kind, post.publicId),
      body: post.body,
      author: post.authorName,
      product: listings.get(q.listingId) ?? 'A removed listing',
      reports: o.reports,
      reasons: reasons.filter((r) => r.postId === o.postId).map((r) => r.reason).sort((a, b) => order.indexOf(a) - order.indexOf(b)),
      first: o.first,
    }];
  });
}

export const reportedCount = (deps: Pick<Deps, 'db'>) => repo.openReportedCount(deps.db);

export interface PostCase {
  kind: PostKind;
  ref: string;
  /** The question, or the answer's question. */
  question: repo.QuestionRow;
  answer: repo.AnswerRow | null;
  listing: ListingRow | null;
  reports: repo.PostReportRow[];
  /** For an answer: written for the listing's business. */
  fromBusiness: boolean;
}

export async function postCase(deps: Pick<Deps, 'db'>, kind: PostKind, publicId: string): Promise<PostCase | null> {
  const db = deps.db;
  const answerRow = kind === 'answer' ? await repo.answerByPublicId(db, publicId) : null;
  if (kind === 'answer' && !answerRow) return null;
  const question = answerRow ? (await repo.questionsByIds(db, [answerRow.questionId]))[0] : await repo.questionByPublicId(db, publicId);
  if (!question) return null;
  const [listing, reports] = await Promise.all([listingById(db, question.listingId), repo.reportsOn(db, answerRow?.id ?? question.id)]);
  return {
    kind,
    ref: postRef(kind, publicId),
    question,
    answer: answerRow ?? null,
    listing: listing ?? null,
    reports,
    fromBusiness: !!answerRow?.vendorId && answerRow.vendorId === listing?.vendorId,
  };
}

/** A moderator keeps the post: its open reports are dismissed. */
export async function keepPost(deps: Deps, staffId: string, c: PostCase): Promise<'kept' | 'gone'> {
  const now = deps.now();
  const postId = c.answer?.id ?? c.question.id;
  return deps.db.transaction(async (tx) => {
    const closed = await tx
      .update(postReports)
      .set({ status: 'dismissed', decidedAt: now, decidedBy: staffId })
      .where(and(eq(postReports.postId, postId), eq(postReports.status, 'open')))
      .returning({ id: postReports.id });
    if (!closed.length) return 'gone';
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'community.kept', target: `${c.kind}:${postId}`, detail: { reports: closed.length } }, now);
    return 'kept';
  });
}

export type RemoveResult = { kind: 'removed' } | { kind: 'gone' } | { kind: 'invalid'; errors: FieldError[] };

/** A moderator takes the post down with a reason its writer reads (C28). A question takes its answers with it. */
export async function removePost(deps: Deps, staffId: string, c: PostCase, form: RemoveForm): Promise<RemoveResult> {
  const now = deps.now();
  const checked = checkRemove(form);
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  const down = { status: 'removed' as const, removedAt: now, removedBy: staffId, removedReason: checked.value.reason, removedNote: checked.value.note || null };
  return deps.db.transaction(async (tx): Promise<RemoveResult> => {
    let postId: string;
    let closedIds: string[];
    if (c.answer) {
      postId = c.answer.id;
      const gone = await tx.update(answers).set(down).where(and(eq(answers.id, postId), eq(answers.status, 'live'))).returning({ id: answers.id });
      if (!gone.length) return { kind: 'gone' };
      await tx.update(questions).set({ acceptedAnswerId: null }).where(and(eq(questions.id, c.question.id), eq(questions.acceptedAnswerId, postId)));
      closedIds = [postId];
    } else {
      postId = c.question.id;
      const gone = await tx.update(questions).set(down).where(and(eq(questions.id, postId), eq(questions.status, 'live'))).returning({ id: questions.id });
      if (!gone.length) return { kind: 'gone' };
      // Its answers go off the page with it, so reports on them have nothing left to decide.
      const theirs = await tx.select({ id: answers.id }).from(answers).where(eq(answers.questionId, postId));
      closedIds = [postId, ...theirs.map((a) => a.id)];
    }
    const closed = await tx
      .update(postReports)
      .set({ status: 'upheld', decidedAt: now, decidedBy: staffId })
      .where(and(inArray(postReports.postId, closedIds), eq(postReports.status, 'open')))
      .returning({ id: postReports.id });
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'community.removed', target: `${c.kind}:${postId}`, detail: { reason: checked.value.reason, reports: closed.length } }, now);
    await emit(tx, 'community.removed', { kind: c.kind, postId }, now);
    return { kind: 'removed' };
  });
}

// ---- Emails ---------------------------------------------------------------------------------------------------

async function postParts(db: Db, answerId: string) {
  const [a] = await repo.answersByIds(db, [answerId]);
  const [q] = a ? await repo.questionsByIds(db, [a.questionId]) : [];
  const listing = q ? await listingById(db, q.listingId) : undefined;
  return a && q && listing && a.status === 'live' && q.status === 'live' ? { a, q, listing } : null;
}

export const communityHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // C26, to the asker: at most one a day for each question, so a busy question doesn't fill an inbox.
  'question.answered': async (deps, p) => {
    const parts = await postParts(deps.db, String(p.answerId));
    if (!parts || !(await recipientOf(deps, parts.q.authorId))?.answerEmails) return;
    const now = deps.now();
    await deps.db.transaction(async (tx) => {
      if ((await hitLimit(tx, `c26:${parts.q.id}`, 1, 86_400, now)).ok) await emit(tx, 'question.tell_asker', { answerId: parts.a.id }, now);
    });
  },
  // Its own event: the day's one email is already counted, so a send that fails must be tried again, not skipped.
  'question.tell_asker': async (deps, p) => {
    const parts = await postParts(deps.db, String(p.answerId));
    if (!parts) return;
    const { a, q, listing } = parts;
    const to = await recipientOf(deps, q.authorId);
    if (!to?.answerEmails) return;
    const reviewed = (await liveReviewersOf(deps.db, listing.id, [a.authorId])).has(a.authorId);
    const line = standingLine({ fromBusiness: !!a.vendorId && a.vendorId === listing.vendorId, reviewed }, { company: listing.companyName, product: listing.name });
    await sendEmail(deps, to.email, 'C26', {
      firstName: to.firstName,
      product: listing.name,
      question: q.body,
      answer: a.body,
      by: line ? `${a.authorName} · ${line}` : a.authorName,
      path: questionPath(listing.slug, q.publicId),
      stopPath: await emailStopPath(deps, q.authorId, 'answers'),
    });
  },
  'answer.accepted': async (deps, p) => {
    const parts = await postParts(deps.db, String(p.answerId));
    if (!parts) return;
    const { a, q, listing } = parts;
    const to = await recipientOf(deps, a.authorId);
    if (!to?.answerEmails) return;
    await sendEmail(deps, to.email, 'C27', {
      firstName: to.firstName,
      product: listing.name,
      question: q.body,
      path: `${questionPath(listing.slug, q.publicId)}#a-${a.publicId}`,
      stopPath: await emailStopPath(deps, a.authorId, 'answers'),
    });
  },
  // C28 is a statement of reasons: it goes whatever the writer's email choices.
  'community.removed': async (deps, p) => {
    const kind = p.kind === 'answer' ? 'answer' : 'question';
    const [post] = kind === 'answer' ? await repo.answersByIds(deps.db, [String(p.postId)]) : await repo.questionsByIds(deps.db, [String(p.postId)]);
    if (!post || post.status !== 'removed' || !post.removedReason) return;
    const [q] = 'questionId' in post ? await repo.questionsByIds(deps.db, [post.questionId]) : [post];
    const listing = q ? await listingById(deps.db, q.listingId) : undefined;
    if (listing) await deps.edge.purge([EDGE_TAG.listing(listing.id)]);
    const to = await recipientOf(deps, post.authorId);
    if (!to || !listing) return;
    await sendEmail(deps, to.email, 'C28', {
      firstName: to.firstName,
      kind,
      product: listing.name,
      post: post.body,
      reasonText: removeReasonText(post.removedReason),
      moderatorNote: post.removedNote ?? undefined,
      rule: removeReasonLabel(post.removedReason),
      ref: postRef(kind, post.publicId),
    });
  },
};

// ---- Your data (section 59) -----------------------------------------------------------------------------------

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const REMOVED_WHY = new Map(REMOVE_REASONS.map(([k, label]) => [k, label]));
const REPORT_WHY = new Map(REPORT_REASONS);
const REPORT_STATUS: Record<string, string> = { open: 'Waiting for a decision', upheld: 'We took it down', dismissed: 'We kept it up' };

/** Questions this person asked and answers they wrote, in their words, with what we decided. */
export async function postsExport(db: Db, userId: string) {
  const [asked, wrote] = await Promise.all([
    db.select().from(questions).where(eq(questions.authorId, userId)).orderBy(questions.createdAt),
    db.select().from(answers).where(eq(answers.authorId, userId)).orderBy(answers.createdAt),
  ]);
  const parents = await repo.questionsByIds(db, [...new Set(wrote.map((a) => a.questionId))]);
  const qById = new Map(parents.map((q) => [q.id, q]));
  const product = new Map((await listingsByIds(db, [...new Set([...asked, ...parents].map((q) => q.listingId))])).map((l) => [l.id, l.name]));
  const removed = (p: { status: string; removedAt: Date | null; removedReason: string | null; removedNote: string | null }) =>
    p.status === 'removed' ? { when: iso(p.removedAt), why: REMOVED_WHY.get(p.removedReason as never) ?? p.removedReason, ourNote: p.removedNote } : null;
  return {
    questions: asked.map((q) => ({ id: postRef('question', q.publicId), product: product.get(q.listingId) ?? null, nameShown: q.authorName, question: q.body, details: q.details, asked: iso(q.createdAt), removed: removed(q) })),
    answers: wrote.map((a) => ({
      id: postRef('answer', a.publicId),
      product: product.get(qById.get(a.questionId)?.listingId ?? '') ?? null,
      question: qById.get(a.questionId)?.body ?? null,
      nameShown: a.authorName,
      forTheBusiness: a.vendorId !== null,
      answer: a.body,
      written: iso(a.createdAt),
      markedAsTheOneThatHelped: iso(a.acceptedAt),
      removed: removed(a),
    })),
  };
}

/** Reports this person sent about questions and answers. */
export async function postReportsExport(db: Db, userId: string) {
  const rows = await db.select().from(postReports).where(eq(postReports.reporterId, userId)).orderBy(postReports.createdAt);
  const [qs, as] = await Promise.all([
    repo.questionsByIds(db, rows.filter((r) => r.kind === 'question').map((r) => r.postId)),
    repo.answersByIds(db, rows.filter((r) => r.kind === 'answer').map((r) => r.postId)),
  ]);
  const ref = new Map([...qs.map((q) => [q.id, postRef('question', q.publicId)] as const), ...as.map((a) => [a.id, postRef('answer', a.publicId)] as const)]);
  return rows.map((r) => ({ post: ref.get(r.postId) ?? null, why: REPORT_WHY.get(r.reason) ?? r.reason, sent: iso(r.createdAt), outcome: REPORT_STATUS[r.status], decided: iso(r.decidedAt) }));
}

/** Questions and the answers to them go together, with every report on them. */
async function dropQuestions(tx: Db, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const theirs = (await tx.select({ id: answers.id }).from(answers).where(inArray(answers.questionId, ids))).map((a) => a.id);
  await tx.delete(postReports).where(inArray(postReports.postId, [...ids, ...theirs]));
  await tx.delete(answers).where(inArray(answers.questionId, ids));
  await tx.delete(questions).where(inArray(questions.id, ids));
}

async function dropAnswers(tx: Db, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await tx.update(questions).set({ acceptedAnswerId: null }).where(inArray(questions.acceptedAnswerId, ids));
  await tx.delete(postReports).where(inArray(postReports.postId, ids));
  await tx.delete(answers).where(inArray(answers.id, ids));
}

/**
 * Erasing an account, as eraseAuthor does for reviews: live posts stay under "Former member" when the person kept
 * their reviews; every other post goes, removed ones too, with the reports on them. Reports the person sent stay:
 * they are the record of our decisions. Run inside the erasing transaction.
 */
export async function eraseCommunityAuthor(tx: Db, userId: string, keepLive: boolean, now: Date): Promise<{ kept: number; deleted: number }> {
  const [asked, wrote] = await Promise.all([
    tx.select({ id: questions.id, status: questions.status }).from(questions).where(eq(questions.authorId, userId)),
    tx.select({ id: answers.id, status: answers.status, questionId: answers.questionId }).from(answers).where(eq(answers.authorId, userId)),
  ]);
  const keepQ = keepLive ? asked.filter((q) => q.status === 'live').map((q) => q.id) : [];
  const dropQ = asked.map((q) => q.id).filter((id) => !keepQ.includes(id));
  // Answers to a question that is going go with it.
  const keepA = keepLive ? wrote.filter((a) => a.status === 'live' && !dropQ.includes(a.questionId)).map((a) => a.id) : [];
  const dropA = wrote.filter((a) => !keepA.includes(a.id) && !dropQ.includes(a.questionId)).map((a) => a.id);
  if (keepQ.length) await tx.update(questions).set({ authorName: FORMER_MEMBER }).where(inArray(questions.id, keepQ));
  if (keepA.length) await tx.update(answers).set({ authorName: FORMER_MEMBER }).where(inArray(answers.id, keepA));
  await dropQuestions(tx, dropQ);
  await dropAnswers(tx, dropA);
  if (keepQ.length || keepA.length || dropQ.length || dropA.length) {
    await audit(tx, { actorId: null, actorKind: 'system', action: 'community.erased', target: `user:${userId}`, detail: { kept: keepQ.length + keepA.length, deleted: dropQ.length + dropA.length } }, now);
  }
  return { kept: keepQ.length + keepA.length, deleted: dropQ.length + dropA.length };
}
