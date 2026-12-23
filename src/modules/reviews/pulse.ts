/** How the review desk is doing, for its home page (O01), and where one review stands, for “Go to anything” (Z09). */
import { count, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { currentZone, lastDays } from '../../platform/zone';
import type { ReviewRow } from './repo';
import { reviewAppeals, reviewDecisions, reviewQueue, reviewReports, reviews } from './tables';

export const PULSE = { days: 14, fastHours: 24, windowDays: 30, target: 0.95 } as const;

export interface DeskPulse {
  /** Reviews written each day, oldest first, in the reader's time zone. */
  received: { day: string; n: number }[];
  decidedToday: number;
  /** Decisions today, per staff member. */
  byStaff: Map<string, number>;
  /** Reviews first decided in the window, and how many of them within PULSE.fastHours of being written. */
  firstDecided: number;
  fast: number;
}

export async function deskPulse(db: Db, now: Date): Promise<DeskPulse> {
  const zone = currentZone();
  const { days, starts } = lastDays(now, PULSE.days, zone);
  const day = sql<string>`to_char(${reviews.createdAt} at time zone ${zone}, 'YYYY-MM-DD')`;
  const since = new Date(now.getTime() - PULSE.windowDays * 86_400_000);
  // A review's first decision, not an appeal's or an edit's: that is the wait the writer felt.
  const first = db
    .select({ reviewId: reviewDecisions.reviewId, at: sql<Date>`min(${reviewDecisions.decidedAt})`.as('at') })
    .from(reviewDecisions)
    .where(isNull(reviewDecisions.appealId))
    .groupBy(reviewDecisions.reviewId)
    .as('first');
  const [perDay, today, speed] = await Promise.all([
    db
      .select({ day, n: count() })
      .from(reviews)
      .where(gte(reviews.createdAt, new Date(starts[0]!)))
      .groupBy(sql`1`),
    db
      .select({ by: reviewDecisions.decidedBy, n: count() })
      .from(reviewDecisions)
      .where(gte(reviewDecisions.decidedAt, new Date(starts[PULSE.days - 1]!)))
      .groupBy(reviewDecisions.decidedBy),
    db
      .select({
        all: count(),
        fast: sql<number>`count(*) filter (where ${first.at} <= ${reviews.createdAt} + make_interval(hours => ${PULSE.fastHours}))`.mapWith(Number),
      })
      .from(first)
      .innerJoin(reviews, eq(reviews.id, first.reviewId))
      .where(gte(first.at, since)),
  ]);
  const n = new Map(perDay.map((r) => [r.day, r.n]));
  const byStaff = new Map(today.filter((r) => r.by).map((r) => [r.by!, r.n]));
  return {
    received: days.map((d) => ({ day: d, n: n.get(d) ?? 0 })),
    decidedToday: today.reduce((t, r) => t + r.n, 0),
    byStaff,
    firstDecided: speed[0]?.all ?? 0,
    fast: speed[0]?.fast ?? 0,
  };
}

/** Where a review stands for the desk, found by a reference a member quotes: R- (review), D- (decision) or P- (appeal). */
interface DeskPlace {
  publicId: string;
  listingId: string;
  status: ReviewRow['status'];
  queue: { claimedBy: string | null; claimedUntil: Date | null; senior: boolean; notFor: string | null } | null;
  openReports: number;
}

export async function placeOf(db: Db, ref: string): Promise<DeskPlace | null> {
  const m = /^([RDP])-([0-9A-Z]{8})$/i.exec(ref.trim());
  if (!m) return null;
  const id = m[2]!.toLowerCase();
  const kind = m[1]!.toUpperCase();
  const byRef =
    kind === 'R'
      ? eq(reviews.publicId, id)
      : kind === 'D'
        ? inArray(reviews.id, db.select({ id: reviewDecisions.reviewId }).from(reviewDecisions).where(eq(reviewDecisions.publicId, id)))
        : inArray(reviews.id, db.select({ id: reviewAppeals.reviewId }).from(reviewAppeals).where(eq(reviewAppeals.publicId, id)));
  const [r] = await db
    .select({
      publicId: reviews.publicId,
      listingId: reviews.listingId,
      status: reviews.status,
      claimedBy: reviewQueue.claimedBy,
      claimedUntil: reviewQueue.claimedUntil,
      senior: reviewQueue.senior,
      notFor: reviewQueue.notFor,
      queued: reviewQueue.reviewId,
      openReports: sql<number>`(select count(*) from ${reviewReports} where ${reviewReports.reviewId} = ${reviews.id} and ${reviewReports.status} = 'open')`.mapWith(Number),
    })
    .from(reviews)
    .leftJoin(reviewQueue, eq(reviewQueue.reviewId, reviews.id))
    .where(byRef)
    .limit(1);
  if (!r) return null;
  return {
    publicId: r.publicId,
    listingId: r.listingId,
    status: r.status,
    queue: r.queued ? { claimedBy: r.claimedBy, claimedUntil: r.claimedUntil, senior: r.senior ?? false, notFor: r.notFor } : null,
    openReports: r.openReports,
  };
}
