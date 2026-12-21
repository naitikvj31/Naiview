/** Discovery use cases: the listing_stats read model and the data behind every buyer page. */
import { eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { type CategoryRow, categoryById, type ListingRow, listingById, listingsInCategory } from '../catalog';
import { publishedFacts } from '../reviews';
import { adjustedScore, avg, MIN_REVIEWS_FOR_AVERAGE, recencyWeight } from './domain';
import { listingStats, type SumCount } from './tables';

export type StatsRow = typeof listingStats.$inferSelect;

const DAY = 86_400_000;

/** Rebuilds one listing's stats from its live reviews, then re-ranks its category. Idempotent. */
export async function refreshListingStats(deps: Deps, listingId: string): Promise<void> {
  const { db } = deps;
  const now = deps.now();
  const facts = await publishedFacts(db, listingId);
  const stars: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  const parts: Record<string, SumCount> = {};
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

/** Recomputes the adjusted score of every listing in a category against the category mean. */
async function rerankCategory(db: Db, categoryId: string): Promise<void> {
  const members = await listingsInCategory(db, categoryId);
  if (members.length === 0) return;
  const ids = members.map((m) => m.id);
  const stats = await db.select().from(listingStats).where(inArray(listingStats.listingId, ids));
  const totalSum = stats.reduce((t, s) => t + s.ratingSum, 0);
  const totalCount = stats.reduce((t, s) => t + s.reviewCount, 0);
  const mean = totalCount > 0 ? totalSum / totalCount : 4;
  for (const s of stats) {
    const adjusted = Math.round(adjustedScore(s.weightedSum, s.weightTotal, mean) * 1000) / 1000;
    if (adjusted !== s.adjusted) await db.update(listingStats).set({ adjusted }).where(eq(listingStats.listingId, s.listingId));
  }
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

/** Category order: adjusted score, then review count, then name. Plan or spend never changes it. */
export function rank(items: Ranked[]): Ranked[] {
  return [...items].sort(
    (a, b) => (b.stats?.adjusted ?? 0) - (a.stats?.adjusted ?? 0) || b.count - a.count || a.listing.name.localeCompare(b.listing.name),
  );
}

export async function rankedCategory(db: Db, category: CategoryRow): Promise<Ranked[]> {
  const members = await listingsInCategory(db, category.id);
  const stats = await statsFor(db, members.map((m) => m.id));
  return rank(members.map((m) => toRanked(m, stats.get(m.id))));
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
