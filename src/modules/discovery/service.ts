/** Discovery use cases: the listing_stats read model and the data behind every buyer page. */
import { and, desc, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { type CategoryRow, categoryById, type ListingBrief, listingBriefs, type ListingRow, listingById, listingsByIds, publicListingIds } from '../catalog';
import { publishedFacts } from '../reviews';
import { adjustedScore, avg, MIN_REVIEWS_FOR_AVERAGE, recencyWeight } from './domain';
import { listingStats, type NeedCount, type SumCount } from './tables';

export type StatsRow = typeof listingStats.$inferSelect;

const DAY = 86_400_000;

/** Rebuilds one listing's stats from its live reviews, then re-ranks its category. Idempotent. */
export async function refreshListingStats(deps: Deps, listingId: string): Promise<void> {
  const { db } = deps;
  const now = deps.now();
  const facts = await publishedFacts(db, listingId);
  const stars: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  const parts: Record<string, SumCount> = {};
  const needs: Record<string, NeedCount> = {};
  const features: Record<string, NeedCount> = {};
  const sources: Record<string, SumCount> = {};
  let ratingSum = 0;
  let weightedSum = 0;
  let weightTotal = 0;
  let promoters = 0;
  let verified = 0;
  let last: Date | null = null;
  for (const f of facts) {
    ratingSum += f.rating;
    stars[f.rating - 1]! += 1;
    const age = f.publishedAt ? (now.getTime() - f.publishedAt.getTime()) / DAY : 0;
    const w = f.trustWeight * recencyWeight(age);
    weightedSum += w * f.rating;
    weightTotal += w;
    if (f.recommendScore >= 9) promoters += 1;
    if (f.verificationLevel >= 2) verified += 1;
    for (const [k, v] of Object.entries(f.parts)) {
      if (v > 0) {
        const p = (parts[k] ??= { sum: 0, count: 0 });
        p.sum += v;
        p.count += 1;
      }
    }
    for (const [id, works] of Object.entries(f.needAnswers)) {
      const n = (needs[id] ??= { yes: 0, total: 0 });
      n.total += 1;
      if (works) n.yes += 1;
    }
    for (const [name, up] of Object.entries(f.featureThumbs)) {
      const t = (features[name] ??= { yes: 0, total: 0 });
      t.total += 1;
      if (up) t.yes += 1;
    }
    const s = (sources[f.source] ??= { sum: 0, count: 0 });
    s.sum += f.rating;
    s.count += 1;
    if (f.publishedAt && (!last || f.publishedAt > last)) last = f.publishedAt;
  }
  const row = {
    listingId,
    reviewCount: facts.length,
    ratingSum,
    weightedSum: Math.round(weightedSum * 1000) / 1000,
    weightTotal: Math.round(weightTotal * 1000) / 1000,
    starCounts: stars,
    parts,
    needs,
    features,
    promoters,
    sources,
    verifiedCount: verified,
    lastReviewAt: last,
    updatedAt: now,
  };
  await db.insert(listingStats).values({ ...row, adjusted: 0 }).onConflictDoUpdate({ target: listingStats.listingId, set: row });
  const listing = await listingById(db, listingId);
  if (listing) await rerankCategory(db, listing.primaryCategoryId);
}

/** Recomputes the adjusted score of every listing in a category against the category mean, in one write. */
async function rerankCategory(db: Db, categoryId: string): Promise<void> {
  const stats = await db
    .select({ id: listingStats.listingId, ratingSum: listingStats.ratingSum, reviewCount: listingStats.reviewCount, weightedSum: listingStats.weightedSum, weightTotal: listingStats.weightTotal, adjusted: listingStats.adjusted })
    .from(listingStats)
    .where(inArray(listingStats.listingId, publicListingIds(db, categoryId)));
  const totalSum = stats.reduce((t, s) => t + s.ratingSum, 0);
  const totalCount = stats.reduce((t, s) => t + s.reviewCount, 0);
  const mean = totalCount > 0 ? totalSum / totalCount : 4;
  const moved = stats.flatMap((s) => {
    const adjusted = Math.round(adjustedScore(s.weightedSum, s.weightTotal, mean) * 1000) / 1000;
    return adjusted === s.adjusted ? [] : [{ id: s.id, adjusted }];
  });
  if (moved.length === 0) return;
  await db.execute(sql`
    update ${listingStats} set adjusted = m.adjusted
    from jsonb_to_recordset(${JSON.stringify(moved)}::text::jsonb) as m(id uuid, adjusted numeric)
    where ${listingStats.listingId} = m.id`);
}

export async function statsFor(db: Db, ids: string[]): Promise<Map<string, StatsRow>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(listingStats).where(inArray(listingStats.listingId, ids));
  return new Map(rows.map((r) => [r.listingId, r]));
}

export interface Ranked {
  listing: ListingRow;
  stats: StatsRow | undefined;
  /** Plain average, only when 3+ reviews (section 8). */
  avg: number | null;
  count: number;
}

export function toRanked(listing: ListingRow, stats: StatsRow | undefined): Ranked {
  const count = stats?.reviewCount ?? 0;
  return { listing, stats, count, avg: count >= MIN_REVIEWS_FOR_AVERAGE ? avg(stats!.ratingSum, count) : null };
}

/** A listing's place in its category: enough to sort, filter and count. `loadRanked` brings the rest for the few a page shows. */
export interface Place extends ListingBrief {
  count: number;
  avg: number | null;
  adjusted: number;
  lastReviewAt: Date | null;
}

/** Category order: adjusted score, then review count, then name. Plan or spend never changes it. */
function byRank(a: Place, b: Place): number {
  return b.adjusted - a.adjusted || b.count - a.count || a.name.localeCompare(b.name);
}

/** One category in rank order, or every public listing. */
export async function places(db: Db, categoryId?: string): Promise<Place[]> {
  const [briefs, stats] = await Promise.all([
    listingBriefs(db, categoryId),
    db
      .select({ id: listingStats.listingId, count: listingStats.reviewCount, sum: listingStats.ratingSum, adjusted: listingStats.adjusted, lastReviewAt: listingStats.lastReviewAt })
      .from(listingStats)
      .where(categoryId ? inArray(listingStats.listingId, publicListingIds(db, categoryId)) : undefined),
  ]);
  const byId = new Map(stats.map((s) => [s.id, s]));
  return briefs
    .map((l) => {
      const s = byId.get(l.id);
      const count = s?.count ?? 0;
      return { ...l, count, avg: count >= MIN_REVIEWS_FOR_AVERAGE ? avg(s!.sum, count) : null, adjusted: s?.adjusted ?? 0, lastReviewAt: s?.lastReviewAt ?? null };
    })
    .sort(byRank);
}

/** Reviewers' answers to these needs, one count per need, for every product of a category that has any. */
export async function needCounts(db: Db, categoryId: string, needIds: string[]): Promise<Map<string, (NeedCount | undefined)[]>> {
  if (needIds.length === 0) return new Map();
  const picked = sql.join(needIds.map((id) => sql`${listingStats.needs}->${id}::text`), sql`, `);
  const rows = await db
    .select({ id: listingStats.listingId, counts: sql<(NeedCount | null)[]>`jsonb_build_array(${picked})` })
    .from(listingStats)
    .where(and(inArray(listingStats.listingId, publicListingIds(db, categoryId)), sql`${listingStats.needs} <> '{}'`));
  return new Map(rows.map((r) => [r.id, r.counts.map((n) => n ?? undefined)]));
}

/** Every product's answers, for the sitemap. */
export async function answersByNeed(db: Db): Promise<Map<string, Record<string, NeedCount>>> {
  const rows = await db.select({ id: listingStats.listingId, needs: listingStats.needs }).from(listingStats).where(sql`${listingStats.needs} <> '{}'`);
  return new Map(rows.map((r) => [r.id, r.needs]));
}

/** Whole listings with their stats, in the order of the ids. */
export async function loadRanked(db: Db, ids: string[]): Promise<Ranked[]> {
  const [rows, stats] = await Promise.all([listingsByIds(db, ids), statsFor(db, ids)]);
  const byId = new Map(rows.map((l) => [l.id, l]));
  return ids.flatMap((id) => {
    const l = byId.get(id);
    return l ? [toRanked(l, stats.get(id))] : [];
  });
}

/** The highest ranked listings across every category that have enough reviews for a rating. */
export async function topRated(db: Db, limit: number): Promise<Ranked[]> {
  const top = await db
    .select({ id: listingStats.listingId })
    .from(listingStats)
    .where(and(gte(listingStats.reviewCount, MIN_REVIEWS_FOR_AVERAGE), inArray(listingStats.listingId, publicListingIds(db))))
    .orderBy(desc(listingStats.adjusted), desc(listingStats.reviewCount), listingStats.listingId)
    .limit(limit);
  return loadRanked(db, top.map((t) => t.id));
}

export async function categoryOf(db: Db, listing: ListingRow): Promise<CategoryRow | undefined> {
  return categoryById(db, listing.primaryCategoryId);
}

/** Total live reviews across NaiView, for the home page. */
export async function totals(db: Db): Promise<{ reviews: number; listings: number }> {
  const rows = await db
    .select({ reviews: sql<number>`coalesce(sum(${listingStats.reviewCount}), 0)::int`, listings: sql<number>`count(*)::int` })
    .from(listingStats);
  return { reviews: rows[0]?.reviews ?? 0, listings: rows[0]?.listings ?? 0 };
}
