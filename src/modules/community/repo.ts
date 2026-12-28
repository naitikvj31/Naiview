/** Community's database access. Only this module touches the community schema. */
import { and, asc, count, desc, eq, exists, gt, inArray, isNotNull, lte, ne, notExists, or, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { publicListingIds, publicListingsIn } from '../catalog';
import { answers, followMail, follows, pollVotes, type PostKind, postReports, questions } from './tables';

export type QuestionRow = typeof questions.$inferSelect;
export type AnswerRow = typeof answers.$inferSelect;
export type PostReportRow = typeof postReports.$inferSelect;

export async function questionByPublicId(db: Db, publicId: string): Promise<QuestionRow | undefined> {
  return (await db.select().from(questions).where(eq(questions.publicId, publicId)).limit(1))[0];
}

export async function answerByPublicId(db: Db, publicId: string): Promise<AnswerRow | undefined> {
  return (await db.select().from(answers).where(eq(answers.publicId, publicId)).limit(1))[0];
}

/** Live answers, the one that helped first, then oldest first: the order they came in. */
export async function liveAnswersOf(db: Db, q: Pick<QuestionRow, 'id' | 'acceptedAnswerId'>): Promise<AnswerRow[]> {
  const rows = await db.select().from(answers).where(and(eq(answers.questionId, q.id), eq(answers.status, 'live'))).orderBy(asc(answers.createdAt), asc(answers.id));
  return [...rows.filter((a) => a.id === q.acceptedAnswerId), ...rows.filter((a) => a.id !== q.acceptedAnswerId)];
}

export interface QuestionLine {
  q: QuestionRow;
  answers: number;
  /** The listing's business answered it. */
  business: boolean;
}

/** One page of a listing's live questions, newest first, with their live answer counts. */
export async function questionsPage(db: Db, listingId: string, vendorId: string | null, page: number, perPage: number): Promise<{ items: QuestionLine[]; total: number }> {
  const live = and(eq(questions.listingId, listingId), eq(questions.status, 'live'));
  const [rows, [total]] = await Promise.all([
    db
      .select({
        q: questions,
        answers: sql<number>`count(${answers.id})::int`,
        business: vendorId ? sql<boolean>`coalesce(bool_or(${answers.vendorId} = ${vendorId}), false)` : sql<boolean>`false`,
      })
      .from(questions)
      .leftJoin(answers, and(eq(answers.questionId, questions.id), eq(answers.status, 'live')))
      .where(live)
      .groupBy(questions.id)
      .orderBy(desc(questions.createdAt), desc(questions.id))
      .limit(perPage)
      .offset((page - 1) * perPage),
    db.select({ n: count() }).from(questions).where(live),
  ]);
  return { items: rows, total: total?.n ?? 0 };
}

export interface HubFilter {
  categoryId?: string;
  needId?: string;
  unanswered?: boolean;
}

/** Live questions about listed products and about categories, or one category's with its products'. */
const onHub = (db: Db, f: HubFilter) =>
  and(
    eq(questions.status, 'live'),
    f.needId
      ? eq(questions.needId, f.needId)
      : or(f.categoryId ? eq(questions.categoryId, f.categoryId) : isNotNull(questions.categoryId), inArray(questions.listingId, publicListingIds(db, f.categoryId))),
    f.unanswered ? notExists(db.select({ one: sql`1` }).from(answers).where(and(eq(answers.questionId, questions.id), eq(answers.status, 'live')))) : undefined,
  );

export async function hubCount(db: Db, f: HubFilter): Promise<number> {
  const [row] = await db.select({ n: count() }).from(questions).where(onHub(db, f));
  return row?.n ?? 0;
}

/** One page of the hub's questions, newest first, with their live answer counts. */
export async function hubPage(db: Db, f: HubFilter, page: number, perPage: number): Promise<{ q: QuestionRow; answers: number }[]> {
  const rows = await db.select().from(questions).where(onHub(db, f)).orderBy(desc(questions.createdAt), desc(questions.id)).limit(perPage).offset((page - 1) * perPage);
  if (!rows.length || f.unanswered) return rows.map((q) => ({ q, answers: 0 }));
  const counts = await db
    .select({ id: answers.questionId, n: count() })
    .from(answers)
    .where(and(inArray(answers.questionId, rows.map((q) => q.id)), eq(answers.status, 'live')))
    .groupBy(answers.questionId);
  const n = new Map(counts.map((r) => [r.id, r.n]));
  return rows.map((q) => ({ q, answers: n.get(q.id) ?? 0 }));
}

/** What this person posted since then, to spot the same words again. */
export async function bodiesSince(db: Db, kind: PostKind, authorId: string, since: Date): Promise<string[]> {
  const t = kind === 'question' ? questions : answers;
  return (await db.select({ body: t.body }).from(t).where(and(eq(t.authorId, authorId), gt(t.createdAt, since)))).map((r) => r.body);
}

/** One person's posts wait for each other, so two tabs can't pass the same limit. Held until the transaction ends. */
export async function holdWriter(tx: Db, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('community'), hashtext(${userId}))`);
}

export async function holdQuestion(tx: Db, id: string): Promise<QuestionRow | undefined> {
  return (await tx.select().from(questions).where(eq(questions.id, id)).for('update'))[0];
}

/** Every question the person asked or answered, locked before the rest of an erasure writes to the audit log. */
export async function holdPostsOf(tx: Db, userId: string): Promise<void> {
  const theirs = tx.select({ id: answers.questionId }).from(answers).where(eq(answers.authorId, userId));
  await tx.select({ id: questions.id }).from(questions).where(or(eq(questions.authorId, userId), inArray(questions.id, theirs))).orderBy(asc(questions.id)).for('update');
}

/** The newest posts, so a moderator can read what nobody reported yet. */
export async function newestPosts(db: Db, since: Date, limit: number): Promise<{ kind: PostKind; post: QuestionRow | AnswerRow }[]> {
  const [qs, as] = await Promise.all([
    db.select().from(questions).where(and(eq(questions.status, 'live'), gt(questions.createdAt, since))).orderBy(desc(questions.createdAt)).limit(limit),
    db
      .select({ a: answers })
      .from(answers)
      .innerJoin(questions, and(eq(questions.id, answers.questionId), ne(questions.status, 'removed')))
      .where(and(eq(answers.status, 'live'), gt(answers.createdAt, since)))
      .orderBy(desc(answers.createdAt))
      .limit(limit),
  ]);
  return [...qs.map((post) => ({ kind: 'question' as const, post })), ...as.map(({ a }) => ({ kind: 'answer' as const, post: a }))]
    .sort((x, y) => y.post.createdAt.getTime() - x.post.createdAt.getTime())
    .slice(0, limit);
}

/** Live questions with a live answer, the ones search engines may list, by their latest answer. */
export async function answeredQuestions(db: Db, limit: number): Promise<{ listingId: string | null; categoryId: string | null; publicId: string; body: string; lastmod: Date }[]> {
  const latest = sql<Date>`max(${answers.createdAt})`.mapWith(answers.createdAt);
  return db
    .select({ listingId: questions.listingId, categoryId: questions.categoryId, publicId: questions.publicId, body: questions.body, lastmod: latest })
    .from(questions)
    .innerJoin(answers, and(eq(answers.questionId, questions.id), eq(answers.status, 'live')))
    .where(eq(questions.status, 'live'))
    .groupBy(questions.id)
    .orderBy(desc(latest), asc(questions.id))
    .limit(limit);
}

export async function anyAnswered(db: Db): Promise<boolean> {
  const one = await db
    .select({ id: questions.id })
    .from(questions)
    .innerJoin(answers, and(eq(answers.questionId, questions.id), eq(answers.status, 'live')))
    .where(eq(questions.status, 'live'))
    .limit(1);
  return one.length > 0;
}

export async function liveQuestionCount(db: Db, listingId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(questions).where(and(eq(questions.listingId, listingId), eq(questions.status, 'live')));
  return row?.n ?? 0;
}

/** Posts this person made since then, removed ones too, for the daily limits. */
export async function postedSince(db: Db, kind: PostKind, authorId: string, since: Date): Promise<number> {
  const t = kind === 'question' ? questions : answers;
  const [row] = await db.select({ n: count() }).from(t).where(and(eq(t.authorId, authorId), gt(t.createdAt, since)));
  return row?.n ?? 0;
}

export async function answerBy(db: Db, questionId: string, authorId: string): Promise<AnswerRow | undefined> {
  return (await db.select().from(answers).where(and(eq(answers.questionId, questionId), eq(answers.authorId, authorId))).limit(1))[0];
}

export async function reportBy(db: Db, postId: string, reporterId: string): Promise<PostReportRow | undefined> {
  return (await db.select().from(postReports).where(and(eq(postReports.postId, postId), eq(postReports.reporterId, reporterId))).limit(1))[0];
}

/** Which of these posts this person reported. */
export async function reportedBy(db: Db, postIds: string[], reporterId: string): Promise<Set<string>> {
  if (!postIds.length) return new Set();
  const rows = await db.select({ id: postReports.postId }).from(postReports).where(and(inArray(postReports.postId, postIds), eq(postReports.reporterId, reporterId)));
  return new Set(rows.map((r) => r.id));
}

export async function reportsOn(db: Db, postId: string): Promise<PostReportRow[]> {
  return db.select().from(postReports).where(eq(postReports.postId, postId)).orderBy(asc(postReports.createdAt));
}

/** Live posts with open reports, oldest report first. */
export async function openReported(db: Db, limit: number): Promise<{ kind: PostKind; postId: string; reports: number; first: Date }[]> {
  const rows = await db
    .select({ kind: postReports.kind, postId: postReports.postId, reports: sql<number>`count(*)::int`, first: sql<Date>`min(${postReports.createdAt})` })
    .from(postReports)
    .leftJoin(questions, and(eq(postReports.kind, 'question'), eq(questions.id, postReports.postId), eq(questions.status, 'live')))
    .leftJoin(answers, and(eq(postReports.kind, 'answer'), eq(answers.id, postReports.postId), eq(answers.status, 'live')))
    .where(and(eq(postReports.status, 'open'), sql`coalesce(${questions.id}, ${answers.id}) is not null`))
    .groupBy(postReports.kind, postReports.postId)
    .orderBy(sql`min(${postReports.createdAt})`)
    .limit(limit);
  // min() comes back as text from some drivers.
  return rows.map((r) => ({ ...r, first: new Date(r.first) }));
}

export async function openReportedCount(db: Db): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(distinct ${postReports.postId})::int` })
    .from(postReports)
    .leftJoin(questions, and(eq(postReports.kind, 'question'), eq(questions.id, postReports.postId), eq(questions.status, 'live')))
    .leftJoin(answers, and(eq(postReports.kind, 'answer'), eq(answers.id, postReports.postId), eq(answers.status, 'live')))
    .where(and(eq(postReports.status, 'open'), sql`coalesce(${questions.id}, ${answers.id}) is not null`));
  return row?.n ?? 0;
}

export async function questionsByIds(db: Db, ids: string[]): Promise<QuestionRow[]> {
  return ids.length ? db.select().from(questions).where(inArray(questions.id, ids)) : [];
}

export async function answersByIds(db: Db, ids: string[]): Promise<AnswerRow[]> {
  return ids.length ? db.select().from(answers).where(inArray(answers.id, ids)) : [];
}

// ---- Polls ----

export async function voteCounts(db: Db, questionId: string): Promise<{ choice: number; n: number }[]> {
  return db.select({ choice: pollVotes.choice, n: count() }).from(pollVotes).where(eq(pollVotes.questionId, questionId)).groupBy(pollVotes.choice);
}
export async function voteOf(db: Db, questionId: string, userId: string): Promise<number | null> {
  return (await db.select({ choice: pollVotes.choice }).from(pollVotes).where(and(eq(pollVotes.questionId, questionId), eq(pollVotes.userId, userId))))[0]?.choice ?? null;
}

// ---- Following ----

export type FollowRow = typeof follows.$inferSelect;

export async function followsOf(db: Db, userId: string): Promise<FollowRow[]> {
  return db.select().from(follows).where(eq(follows.userId, userId)).orderBy(desc(follows.createdAt), asc(follows.targetId));
}

export interface Waiting {
  userId: string;
  /** Null until their first email. */
  sentAt: Date | null;
}

/** Who has something new since their last email, with that email a day old: other people's answers and questions only. */
export async function followersWaiting(db: Db, o: { since: Date; before: Date; after: string | null; limit: number }): Promise<Waiting[]> {
  // The oldest news an email still tells; older than that, the pages have it.
  const isNew = (at: typeof answers.createdAt | typeof questions.createdAt) => and(gt(at, o.since), sql`${at} > ${follows.createdAt}`, or(sql`${followMail.sentAt} is null`, sql`${at} > ${followMail.sentAt}`));
  const answered = db
    .select({ one: sql`1` })
    .from(answers)
    .innerJoin(questions, and(eq(questions.id, answers.questionId), eq(questions.status, 'live')))
    .where(and(eq(follows.kind, 'question'), eq(answers.questionId, follows.targetId), eq(answers.status, 'live'), sql`${answers.authorId} <> ${follows.userId}`, isNew(answers.createdAt)));
  const asked = db
    .select({ one: sql`1` })
    .from(questions)
    .where(
      and(
        eq(follows.kind, 'category'),
        eq(questions.status, 'live'),
        sql`${questions.authorId} <> ${follows.userId}`,
        isNew(questions.createdAt),
        or(eq(questions.categoryId, follows.targetId), inArray(questions.listingId, publicListingsIn(db, sql`${follows.targetId}`))),
      ),
    );
  return db
    .selectDistinct({ userId: follows.userId, sentAt: followMail.sentAt })
    .from(follows)
    .leftJoin(followMail, eq(followMail.userId, follows.userId))
    .where(and(o.after ? gt(follows.userId, o.after) : undefined, or(sql`${followMail.sentAt} is null`, lte(followMail.sentAt, o.before)), or(exists(answered), exists(asked))))
    .orderBy(asc(follows.userId))
    .limit(o.limit);
}

/** New live answers by other people to a question, in that time. */
export async function answersBetween(db: Db, questionIds: string[], notBy: string, from: Date, to: Date): Promise<{ questionId: string; createdAt: Date }[]> {
  if (!questionIds.length) return [];
  return db
    .select({ questionId: answers.questionId, createdAt: answers.createdAt })
    .from(answers)
    .where(and(inArray(answers.questionId, questionIds), eq(answers.status, 'live'), ne(answers.authorId, notBy), gt(answers.createdAt, from), lte(answers.createdAt, to)));
}

/** New live questions by other people in a category or about its products, in that time. */
export async function questionsBetween(db: Db, categoryId: string, notBy: string, from: Date, to: Date, limit: number): Promise<QuestionRow[]> {
  return db
    .select()
    .from(questions)
    .where(and(onHub(db, { categoryId }), ne(questions.authorId, notBy), gt(questions.createdAt, from), lte(questions.createdAt, to)))
    .orderBy(desc(questions.createdAt), desc(questions.id))
    .limit(limit);
}
