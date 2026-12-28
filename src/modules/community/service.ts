/** Asking, answering, marking the answer that helped, reports, and taking posts down, with the emails each sends (C26 to C28). */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { EDGE_TAG } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { allCategories, type CategoryRow, type ListingRow, listingsByIds } from '../catalog';
import { emailStopPath, recipientOf } from '../identity';
import { liveReviewersOf } from '../reviews';
import { type About, aboutOf, answerLine } from './about';
import { checkAnswer, checkQuestion, checkRemove, checkReport, checkChoices, dailyLimit, isCopy, isNewAccount, postRef, QA, type QuestionForm, type RemoveForm, removeReasonLabel, removeReasonText, REMOVE_REASONS, REPORT_REASONS } from './domain';
import * as repo from './repo';
import { answers, type PostKind, pollVotes, postReports, questions, type ReportReason } from './tables';

const DAY = 86_400_000;
const dayBefore = (now: Date) => new Date(now.getTime() - DAY);

/** The name kept posts show once their writer's account is erased, as kept reviews do. */
const FORMER_MEMBER = 'Former member';

/** Who posts, as the page will show them. */
export interface Writer {
  id: string;
  name: string;
  createdAt: Date;
  /** A listed business they work for, on category questions. */
  company?: string | null;
  /** Leave the name out. Refused unless `mayHide`: no business here, and not a new account. */
  anonymous?: boolean;
  mayHide?: boolean;
}

/** The name an unnamed post shows. Who wrote it stays with the post, and only the desk looks it up. */
const A_MEMBER = 'A member';
const HIDE_REFUSED: FieldError = { field: 'anonymous', message: `Only members with no product on NaiView can leave their name out, once their account is ${QA.newDays} days old.` };

/** The writer's part of a post's row, or null when they may not leave their name out. */
function signed(by: Writer, vendorId: string | null, now: Date): { authorId: string; authorName: string; company: string | null; anonymous: boolean } | null {
  const company = by.company ?? null;
  if (!by.anonymous) return { authorId: by.id, authorName: by.name, company, anonymous: false };
  return by.mayHide && !company && !vendorId && !isNewAccount(by.createdAt, now) ? { authorId: by.id, authorName: A_MEMBER, company, anonymous: true } : null;
}

export type AskResult = { kind: 'ok'; publicId: string; id: string; body: string } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'too_many'; message: string };

const COPY = { question: 'You asked this already. Give the first one time to get answers.', answer: 'You posted this answer already. Write one for this question.' } as const;

/** The pages that show a question, cleared from every copy once the change is saved. */
const changed = (tx: Db, questionIds: string[], now: Date) => emit(tx, 'community.changed', { questionIds }, now);

/** The limits every post passes, inside its transaction and with the writer held. */
async function mayPost(tx: Db, kind: PostKind, by: Writer, body: string, now: Date): Promise<{ kind: 'invalid'; errors: FieldError[] } | { kind: 'too_many'; message: string } | null> {
  const limit = dailyLimit(kind, isNewAccount(by.createdAt, now));
  if ((await repo.postedSince(tx, kind, by.id, dayBefore(now))) >= limit.most) return { kind: 'too_many', message: limit.message };
  const earlier = await repo.bodiesSince(tx, kind, by.id, new Date(now.getTime() - QA.copyDays * DAY));
  return isCopy(body, earlier) ? { kind: 'invalid', errors: [{ field: kind, message: COPY[kind] }] } : null;
}

export async function ask(
  deps: Deps,
  a: { about: { listing: ListingRow } | { category: CategoryRow; needId: string | null }; by: Writer; form: QuestionForm; choices?: string },
): Promise<AskResult> {
  const now = deps.now();
  const checked = checkQuestion(a.form);
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  const choices = checkChoices(a.choices ?? '');
  if (!choices.ok) return { kind: 'invalid', errors: choices.errors };
  const by = signed(a.by, null, now);
  if (!by) return { kind: 'invalid', errors: [HIDE_REFUSED] };
  const about = 'listing' in a.about ? { listingId: a.about.listing.id } : { categoryId: a.about.category.id, needId: a.about.needId, choices: choices.value };
  const row = { id: uuidv7(now.getTime()), publicId: randomId(8), ...about, ...by, body: checked.value.body, details: checked.value.details, createdAt: now };
  return deps.db.transaction(async (tx): Promise<AskResult> => {
    await repo.holdWriter(tx, a.by.id);
    const no = await mayPost(tx, 'question', a.by, row.body, now);
    if (no) return no;
    await tx.insert(questions).values(row);
    await audit(tx, { actorId: a.by.id, actorKind: 'user', action: 'community.asked', target: `question:${row.id}`, detail: { ...about, anonymous: by.anonymous } }, now);
    await changed(tx, [row.id], now);
    return { kind: 'ok', publicId: row.publicId, id: row.id, body: row.body };
  });
}

export type AnswerResult = { kind: 'ok'; publicId: string } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'too_many'; message: string } | { kind: 'already' } | { kind: 'closed' };

/** `vendorId` is the business the writer answers for; `products` are listings the answer names. */
export async function answer(deps: Deps, a: { question: repo.QuestionRow; by: Writer; vendorId: string | null; body: string; products?: string[] }): Promise<AnswerResult> {
  const now = deps.now();
  if (a.question.status !== 'live' || a.question.authorId === a.by.id) return { kind: 'closed' };
  const checked = checkAnswer(a.body);
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  const by = signed(a.by, a.vendorId, now);
  if (!by) return { kind: 'invalid', errors: [HIDE_REFUSED] };
  const row = {
    id: uuidv7(now.getTime()), publicId: randomId(8), questionId: a.question.id, ...by, vendorId: a.vendorId,
    body: checked.value, products: a.products ?? [], createdAt: now,
  };
  return deps.db.transaction(async (tx): Promise<AnswerResult> => {
    await repo.holdWriter(tx, a.by.id);
    // A moderator may take the question down while someone writes.
    if ((await repo.holdQuestion(tx, a.question.id))?.status !== 'live') return { kind: 'closed' };
    if (await repo.answerBy(tx, a.question.id, a.by.id)) return { kind: 'already' };
    const no = await mayPost(tx, 'answer', a.by, row.body, now);
    if (no) return no;
    await tx.insert(answers).values(row);
    await audit(tx, { actorId: a.by.id, actorKind: 'user', action: 'community.answered', target: `answer:${row.id}`, detail: { questionId: a.question.id, forBusiness: a.vendorId !== null, anonymous: by.anonymous } }, now);
    await emit(tx, 'question.answered', { answerId: row.id }, now);
    await changed(tx, [a.question.id], now);
    return { kind: 'ok', publicId: row.publicId };
  });
}

/** One vote a person, for good. The route has checked that they may: not a new account, and no product in the category. */
export async function vote(deps: Deps, q: repo.QuestionRow, userId: string, choice: number): Promise<'ok' | 'already' | 'closed' | 'too_many'> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `poll-vote:${userId}`, QA.votesPerDay, 86_400, now)).ok) return 'too_many';
  return deps.db.transaction(async (tx) => {
    const held = await repo.holdQuestion(tx, q.id);
    if (held?.status !== 'live' || !held.choices?.[choice]) return 'closed';
    const added = await tx.insert(pollVotes).values({ questionId: q.id, userId, choice, createdAt: now }).onConflictDoNothing().returning({ choice: pollVotes.choice });
    if (!added.length) return 'already';
    // Which choice stays out of the log: it is kept for good, and a vote goes with the account.
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'community.voted', target: `question:${q.id}` }, now);
    return 'ok';
  });
}

/** The person's poll votes, for the data download. */
export async function pollVotesExport(db: Db, userId: string) {
  const mine = await db.select().from(pollVotes).where(eq(pollVotes.userId, userId)).orderBy(pollVotes.createdAt);
  const qById = new Map((await repo.questionsByIds(db, mine.map((v) => v.questionId))).map((q) => [q.id, q]));
  return mine.map((v) => ({ question: qById.get(v.questionId)?.body ?? null, votedFor: qById.get(v.questionId)?.choices?.[v.choice] ?? null, when: iso(v.createdAt) }));
}

/** The asker marks the answer that helped. Moving the mark is allowed; C27 goes only the first time an answer gets it. */
export async function accept(deps: Deps, q: repo.QuestionRow, askerId: string, answerPublicId: string): Promise<'ok' | 'same' | 'gone'> {
  const now = deps.now();
  if (q.authorId !== askerId || q.status !== 'live') return 'gone';
  return deps.db.transaction(async (tx) => {
    // Held first: removing an answer holds the question too, so a removed one can't end up marked.
    const held = await repo.holdQuestion(tx, q.id);
    const a = await repo.answerByPublicId(tx, answerPublicId);
    if (held?.status !== 'live' || !a || a.questionId !== q.id || a.status !== 'live') return 'gone';
    if (held.acceptedAnswerId === a.id) return 'same';
    await tx.update(questions).set({ acceptedAnswerId: a.id }).where(eq(questions.id, q.id));
    const first = await tx.update(answers).set({ acceptedAt: now }).where(and(eq(answers.id, a.id), isNull(answers.acceptedAt))).returning({ id: answers.id });
    await audit(tx, { actorId: askerId, actorKind: 'user', action: 'community.accepted', target: `answer:${a.id}`, detail: { questionId: q.id } }, now);
    if (first.length) await emit(tx, 'answer.accepted', { answerId: a.id }, now);
    await changed(tx, [q.id], now);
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
  about: string;
  reports: number;
  reasons: ReportReason[];
  first: Date;
}

/** What each question is about, by name, in two lookups for a whole list. */
async function subjects(db: Db, qs: Pick<repo.QuestionRow, 'listingId' | 'categoryId'>[]): Promise<(q: Pick<repo.QuestionRow, 'listingId' | 'categoryId'>) => string | undefined> {
  const ids = (pick: (q: Pick<repo.QuestionRow, 'listingId' | 'categoryId'>) => string | null) => [...new Set(qs.map(pick).filter((id) => id !== null))];
  const [ls, cs] = await Promise.all([listingsByIds(db, ids((q) => q.listingId)), qs.some((q) => q.categoryId) ? allCategories(db) : []]);
  const names = new Map([...ls, ...cs].map((x) => [x.id, x.name]));
  return (q) => names.get((q.listingId ?? q.categoryId)!);
}

export interface NewPost {
  kind: PostKind;
  publicId: string;
  ref: string;
  body: string;
  author: string;
  about: string;
  at: Date;
}

/** The last week's posts, newest first, for a moderator to read before anyone has to report them. */
export async function newPosts(deps: Pick<Deps, 'db' | 'now'>, limit = 30): Promise<NewPost[]> {
  const rows = await repo.newestPosts(deps.db, new Date(deps.now().getTime() - 7 * DAY), limit);
  const parents = await repo.questionsByIds(deps.db, [...new Set(rows.flatMap((r) => ('questionId' in r.post ? [r.post.questionId] : [])))]);
  const qById = new Map([...parents, ...rows.flatMap((r) => ('questionId' in r.post ? [] : [r.post]))].map((q) => [q.id, q]));
  const subject = await subjects(deps.db, [...qById.values()]);
  return rows.map(({ kind, post }) => {
    const q = qById.get('questionId' in post ? post.questionId : post.id);
    return { kind, publicId: post.publicId, ref: postRef(kind, post.publicId), body: post.body, author: post.authorName, about: (q && subject(q)) ?? 'A removed listing', at: post.createdAt };
  });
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
  const subject = await subjects(db, [...qById.values()]);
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
      about: subject(q) ?? 'A removed listing',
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
  about: About | null;
  reports: repo.PostReportRow[];
  /** The company beside an answer's or a question's writer, when the page shows one. */
  line: string | null;
  /** Products the answer names. */
  names: string[];
}

export async function postCase(deps: Pick<Deps, 'db'>, kind: PostKind, publicId: string): Promise<PostCase | null> {
  const db = deps.db;
  const answerRow = kind === 'answer' ? await repo.answerByPublicId(db, publicId) : null;
  if (kind === 'answer' && !answerRow) return null;
  const question = answerRow ? (await repo.questionsByIds(db, [answerRow.questionId]))[0] : await repo.questionByPublicId(db, publicId);
  if (!question) return null;
  const [about, reports, named] = await Promise.all([aboutOf(db, question), repo.reportsOn(db, answerRow?.id ?? question.id), listingsByIds(db, answerRow?.products ?? [])]);
  return {
    kind,
    ref: postRef(kind, publicId),
    question,
    answer: answerRow ?? null,
    about,
    reports,
    line: answerRow ? (about ? answerLine(answerRow, about, false) : null) : question.company ? `Works at ${question.company}` : null,
    names: named.map((l) => l.name),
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
      await repo.holdQuestion(tx, c.question.id);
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
    await changed(tx, [c.question.id], now);
    return { kind: 'removed' };
  });
}

// ---- Emails ---------------------------------------------------------------------------------------------------

async function postParts(db: Db, answerId: string) {
  const [a] = await repo.answersByIds(db, [answerId]);
  const [q] = a ? await repo.questionsByIds(db, [a.questionId]) : [];
  const about = q ? await aboutOf(db, q) : null;
  return a && q && about && a.status === 'live' && q.status === 'live' ? { a, q, about } : null;
}

export const communityHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'community.changed': async (deps, p) => {
    const tags = [EDGE_TAG.community, ...(p.questionIds as string[]).map(EDGE_TAG.question)];
    // An erased account can have posts on many questions, and one purge takes a limited number of tags.
    for (let i = 0; i < tags.length; i += 30) await deps.edge.purge(tags.slice(i, i + 30));
  },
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
    const { a, q, about } = parts;
    const to = await recipientOf(deps, q.authorId);
    if (!to?.answerEmails) return;
    const reviewed = !!about.listing && (await liveReviewersOf(deps.db, about.listing.id, [a.authorId])).has(a.authorId);
    const line = answerLine(a, about, reviewed);
    await sendEmail(deps, to.email, 'C26', {
      firstName: to.firstName,
      product: about.name,
      question: q.body,
      answer: a.body,
      by: line ? `${a.authorName} · ${line}` : a.authorName,
      path: about.path,
      stopPath: await emailStopPath(deps, q.authorId, 'answers'),
    });
  },
  'answer.accepted': async (deps, p) => {
    const parts = await postParts(deps.db, String(p.answerId));
    if (!parts) return;
    const { a, q, about } = parts;
    const to = await recipientOf(deps, a.authorId);
    if (!to?.answerEmails) return;
    await sendEmail(deps, to.email, 'C27', {
      firstName: to.firstName,
      product: about.name,
      question: q.body,
      path: `${about.path}#a-${a.publicId}`,
      stopPath: await emailStopPath(deps, a.authorId, 'answers'),
    });
  },
  // C28 is a statement of reasons: it goes whatever the writer's email choices.
  'community.removed': async (deps, p) => {
    const kind = p.kind === 'answer' ? 'answer' : 'question';
    const [post] = kind === 'answer' ? await repo.answersByIds(deps.db, [String(p.postId)]) : await repo.questionsByIds(deps.db, [String(p.postId)]);
    if (!post || post.status !== 'removed' || !post.removedReason) return;
    const [q] = 'questionId' in post ? await repo.questionsByIds(deps.db, [post.questionId]) : [post];
    const about = q ? await aboutOf(deps.db, q) : null;
    if (about?.listing) await deps.edge.purge([EDGE_TAG.listing(about.listing.id)]);
    const to = await recipientOf(deps, post.authorId);
    if (!to || !about) return;
    await sendEmail(deps, to.email, 'C28', {
      firstName: to.firstName,
      kind,
      product: about.name,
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
  const subject = await subjects(db, [...asked, ...parents]);
  const named = new Map((await listingsByIds(db, [...new Set(wrote.flatMap((a) => a.products))])).map((l) => [l.id, l.name]));
  const removed = (p: { status: string; removedAt: Date | null; removedReason: string | null; removedNote: string | null }) =>
    p.status === 'removed' ? { when: iso(p.removedAt), why: REMOVED_WHY.get(p.removedReason as never) ?? p.removedReason, ourNote: p.removedNote } : null;
  return {
    questions: asked.map((q) => ({ id: postRef('question', q.publicId), about: subject(q) ?? null, nameShown: q.authorName, companyShown: q.company, withoutMyName: q.anonymous, question: q.body, details: q.details, pollChoices: q.choices, asked: iso(q.createdAt), removed: removed(q) })),
    answers: wrote.map((a) => ({
      id: postRef('answer', a.publicId),
      about: subject(qById.get(a.questionId)!) ?? null,
      question: qById.get(a.questionId)!.body,
      nameShown: a.authorName,
      companyShown: a.company,
      withoutMyName: a.anonymous,
      productsNamed: a.products.map((id) => named.get(id) ?? null),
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
  await tx.delete(pollVotes).where(inArray(pollVotes.questionId, ids));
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
  await tx.delete(pollVotes).where(eq(pollVotes.userId, userId));
  await dropAnswers(tx, dropA);
  if (keepQ.length || keepA.length || dropQ.length || dropA.length) {
    await changed(tx, [...new Set([...asked.map((q) => q.id), ...wrote.map((a) => a.questionId)])], now);
    await audit(tx, { actorId: null, actorKind: 'system', action: 'community.erased', target: `user:${userId}`, detail: { kept: keepQ.length + keepA.length, deleted: dropQ.length + dropA.length } }, now);
  }
  return { kept: keepQ.length + keepA.length, deleted: dropQ.length + dropA.length };
}
