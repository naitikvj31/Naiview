/**
 * Reviewer badges (section 49; R01, B07, C22). Earned by rule from live reviews, never sold. Checked again when a review
 * goes live, changes status or gets a helpful vote, and every month; a badge whose rule no longer holds goes.
 */
import { and, count, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { emit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { categoryById, categoryListingIds, listingsByIds } from '../catalog';
import { notify, recipientOf } from '../identity';
import { BADGE_RULES, badgeName, badgeProgress, badgeReason, badgesMet, type EarnedBadge, type ReviewerFacts } from './domain';
import * as repo from './repo';
import { helpfulVotes, REVIEWER_BADGES, type ReviewerBadge, reviewDecisions, reviewerBadges, reviews } from './tables';

const DAY = 86_400_000;
/** Proof of use: a moderator saw an invoice, an order or a screenshot (level 3). */
const PROOF_LEVEL = 3;

async function reviewerFacts(db: Db, authorId: string): Promise<ReviewerFacts> {
  const rows = await db
    .select({ listingId: reviews.listingId, status: reviews.status, level: reviews.verificationLevel, helpful: reviews.helpfulCount })
    .from(reviews)
    .where(and(eq(reviews.authorId, authorId), inArray(reviews.status, ['published', 'removed'])));
  const live = rows.filter((r) => r.status === 'published');
  const listings = await listingsByIds(db, [...new Set(live.map((r) => r.listingId))]);
  const categoryOf = new Map(listings.map((l) => [l.id, l.primaryCategoryId]));
  const groups = new Map<string, { withProof: number; helpful: number; n: number }>();
  for (const r of live) {
    const id = categoryOf.get(r.listingId);
    if (!id) continue;
    const g = groups.get(id) ?? { withProof: 0, helpful: 0, n: 0 };
    g.n++;
    g.helpful += r.helpful;
    if (r.level >= PROOF_LEVEL) g.withProof++;
    groups.set(id, g);
  }
  const categories = await Promise.all(
    [...groups].map(async ([id, g]) => {
      const [cat, median] = await Promise.all([categoryById(db, id), g.withProof >= 5 ? categoryMedian(db, id) : Promise.resolve(null)]);
      return { id, name: cat?.name ?? 'a category', withProof: g.withProof, helpfulAvg: g.helpful / g.n, median };
    }),
  );
  return {
    live: live.length,
    liveWithProof: live.filter((r) => r.level >= PROOF_LEVEL).length,
    removed: rows.length - live.length,
    helpful: live.reduce((n, r) => n + r.helpful, 0),
    categories,
  };
}

/** The helpful votes of a typical live review in the category. */
async function categoryMedian(db: Db, categoryId: string): Promise<number> {
  const [r] = await db
    .select({ m: sql<number>`coalesce(percentile_cont(0.5) within group (order by ${reviews.helpfulCount}), 0)`.mapWith(Number) })
    .from(reviews)
    .where(and(eq(reviews.status, 'published'), inArray(reviews.listingId, categoryListingIds(db, categoryId))));
  return r?.m ?? 0;
}

type BadgeRow = typeof reviewerBadges.$inferSelect;
const same = (a: { badge: string; scope: string }, b: { badge: string; scope: string }) => a.badge === b.badge && a.scope === b.scope;

/** Stores badges newly met, or a higher level, each with the event that tells the reviewer. Never takes one away: the monthly check does that. */
async function checkBadges(deps: Pick<Deps, 'db' | 'now'>, authorId: string): Promise<void> {
  const now = deps.now();
  const met = badgesMet(await reviewerFacts(deps.db, authorId));
  if (!met.length) return;
  await deps.db.transaction(async (tx) => {
    for (const m of met) {
      const stored = await tx
        .insert(reviewerBadges)
        .values({ userId: authorId, badge: m.badge, scope: m.scope, level: m.level, earnedAt: now, checkedAt: now })
        .onConflictDoUpdate({ target: [reviewerBadges.userId, reviewerBadges.badge, reviewerBadges.scope], set: { level: m.level, earnedAt: now, checkedAt: now }, setWhere: lt(reviewerBadges.level, m.level) })
        .returning({ badge: reviewerBadges.badge });
      if (stored.length) await emit(tx, 'badge.earned', { userId: authorId, ...m }, now);
    }
  });
}

/** A badge as people see it: its name with level or category, and when it was earned. */
export interface BadgeView {
  badge: ReviewerBadge;
  level: number;
  name: string;
  rule: string;
  earnedAt: Date;
}

async function viewsOf(db: Db, rows: BadgeRow[]): Promise<BadgeView[]> {
  const cats = new Map(
    await Promise.all(
      [...new Set(rows.filter((r) => r.scope).map((r) => r.scope))].map(async (id) => [id, (await categoryById(db, id))?.name ?? 'a category'] as const),
    ),
  );
  return rows
    .sort((a, b) => REVIEWER_BADGES.indexOf(a.badge) - REVIEWER_BADGES.indexOf(b.badge) || a.earnedAt.getTime() - b.earnedAt.getTime())
    .map((r) => ({ badge: r.badge, level: r.level, name: badgeName(r, cats.get(r.scope)), rule: BADGE_RULES[r.badge].rule, earnedAt: r.earnedAt }));
}

export async function badgesOf(db: Db, userId: string): Promise<BadgeView[]> {
  return viewsOf(db, await db.select().from(reviewerBadges).where(eq(reviewerBadges.userId, userId)));
}

/** What the reviewer's own page shows (R01): counts, badges and how far each next step is. */
export async function reviewerHome(deps: Pick<Deps, 'db' | 'now'>, userId: string) {
  const since = new Date(deps.now().getTime() - 30 * DAY);
  const [facts, rows, [recent]] = await Promise.all([
    reviewerFacts(deps.db, userId),
    deps.db.select().from(reviewerBadges).where(eq(reviewerBadges.userId, userId)),
    deps.db
      .select({ n: count() })
      .from(helpfulVotes)
      .innerJoin(reviews, eq(reviews.id, helpfulVotes.reviewId))
      .where(and(eq(reviews.authorId, userId), eq(reviews.status, 'published'), eq(helpfulVotes.helpful, true), eq(helpfulVotes.counted, true), gte(helpfulVotes.createdAt, since))),
  ]);
  const trusted = rows.find((r) => r.badge === 'trusted')?.level ?? 0;
  return { facts, badges: await viewsOf(deps.db, rows), progress: badgeProgress(facts, trusted), helpfulLately: recent?.n ?? 0 };
}

export type ReviewerHome = Awaited<ReturnType<typeof reviewerHome>>;

/** Takes away what no longer holds and lowers a level that dropped. Returns how many badges went. */
async function recheck(deps: Pick<Deps, 'db' | 'now'>, userId: string): Promise<number> {
  const now = deps.now();
  const met = badgesMet(await reviewerFacts(deps.db, userId));
  const stored = await deps.db.select().from(reviewerBadges).where(eq(reviewerBadges.userId, userId));
  let removed = 0;
  for (const s of stored) {
    const m = met.find((x) => same(x, s));
    const key = and(eq(reviewerBadges.userId, userId), eq(reviewerBadges.badge, s.badge), eq(reviewerBadges.scope, s.scope));
    if (!m) {
      await deps.db.delete(reviewerBadges).where(key);
      removed++;
    } else {
      await deps.db.update(reviewerBadges).set({ level: Math.min(s.level, m.level), checkedAt: now }).where(key);
    }
  }
  return removed;
}

/** Badges not checked for a month are checked again, so a badge never outlives its rule for long. */
export async function sweepBadges(deps: Pick<Deps, 'db' | 'now'>): Promise<number> {
  const due = await deps.db
    .selectDistinct({ userId: reviewerBadges.userId })
    .from(reviewerBadges)
    .where(lt(reviewerBadges.checkedAt, new Date(deps.now().getTime() - 30 * DAY)))
    .limit(200);
  let removed = 0;
  for (const { userId } of due) removed += await recheck(deps, userId);
  return removed;
}

export async function badgesExport(db: Db, userId: string) {
  return (await badgesOf(db, userId)).map((b) => ({ badge: b.name, earned: b.earnedAt.toISOString() }));
}

async function authorOf(deps: Deps, p: Record<string, unknown>): Promise<string | undefined> {
  let reviewId = typeof p.reviewId === 'string' ? p.reviewId : undefined;
  if (!reviewId && typeof p.decisionId === 'string') {
    const [d] = await deps.db.select({ reviewId: reviewDecisions.reviewId }).from(reviewDecisions).where(eq(reviewDecisions.id, p.decisionId)).limit(1);
    reviewId = d?.reviewId;
  }
  return reviewId ? (await repo.findById(deps.db, reviewId))?.authorId : undefined;
}

/**
 * A moderator's decision can take a badge away at once (a review removed ends Trusted). A vote only adds: helpful
 * counts move both ways all day, and a badge that comes and goes would mean nothing.
 */
const checkFor = (decided: boolean) => async (deps: Deps, p: Record<string, unknown>) => {
  const authorId = await authorOf(deps, p);
  if (!authorId) return;
  if (decided) await recheck(deps, authorId);
  await checkBadges(deps, authorId);
};

/** C22 and the note on their page. Its own event, so an email that fails is tried again. */
async function tellBadge(deps: Deps, p: Record<string, unknown>): Promise<void> {
  const { userId, ...b } = p as unknown as EarnedBadge & { userId: string };
  const [held] = await deps.db
    .select({ level: reviewerBadges.level })
    .from(reviewerBadges)
    .where(and(eq(reviewerBadges.userId, userId), eq(reviewerBadges.badge, b.badge), eq(reviewerBadges.scope, b.scope)))
    .limit(1);
  // Taken away since, or a higher level has its own event.
  if (held?.level !== b.level) return;
  const cat = b.scope ? (await categoryById(deps.db, b.scope))?.name : undefined;
  const name = badgeName(b, cat);
  await notify(deps.db, userId, { key: `badge:${b.badge}:${b.scope}:${b.level}`, kind: 'reviews', text: `You earned the ${name} badge.`, href: '/account/reviews' }, deps.now());
  const to = await recipientOf(deps, userId);
  if (to) await sendEmail(deps, to.email, 'C22', { firstName: to.firstName, badge: name, reason: badgeReason(b, cat) });
}

export const badgeHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.published': checkFor(false),
  'review.status_changed': checkFor(true),
  'review.decided': checkFor(true),
  'review.voted': checkFor(false),
  'badge.earned': tellBadge,
};
