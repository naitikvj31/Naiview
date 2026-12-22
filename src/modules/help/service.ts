/** Help center data: feedback on articles. Articles themselves live in domain.ts. */
import { and, count, desc, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { hitLimit } from '../../platform/store';
import { type Feedback, HELP, type Reason } from './domain';
import { helpFeedback } from './tables';

const DAY = 86_400_000;

/** Saves an answer. False when this network has sent too many in the last hour. */
export async function saveFeedback(deps: Deps, network: string, article: string, f: Feedback): Promise<boolean> {
  const now = deps.now();
  const limit = await hitLimit(deps.db, `help-feedback:${network}`, HELP.feedbackPerHour, 3600, now);
  if (!limit.ok) return false;
  await deps.db.insert(helpFeedback).values({
    id: uuidv7(now.getTime()),
    article,
    helpful: f.helpful,
    reason: f.helpful ? null : f.reason,
    comment: f.helpful ? null : f.comment,
    createdAt: now,
  });
  return true;
}

export interface ArticleScore {
  article: string;
  yes: number;
  no: number;
}

/** Yes and No per article over the last 90 days. */
export async function feedbackScores(db: Db, now: Date): Promise<ArticleScore[]> {
  const rows = await db
    .select({ article: helpFeedback.article, yes: sql<number>`count(*) filter (where ${helpFeedback.helpful})::int`, no: sql<number>`count(*) filter (where not ${helpFeedback.helpful})::int` })
    .from(helpFeedback)
    .where(gte(helpFeedback.createdAt, new Date(now.getTime() - HELP.keepCommentDays * DAY)))
    .groupBy(helpFeedback.article);
  return rows;
}

export interface NoView {
  id: string;
  article: string;
  reason: Reason;
  comment: string | null;
  read: boolean;
  createdAt: Date;
}

/** The newest “No” answers, unread first. */
export async function recentNo(db: Db, limit = 100): Promise<NoView[]> {
  const rows = await db
    .select({ id: helpFeedback.id, article: helpFeedback.article, reason: helpFeedback.reason, comment: helpFeedback.comment, read: helpFeedback.read, createdAt: helpFeedback.createdAt })
    .from(helpFeedback)
    .where(eq(helpFeedback.helpful, false))
    .orderBy(helpFeedback.read, desc(helpFeedback.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, reason: r.reason as Reason }));
}

export async function unreadNoCount(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(helpFeedback).where(and(eq(helpFeedback.helpful, false), eq(helpFeedback.read, false)));
  return row?.n ?? 0;
}

export async function markRead(db: Db, id: string): Promise<boolean> {
  const done = await db.update(helpFeedback).set({ read: true }).where(and(eq(helpFeedback.id, id), eq(helpFeedback.helpful, false))).returning({ id: helpFeedback.id });
  return done.length > 0;
}

/** Daily: comments older than 90 days go; the yes and no stay. */
export async function sweepHelp(deps: Pick<Deps, 'db' | 'now'>): Promise<Record<string, number>> {
  const before = new Date(deps.now().getTime() - HELP.keepCommentDays * DAY);
  const cleared = await deps.db
    .update(helpFeedback)
    .set({ comment: null })
    .where(and(isNotNull(helpFeedback.comment), lte(helpFeedback.createdAt, before)))
    .returning({ id: helpFeedback.id });
  return { helpComments: cleared.length };
}
