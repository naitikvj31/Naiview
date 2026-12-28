/** Community's database access. Only this module touches the community schema. */
import { and, asc, count, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { answers, type PostKind, postReports, questions } from './tables';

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

/** Live questions with a live answer, the ones search engines may list, by their latest answer. */
export async function answeredQuestions(db: Db, limit: number): Promise<{ listingId: string; publicId: string; lastmod: Date }[]> {
  const latest = sql<Date>`max(${answers.createdAt})`.mapWith(answers.createdAt);
  return db
    .select({ listingId: questions.listingId, publicId: questions.publicId, lastmod: latest })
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
