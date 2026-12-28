/** Following a question or a category, and what's new in them: one email a day at most (C29). */
import { and, count, eq, lte, notExists, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit, hitLimit } from '../../platform/store';
import { isZone, localHour } from '../../platform/zone';
import { sendEmail } from '../../views/email/send';
import { allCategories, type CategoryRow, listingsByIds } from '../catalog';
import { emailStopPath, recipientOf } from '../identity';
import { questionPath } from './about';
import { communityPath, topicPath } from './domain';
import * as repo from './repo';
import { type FollowKind, followMail, follows, pollVotes, questions } from './tables';

export const FOLLOW = {
  /** Questions and categories one person can follow. */
  most: 100,
  changesPerDay: 60,
  /** Emails go in the daytime where the person is. */
  fromHour: 8,
  toHour: 20,
  /** News older than this isn't emailed: it waited too long to be news. */
  newsDays: 7,
  /** Lines in one email; the rest is a count. */
  lines: 10,
  batch: 200,
} as const;
const DAY = 86_400_000;

export const isFollowing = async (db: Db, userId: string, kind: FollowKind, targetId: string): Promise<boolean> =>
  (await db.select({ one: sql`1` }).from(follows).where(and(eq(follows.userId, userId), eq(follows.kind, kind), eq(follows.targetId, targetId)))).length > 0;

export async function setFollow(deps: Deps, userId: string, kind: FollowKind, targetId: string, on: boolean): Promise<'ok' | 'same' | 'full' | 'too_many'> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `follow:${userId}`, FOLLOW.changesPerDay, 86_400, now)).ok) return 'too_many';
  return deps.db.transaction(async (tx) => {
    await repo.holdWriter(tx, userId);
    if (on) {
      if (await isFollowing(tx, userId, kind, targetId)) return 'same';
      const [row] = await tx.select({ n: count() }).from(follows).where(eq(follows.userId, userId));
      if ((row?.n ?? 0) >= FOLLOW.most) return 'full';
      await tx.insert(follows).values({ userId, kind, targetId, createdAt: now });
    } else {
      const gone = await tx.delete(follows).where(and(eq(follows.userId, userId), eq(follows.kind, kind), eq(follows.targetId, targetId))).returning({ id: follows.targetId });
      if (!gone.length) return 'same';
    }
    await audit(tx, { actorId: userId, actorKind: 'user', action: on ? 'community.followed' : 'community.unfollowed', target: `${kind}:${targetId}` }, now);
    return 'ok';
  });
}

export interface FollowLine {
  kind: FollowKind;
  /** What the unfollow form posts to. */
  action: string;
  name: string;
  path: string;
  since: Date;
}

/** Where each question's page is, for the ones whose product or category is still here. */
async function pagesOf(db: Db, qs: repo.QuestionRow[]): Promise<Map<string, string>> {
  const slugs = new Map((await listingsByIds(db, [...new Set(qs.flatMap((q) => q.listingId ?? []))])).map((l) => [l.id, l.slug]));
  return new Map(qs.flatMap((q): [string, string][] => {
    const slug = slugs.get(q.listingId ?? '');
    return q.listingId && !slug ? [] : [[q.id, slug ? questionPath(slug, q.publicId) : communityPath(q)]];
  }));
}

export async function followList(db: Db, userId: string): Promise<FollowLine[]> {
  const rows = await repo.followsOf(db, userId);
  const [qs, cats] = await Promise.all([repo.questionsByIds(db, rows.filter((f) => f.kind === 'question').map((f) => f.targetId)), allCategories(db)]);
  const paths = await pagesOf(db, qs);
  const qById = new Map(qs.filter((q) => q.status === 'live').map((q) => [q.id, q]));
  const cById = new Map(cats.map((c) => [c.id, c]));
  return rows.flatMap((f): FollowLine[] => {
    const q = qById.get(f.targetId);
    const path = q && paths.get(q.id);
    if (q && path) return [{ kind: f.kind, action: `/community/${q.publicId}/follow`, name: q.body, path, since: f.createdAt }];
    const c = cById.get(f.targetId);
    return c ? [{ kind: f.kind, action: `${topicPath(c.slug)}/follow`, name: c.name, path: topicPath(c.slug), since: f.createdAt }] : [];
  });
}

/** Hourly: one event for each person with something new, a day or more after their last. The email is written when it goes. */
export async function sendFollowed(deps: Deps): Promise<{ followEmails: number }> {
  const now = deps.now();
  const dayAgo = new Date(now.getTime() - DAY);
  let followEmails = 0;
  const oldest = new Date(now.getTime() - FOLLOW.newsDays * DAY);
  // In batches by id: people skipped for the hour or their choice mustn't keep the ones after them waiting.
  for (let after: string | null = null; ; ) {
    const batch: repo.Waiting[] = await repo.followersWaiting(deps.db, { since: oldest, before: dayAgo, after, limit: FOLLOW.batch });
    for (const w of batch) {
      const to = await recipientOf(deps, w.userId);
      if (!to?.followEmails) continue;
      const zone = (await deps.zoneOf(deps, to.email))?.zone;
      const hour = localHour(now, isZone(zone) ? zone : 'UTC');
      if (hour < FOLLOW.fromHour || hour >= FOLLOW.toHour) continue;
      await deps.db.transaction(async (tx) => {
        // Two runs at once: only the first moves the date, so only the first sends.
        const mine = await tx
          .insert(followMail)
          .values({ userId: w.userId, sentAt: now })
          .onConflictDoUpdate({ target: followMail.userId, set: { sentAt: now }, setWhere: lte(followMail.sentAt, dayAgo) })
          .returning({ id: followMail.userId });
        if (!mine.length) return;
        await emit(tx, 'community.follow_news', { userId: w.userId, from: w.sentAt?.toISOString() ?? null, to: now.toISOString() }, now);
        followEmails++;
      });
    }
    if (batch.length < FOLLOW.batch) break;
    after = batch.at(-1)!.userId;
  }
  return { followEmails };
}

const later = (a: Date, b: Date) => (a > b ? a : b);

/** What a person's follows brought between two moments, questions they follow first. */
async function newsFor(db: Db, userId: string, from: Date, to: Date): Promise<{ question: string; path: string; answers: number; category: string }[]> {
  const mine = await repo.followsOf(db, userId);
  const start = new Map(mine.map((f) => [f.targetId, later(from, f.createdAt)]));
  const qs = (await repo.questionsByIds(db, mine.filter((f) => f.kind === 'question').map((f) => f.targetId))).filter((q) => q.status === 'live');
  const fresh = (await repo.answersBetween(db, qs.map((q) => q.id), userId, from, to)).filter((a) => a.createdAt > start.get(a.questionId)!);
  const cats = new Map((await allCategories(db)).map((c): [string, CategoryRow] => [c.id, c]));
  const asked = await Promise.all(
    mine.filter((f) => f.kind === 'category' && cats.has(f.targetId)).map(async (f) => (await repo.questionsBetween(db, f.targetId, userId, start.get(f.targetId)!, to, 100)).map((q) => ({ q, category: cats.get(f.targetId)!.name }))),
  );
  const paths = await pagesOf(db, [...qs, ...asked.flat().map((x) => x.q)]);
  return [
    ...qs.map((q) => ({ q, answers: fresh.filter((a) => a.questionId === q.id).length, category: '' })).filter((x) => x.answers),
    ...asked.flat().map((x) => ({ ...x, answers: 0 })),
  ].flatMap((x) => {
    const path = paths.get(x.q.id);
    return path ? [{ question: x.q.body, path, answers: x.answers, category: x.category }] : [];
  });
}

export const followHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'community.follow_news': async (deps, p) => {
    const userId = String(p.userId);
    const recipient = await recipientOf(deps, userId);
    if (!recipient?.followEmails) return;
    const to = new Date(String(p.to));
    const oldest = new Date(to.getTime() - FOLLOW.newsDays * DAY);
    const news = await newsFor(deps.db, userId, typeof p.from === 'string' ? later(new Date(p.from), oldest) : oldest, to);
    // Taken down, or unfollowed, since it was queued.
    if (!news.length) return;
    await sendEmail(deps, recipient.email, 'C29', {
      firstName: recipient.firstName,
      items: news.slice(0, FOLLOW.lines),
      more: Math.max(0, news.length - FOLLOW.lines),
      stopPath: await emailStopPath(deps, userId, 'follows'),
    });
  },
};

/** Hourly: follows of questions, and votes on polls, that are down or deleted, and the email dates of people who follow nothing now. */
export async function sweepFollows(deps: Deps): Promise<{ follows: number }> {
  const { db } = deps;
  const live = db.select({ one: sql`1` }).from(questions).where(and(eq(questions.id, follows.targetId), eq(questions.status, 'live')));
  const gone = await db.delete(follows).where(and(eq(follows.kind, 'question'), notExists(live))).returning({ id: follows.targetId });
  await db.delete(pollVotes).where(notExists(db.select({ one: sql`1` }).from(questions).where(and(eq(questions.id, pollVotes.questionId), eq(questions.status, 'live')))));
  // Kept a day past the last follow, so following again can't bring a second email the same day.
  await db.delete(followMail).where(and(lte(followMail.sentAt, new Date(deps.now().getTime() - DAY)), notExists(db.select({ one: sql`1` }).from(follows).where(eq(follows.userId, followMail.userId)))));
  return { follows: gone.length };
}

/** Run inside the erasing transaction. */
export async function forgetFollower(tx: Db, userId: string): Promise<void> {
  await tx.delete(follows).where(eq(follows.userId, userId));
  await tx.delete(followMail).where(eq(followMail.userId, userId));
}

export async function followsExport(db: Db, userId: string) {
  return (await followList(db, userId)).map((f) => ({ what: f.kind === 'question' ? 'Question' : 'Category', name: f.name, since: f.since.toISOString() }));
}
