/** Reviews' database access. Only this module touches the reviews schema. */
import { and, asc, count, countDistinct, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, notExists, notInArray, or, type SQLWrapper, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import { isPublicId } from './domain';
import type { Db } from '../../platform/db/client';
import type { ExtraAnswer } from './question-rules';
import { type PartRatings, reviewQueue, reviewReports, reviews, reviewStatusHistory, type ReviewStatus, vendorReplies, vendorReplyVersions } from './tables';

export type ReviewRow = typeof reviews.$inferSelect;
export type ReplyRow = typeof vendorReplies.$inferSelect;

/** Shown on public pages and counted in scores. A flagged review, hidden while a person checks a report, is not (section 26). */
export const LIVE: ReviewStatus[] = ['published'];
export const isLive = (status: ReviewStatus): boolean => LIVE.includes(status);

export async function insertReview(db: Db, row: typeof reviews.$inferInsert): Promise<void> {
  await db.insert(reviews).values(row);
}

export async function recordStatus(
  db: Db,
  e: { reviewId: string; from: ReviewStatus | null; to: ReviewStatus; actorId: string | null; actorKind: 'user' | 'system' | 'staff'; reasonCode?: string | null },
  now: Date,
): Promise<void> {
  await db.insert(reviewStatusHistory).values({
    id: uuidv7(now.getTime()),
    reviewId: e.reviewId,
    fromStatus: e.from,
    toStatus: e.to,
    actorId: e.actorId,
    actorKind: e.actorKind,
    reasonCode: e.reasonCode ?? null,
    at: now,
  });
}

export async function updateReview(db: Db, id: string, set: Partial<typeof reviews.$inferInsert>): Promise<void> {
  await db.update(reviews).set(set).where(eq(reviews.id, id));
}

/** The review, held until the transaction ends, so its words can't change between reading and writing them. */
export async function lockReview(tx: Db, id: string): Promise<ReviewRow | undefined> {
  return (await tx.select().from(reviews).where(eq(reviews.id, id)).limit(1).for('update'))[0];
}

/** Updates the review only if it still has this status. Returns whether it did. */
export async function updateIfStatus(db: Db, id: string, status: ReviewStatus, set: Partial<typeof reviews.$inferInsert>): Promise<boolean> {
  const rows = await db.update(reviews).set(set).where(and(eq(reviews.id, id), eq(reviews.status, status))).returning({ id: reviews.id });
  return rows.length > 0;
}

export async function findOpenByAuthor(db: Db, listingId: string, authorId: string): Promise<ReviewRow | undefined> {
  return (
    await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.listingId, listingId), eq(reviews.authorId, authorId), ne(reviews.status, 'withdrawn')))
      .limit(1)
  )[0];
}

/** Products this member has a review of, in any state but withdrawn: one review per product. */
export async function reviewedListingIds(db: Db, authorId: string): Promise<string[]> {
  return (await db.selectDistinct({ id: reviews.listingId }).from(reviews).where(and(eq(reviews.authorId, authorId), ne(reviews.status, 'withdrawn')))).map((r) => r.id);
}

/** The product of the person's newest review, withdrawn ones left out: account recovery asks about it (J09). */
export async function latestReviewedListing(db: Db, authorId: string): Promise<string | null> {
  const [row] = await db.select({ id: reviews.listingId }).from(reviews).where(and(eq(reviews.authorId, authorId), ne(reviews.status, 'withdrawn'))).orderBy(desc(reviews.createdAt)).limit(1);
  return row?.id ?? null;
}

/** Undefined for anything that is not a public id, without asking the database. */
export async function findByPublicId(db: Db, publicId: string | undefined): Promise<ReviewRow | undefined> {
  if (!isPublicId(publicId)) return undefined;
  return (await db.select().from(reviews).where(eq(reviews.publicId, publicId)).limit(1))[0];
}

/** Marks a review as written through a business's invite. Only an organic review changes; returns whether it did. */
export async function setInvited(db: Db, id: string, now: Date): Promise<boolean> {
  const rows = await db.update(reviews).set({ source: 'invited', updatedAt: now }).where(and(eq(reviews.id, id), eq(reviews.source, 'organic'))).returning({ id: reviews.id });
  return rows.length > 0;
}

export async function findById(db: Db, id: string): Promise<ReviewRow | undefined> {
  return (await db.select().from(reviews).where(eq(reviews.id, id)).limit(1))[0];
}

export async function findReport(db: Db, id: string): Promise<ReportRow | undefined> {
  return (await db.select().from(reviewReports).where(eq(reviewReports.id, id)).limit(1))[0];
}

export async function listByAuthor(db: Db, authorId: string): Promise<ReviewRow[]> {
  return db.select().from(reviews).where(eq(reviews.authorId, authorId)).orderBy(desc(reviews.createdAt));
}

/** Recent texts of other reviews of the same listing, for near-duplicate checks. */
export async function otherTexts(db: Db, listingId: string, excludeId: string, limit = 300): Promise<string[]> {
  const rows = await db
    .select({ a: reviews.likesText, b: reviews.dislikesText, c: reviews.problemText })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), ne(reviews.id, excludeId)))
    .orderBy(desc(reviews.createdAt))
    .limit(limit);
  return rows.map((r) => `${r.a}\n${r.b}\n${r.c}`);
}

export async function countByAuthorsSince(db: Db, listingId: string, authorIds: string[], since: Date): Promise<number> {
  if (authorIds.length === 0) return 0;
  const rows = await db
    .select({ n: count() })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.authorId, authorIds), gt(reviews.createdAt, since)));
  return rows[0]?.n ?? 0;
}

/** Other accounts that sent a review of anything from this network since then: a review farm shows up here. */
export async function countNetworkAuthorsSince(db: Db, ipPrefixHash: string, excludeAuthor: string, since: Date): Promise<number> {
  const [row] = await db
    .select({ n: countDistinct(reviews.authorId) })
    .from(reviews)
    .where(and(eq(reviews.ipPrefixHash, ipPrefixHash), ne(reviews.authorId, excludeAuthor), gt(reviews.createdAt, since)));
  return Number(row?.n ?? 0);
}

export async function countByNetworkSince(db: Db, listingId: string, ipPrefixHash: string, excludeAuthor: string, since: Date): Promise<number> {
  const rows = await db
    .select({ n: count() })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), eq(reviews.ipPrefixHash, ipPrefixHash), ne(reviews.authorId, excludeAuthor), gt(reviews.createdAt, since)));
  return rows[0]?.n ?? 0;
}

export interface ReviewFact {
  rating: number;
  parts: PartRatings;
  needAnswers: Record<string, boolean>;
  featureThumbs: Record<string, boolean>;
  recommendScore: number;
  source: string;
  verificationLevel: number;
  trustWeight: number;
  companySizeBand: string | null;
  publishedAt: Date | null;
}

export async function publishedFacts(db: Db, listingId: string): Promise<ReviewFact[]> {
  return db
    .select({
      rating: reviews.rating,
      parts: reviews.parts,
      needAnswers: reviews.needAnswers,
      featureThumbs: reviews.featureThumbs,
      recommendScore: reviews.recommendScore,
      source: reviews.source,
      verificationLevel: reviews.verificationLevel,
      trustWeight: reviews.trustWeight,
      companySizeBand: reviews.companySizeBand,
      publishedAt: reviews.publishedAt,
    })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.status, LIVE)));
}

export interface MapFact {
  listingId: string;
  rating: number;
  parts: PartRatings;
  verificationLevel: number;
  trustWeight: number;
  companySizeBand: string | null;
  publishedAt: Date;
}

/** Live reviews of these listings published from `since`, for the Trust Map. */
export async function mapFacts(db: Db, listingIds: string[], since: Date): Promise<MapFact[]> {
  if (listingIds.length === 0) return [];
  const rows = await db
    .select({
      listingId: reviews.listingId,
      rating: reviews.rating,
      parts: reviews.parts,
      verificationLevel: reviews.verificationLevel,
      trustWeight: reviews.trustWeight,
      companySizeBand: reviews.companySizeBand,
      publishedAt: reviews.publishedAt,
    })
    .from(reviews)
    .where(and(inArray(reviews.listingId, listingIds), inArray(reviews.status, LIVE), gte(reviews.publishedAt, since)));
  return rows.map((r) => ({ ...r, publishedAt: r.publishedAt! }));
}

export interface InsightFact {
  id: string;
  rating: number;
  /** A plain object type, so callers can read it by any key. */
  parts: { [K in keyof PartRatings]: number };
  needAnswers: Record<string, boolean>;
  featureThumbs: Record<string, boolean>;
  extraAnswers: ExtraAnswer[];
  recommendScore: number;
  source: string;
  companySizeBand: string | null;
  publishedAt: Date;
}

/** Live reviews of a listing published from `since`, for the business's insights page (K10). */
export async function liveSince(db: Db, listingId: string, since: Date): Promise<InsightFact[]> {
  const rows = await db
    .select({
      id: reviews.id,
      rating: reviews.rating,
      parts: reviews.parts,
      needAnswers: reviews.needAnswers,
      featureThumbs: reviews.featureThumbs,
      extraAnswers: reviews.extraAnswers,
      recommendScore: reviews.recommendScore,
      source: reviews.source,
      companySizeBand: reviews.companySizeBand,
      publishedAt: reviews.publishedAt,
    })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.status, LIVE), gte(reviews.publishedAt, since)));
  return rows.map((r) => ({ ...r, publishedAt: r.publishedAt! }));
}

/** How many of these reviews are live now. */
/** A listing's live reviews and their average, worked out as its product page does. */
export async function ratingOf(db: Db, listingId: string): Promise<{ avg: number | null; count: number }> {
  const [row] = await db
    .select({ n: count(), sum: sql<number>`coalesce(sum(${reviews.rating}), 0)::int` })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.status, LIVE)));
  const n = row?.n ?? 0;
  return { count: n, avg: n ? Math.round((row!.sum / n) * 10) / 10 : null };
}

export async function countLive(db: Db, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const [row] = await db.select({ n: count() }).from(reviews).where(and(inArray(reviews.id, ids), inArray(reviews.status, LIVE)));
  return row?.n ?? 0;
}

/** Public ids and states of these reviews, for desk links. */
export async function publicIdsOf(db: Db, ids: string[]): Promise<{ id: string; publicId: string; status: ReviewStatus }[]> {
  if (!ids.length) return [];
  return db.select({ id: reviews.id, publicId: reviews.publicId, status: reviews.status }).from(reviews).where(inArray(reviews.id, ids));
}

/** The reviews these public ids name, with where each stands. Unknown ids are left out. */
export async function byPublicIds(db: Db, publicIds: string[]): Promise<{ publicId: string; status: ReviewStatus; listingId: string }[]> {
  if (!publicIds.length) return [];
  return db.select({ publicId: reviews.publicId, status: reviews.status, listingId: reviews.listingId }).from(reviews).where(inArray(reviews.publicId, publicIds));
}

/** Which of these reviews are live now. */
export async function liveAmong(db: Db, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  return (await db.select({ id: reviews.id }).from(reviews).where(and(inArray(reviews.id, ids), inArray(reviews.status, LIVE)))).map((r) => r.id);
}

export type SortKey = 'recent' | 'helpful' | 'highest' | 'lowest';

export interface ListOpts {
  page: number;
  perPage: number;
  sort: SortKey;
  source?: 'organic' | 'invited' | 'incentivized';
  rating?: number;
  /** This many stars or more: the reviews widget's filter. */
  minRating?: number;
  /** Only reviews the business has not answered yet. */
  unanswered?: boolean;
  /** Only reviews with checked proof: a work email, an invoice or a screenshot. */
  verified?: boolean;
  /** Only reviewers from companies of these sizes; a review that didn't say is left out. */
  sizeBands?: readonly string[];
  /** The visitor's country: reviews a government order hides there are left out. */
  country?: string | null;
}

/** Shown in this country: not hidden there by an order. */
const shownIn = (country: string | null | undefined) => (country ? or(isNull(reviews.withheldIn), ne(reviews.withheldIn, country)) : undefined);

/**
 * One page of live reviews, with how many match and their star total, so a filtered list can give its own average.
 * `withheld` counts matches an order hides in some country: then the page differs by country and mustn't be shared.
 * `hiddenHere` counts the ones hidden in the visitor's country.
 */
export async function listPublished(
  db: Db,
  listingId: string,
  o: ListOpts,
): Promise<{ items: ReviewRow[]; total: number; ratingSum: number; withheld: number; hiddenHere: number }> {
  const where = and(
    eq(reviews.listingId, listingId),
    inArray(reviews.status, LIVE),
    o.source ? eq(reviews.source, o.source) : undefined,
    o.rating ? eq(reviews.rating, o.rating) : undefined,
    o.minRating ? gte(reviews.rating, o.minRating) : undefined,
    o.verified ? gte(reviews.verificationLevel, 2) : undefined,
    o.sizeBands ? inArray(reviews.companySizeBand, [...o.sizeBands]) : undefined,
    o.unanswered
      ? notExists(db.select({ id: vendorReplies.id }).from(vendorReplies).where(and(eq(vendorReplies.reviewId, reviews.id), eq(vendorReplies.status, 'published'))))
      : undefined,
  );
  const order =
    o.sort === 'helpful'
      ? [desc(reviews.helpfulCount), desc(reviews.publishedAt)]
      : o.sort === 'highest'
        ? [desc(reviews.rating), desc(reviews.publishedAt)]
        : o.sort === 'lowest'
          ? [asc(reviews.rating), desc(reviews.publishedAt)]
          : [desc(reviews.publishedAt)];
  // Two queries sent together. A window count would drag every review of the product through memory to show ten.
  const shown = shownIn(o.country) ?? sql`true`;
  const [items, [n]] = await Promise.all([
    db.select().from(reviews).where(and(where, shownIn(o.country))).orderBy(...order).limit(o.perPage).offset((o.page - 1) * o.perPage),
    db
      .select({
        total: sql<number>`count(*) filter (where ${shown})`.mapWith(Number),
        ratingSum: sql<number>`coalesce(sum(${reviews.rating}) filter (where ${shown}), 0)`.mapWith(Number),
        withheld: sql<number>`count(${reviews.withheldIn})`.mapWith(Number),
        hiddenHere: sql<number>`count(*) filter (where ${reviews.withheldIn} = ${o.country ?? ''})`.mapWith(Number),
      })
      .from(reviews)
      .where(where),
  ]);
  return { items, total: n?.total ?? 0, ratingSum: n?.ratingSum ?? 0, withheld: n?.withheld ?? 0, hiddenHere: n?.hiddenHere ?? 0 };
}

/** One page of live reviews, newest first, starting after a review the last page ended on: new ones never shift it. */
export async function publishedPage(
  db: Db,
  listingId: string,
  o: { stars?: number; from?: Date; before?: Date; country: string | null; after?: { at: Date; publicId: string }; limit: number },
): Promise<{ items: ReviewRow[]; more: boolean }> {
  const rows = await db
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.listingId, listingId),
        inArray(reviews.status, LIVE),
        shownIn(o.country),
        o.stars ? eq(reviews.rating, o.stars) : undefined,
        o.from ? gte(reviews.publishedAt, o.from) : undefined,
        o.before ? lt(reviews.publishedAt, o.before) : undefined,
        o.after ? or(lt(reviews.publishedAt, o.after.at), and(eq(reviews.publishedAt, o.after.at), lt(reviews.publicId, o.after.publicId))) : undefined,
      ),
    )
    .orderBy(desc(reviews.publishedAt), desc(reviews.publicId))
    .limit(o.limit + 1);
  return { items: rows.slice(0, o.limit), more: rows.length > o.limit };
}

/** The public notes left where this listing's reviews were removed, newest first. */
export async function removedNotes(db: Db, listingId: string, limit = 5): Promise<string[]> {
  const rows = await db
    .select({ note: reviews.publicNote })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), eq(reviews.status, 'removed'), isNotNull(reviews.publicNote)))
    .orderBy(desc(reviews.updatedAt))
    .limit(limit);
  return rows.map((r) => r.note!);
}

/** How many reviews, in any state, answer each need. A need someone has answered keeps its place in the catalog. */
export async function needAnswerCounts(db: Db, listingIds: SQLWrapper, needIds: string[]): Promise<Map<string, number>> {
  if (!needIds.length) return new Map();
  const cols = Object.fromEntries(needIds.map((id, i) => [`n${i}`, sql<number>`count(*) filter (where ${reviews.needAnswers} ? ${id})`.mapWith(Number)]));
  const [row] = await db.select(cols).from(reviews).where(inArray(reviews.listingId, listingIds));
  return new Map(needIds.map((id, i) => [id, row?.[`n${i}`] ?? 0]));
}

/** Live reviews of a listing, and how many still have no published reply: one query for the business inbox. */
export async function replyCounts(db: Db, listingId: string): Promise<{ all: number; needs: number }> {
  const [row] = await db
    .select({ all: sql<number>`count(*)`.mapWith(Number), needs: sql<number>`count(*) filter (where ${isNull(vendorReplies.id)})`.mapWith(Number) })
    .from(reviews)
    .leftJoin(vendorReplies, and(eq(vendorReplies.reviewId, reviews.id), eq(vendorReplies.status, 'published')))
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.status, LIVE)));
  return { all: row?.all ?? 0, needs: row?.needs ?? 0 };
}

/** Review counts per status for a set of listings (business dashboard). */
export async function statusCounts(db: Db, listingIds: string[]): Promise<Record<string, Record<string, number>>> {
  if (listingIds.length === 0) return {};
  const rows = await db
    .select({ listingId: reviews.listingId, status: reviews.status, n: count() })
    .from(reviews)
    .where(inArray(reviews.listingId, listingIds))
    .groupBy(reviews.listingId, reviews.status);
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) (out[r.listingId] ??= {})[r.status] = r.n;
  return out;
}

/** Published replies for a set of reviews, by review id. */
export async function repliesFor(db: Db, reviewIds: string[]): Promise<Map<string, ReplyRow>> {
  if (reviewIds.length === 0) return new Map();
  const rows = await db.select().from(vendorReplies).where(and(inArray(vendorReplies.reviewId, reviewIds), eq(vendorReplies.status, 'published')));
  return new Map(rows.map((r) => [r.reviewId, r]));
}

export async function replyOf(db: Db, reviewId: string): Promise<ReplyRow | undefined> {
  const [row] = await db.select().from(vendorReplies).where(eq(vendorReplies.reviewId, reviewId));
  return row;
}

/** Writes the reply (new or edited) and keeps the version. Run inside a transaction. */
export async function writeReply(
  db: Db,
  r: { existing: ReplyRow | undefined; reviewId: string; listingId: string; vendorId: string; vendorName: string; body: string; authorId: string },
  now: Date,
): Promise<string> {
  let replyId: string;
  if (r.existing) {
    replyId = r.existing.id;
    await db.update(vendorReplies).set({ body: r.body, status: 'published', editedAt: now, vendorName: r.vendorName }).where(eq(vendorReplies.id, replyId));
  } else {
    replyId = uuidv7(now.getTime());
    await db.insert(vendorReplies).values({ id: replyId, reviewId: r.reviewId, listingId: r.listingId, vendorId: r.vendorId, vendorName: r.vendorName, body: r.body, status: 'published', createdAt: now });
  }
  await db.insert(vendorReplyVersions).values({ id: uuidv7(now.getTime()), replyId, body: r.body, authorId: r.authorId, at: now });
  return replyId;
}

/** Publish and first-reply times of a listing's live reviews since a date, for the reply rate. */
export async function replyTimes(db: Db, listingId: string, since: Date): Promise<{ publishedAt: Date; repliedAt: Date | null }[]> {
  const rows = await db
    .select({ publishedAt: reviews.publishedAt, repliedAt: vendorReplies.createdAt })
    .from(reviews)
    .leftJoin(vendorReplies, and(eq(vendorReplies.reviewId, reviews.id), eq(vendorReplies.status, 'published')))
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.status, LIVE), gt(reviews.publishedAt, since)));
  return rows.flatMap((r) => (r.publishedAt ? [{ publishedAt: r.publishedAt, repliedAt: r.repliedAt }] : []));
}

/** Verified live reviews published in [from, to), with their first published reply, for the awards (W07). */
export async function awardFacts(db: Db, from: Date, to: Date, listingId?: string) {
  const rows = await db
    .select({
      listingId: reviews.listingId,
      rating: reviews.rating,
      parts: reviews.parts,
      recommendScore: reviews.recommendScore,
      level: reviews.verificationLevel,
      publishedAt: reviews.publishedAt,
      repliedAt: vendorReplies.createdAt,
    })
    .from(reviews)
    .leftJoin(vendorReplies, and(eq(vendorReplies.reviewId, reviews.id), eq(vendorReplies.status, 'published')))
    .where(
      and(listingId ? eq(reviews.listingId, listingId) : undefined, inArray(reviews.status, LIVE), gte(reviews.verificationLevel, 2), gte(reviews.publishedAt, from), lt(reviews.publishedAt, to)),
    );
  return rows.map((r) => ({ ...r, parts: r.parts as unknown as Record<string, number>, publishedAt: r.publishedAt! }));
}

export type ReportRow = typeof reviewReports.$inferSelect;

export async function reportBy(db: Db, reviewId: string, reporterId: string): Promise<ReportRow | undefined> {
  return (await db.select().from(reviewReports).where(and(eq(reviewReports.reviewId, reviewId), eq(reviewReports.reporterId, reporterId))).limit(1))[0];
}

/** Adds a report unless this person already reported this review; returns it only when added. */
export async function insertReport(db: Db, row: typeof reviewReports.$inferInsert): Promise<ReportRow | undefined> {
  return (await db.insert(reviewReports).values(row).onConflictDoNothing().returning())[0];
}

/** A public profile's reviews (B07): live ones written under the name the profile shows, newest first. */
export async function liveUnderName(db: Db, authorId: string, name: string, limit: number, country: string | null): Promise<ReviewRow[]> {
  return db
    .select()
    .from(reviews)
    .where(and(eq(reviews.authorId, authorId), inArray(reviews.status, LIVE), eq(reviews.displayName, name), shownIn(country)))
    .orderBy(desc(reviews.publishedAt))
    .limit(limit);
}

/** Products with a live review by this person, so their pages can be refreshed when the person's profile changes. */
export async function liveListingIdsOf(db: Db, authorId: string): Promise<string[]> {
  const rows = await db.selectDistinct({ id: reviews.listingId }).from(reviews).where(and(eq(reviews.authorId, authorId), inArray(reviews.status, LIVE)));
  return rows.map((r) => r.id);
}

/** Which of these people have a live review of the listing, for "Reviewed {product}" beside their answers. */
export async function liveReviewersOf(db: Db, listingId: string, authorIds: string[]): Promise<Set<string>> {
  if (!authorIds.length) return new Set();
  const rows = await db
    .selectDistinct({ id: reviews.authorId })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.authorId, authorIds), inArray(reviews.status, LIVE)));
  return new Set(rows.map((r) => r.id));
}

/** The same for several listings at once, as "author listing". */
export async function liveReviewPairs(db: Db, listingIds: string[], authorIds: string[]): Promise<Set<string>> {
  if (!authorIds.length || !listingIds.length) return new Set();
  const rows = await db
    .selectDistinct({ author: reviews.authorId, listing: reviews.listingId })
    .from(reviews)
    .where(and(inArray(reviews.listingId, listingIds), inArray(reviews.authorId, authorIds), inArray(reviews.status, LIVE)));
  return new Set(rows.map((r) => `${r.author} ${r.listing}`));
}

/** The business dashboard's review numbers (screen S03), from two small grouped counts over live reviews. */
export interface ReviewPulse {
  live: number;
  ratingSum: number;
  verified: number;
  last30: number;
  prev30: number;
  last90: number;
  /** Live reviews published in each of the last 12 seven-day stretches, oldest first. */
  weeks: number[];
}

const DAY_MS = 86_400_000;

export async function reviewPulse(db: Db, listingId: string, now: Date): Promise<ReviewPulse> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const live = and(eq(reviews.listingId, listingId), inArray(reviews.status, LIVE));
  const start = ago(84);
  const week = sql<number>`floor((extract(epoch from ${reviews.publishedAt}) - ${start.getTime() / 1000}) / ${7 * 86_400})::int`;
  const [[t], byWeek] = await Promise.all([
    db
      .select({
        live: sql<number>`count(*)::int`,
        ratingSum: sql<number>`coalesce(sum(${reviews.rating}), 0)::int`,
        verified: sql<number>`count(*) filter (where ${reviews.verificationLevel} >= 2)::int`,
        last30: sql<number>`count(*) filter (where ${reviews.publishedAt} >= ${ago(30)})::int`,
        prev30: sql<number>`count(*) filter (where ${reviews.publishedAt} >= ${ago(60)} and ${reviews.publishedAt} < ${ago(30)})::int`,
        last90: sql<number>`count(*) filter (where ${reviews.publishedAt} >= ${ago(90)})::int`,
      })
      .from(reviews)
      .where(live),
    db.select({ w: week, n: count() }).from(reviews).where(and(live, gte(reviews.publishedAt, start))).groupBy(sql`1`),
  ]);
  const weeks = Array.from({ length: 12 }, () => 0);
  for (const r of byWeek) if (r.w >= 0 && r.w < 12) weeks[r.w] = Number(r.n);
  return { live: Number(t?.live ?? 0), ratingSum: Number(t?.ratingSum ?? 0), verified: Number(t?.verified ?? 0), last30: Number(t?.last30 ?? 0), prev30: Number(t?.prev30 ?? 0), last90: Number(t?.last90 ?? 0), weeks };
}

/** A product's week for G03: reviews that went live in it, and the live reviews' rating now and before it. */
export async function weekFacts(db: Db, listingId: string, from: Date, to: Date): Promise<{ fresh: number; live: number; ratingSum: number; before: number; ratingBefore: number }> {
  const [t] = await db
    .select({
      fresh: sql<number>`count(*) filter (where ${reviews.publishedAt} >= ${from} and ${reviews.publishedAt} < ${to})::int`,
      live: sql<number>`count(*)::int`,
      ratingSum: sql<number>`coalesce(sum(${reviews.rating}), 0)::int`,
      before: sql<number>`count(*) filter (where ${reviews.publishedAt} < ${from})::int`,
      ratingBefore: sql<number>`coalesce(sum(${reviews.rating}) filter (where ${reviews.publishedAt} < ${from}), 0)::int`,
    })
    .from(reviews)
    .where(and(eq(reviews.listingId, listingId), inArray(reviews.status, LIVE)));
  return { fresh: Number(t?.fresh ?? 0), live: Number(t?.live ?? 0), ratingSum: Number(t?.ratingSum ?? 0), before: Number(t?.before ?? 0), ratingBefore: Number(t?.ratingBefore ?? 0) };
}

/**
 * Reviews from a network that `network` or more accounts used, or a device `device` or more accounts used, since a
 * time (F02). Drafts and withdrawn reviews don't count. The Trust desk groups them; see trust's `findClusters`.
 */
export async function sharedPlaceReviews(db: Db, since: Date, min: { network: number; device: number }) {
  const counted = and(gte(reviews.createdAt, since), notInArray(reviews.status, ['draft', 'withdrawn']));
  const nets = db.select({ h: reviews.ipPrefixHash }).from(reviews).where(and(counted, isNotNull(reviews.ipPrefixHash))).groupBy(reviews.ipPrefixHash).having(sql`count(distinct ${reviews.authorId}) >= ${min.network}`);
  const devices = db.select({ h: reviews.deviceHash }).from(reviews).where(and(counted, isNotNull(reviews.deviceHash))).groupBy(reviews.deviceHash).having(sql`count(distinct ${reviews.authorId}) >= ${min.device}`);
  return db
    .select({
      publicId: reviews.publicId,
      listingId: reviews.listingId,
      authorId: reviews.authorId,
      displayName: reviews.displayName,
      rating: reviews.rating,
      status: reviews.status,
      createdAt: reviews.createdAt,
      ipPrefixHash: reviews.ipPrefixHash,
      deviceHash: reviews.deviceHash,
      appealing: sql<boolean>`exists (select 1 from ${reviewQueue} where ${reviewQueue.reviewId} = ${reviews.id} and ${reviewQueue.kind} = 'appeal')`,
    })
    .from(reviews)
    .where(and(counted, or(inArray(reviews.ipPrefixHash, nets), inArray(reviews.deviceHash, devices))));
}

/** Each review's status, by id (O02: what became of the reviews a rule hit). */
export async function statusesByIds(db: Db, ids: string[]): Promise<Map<string, ReviewStatus>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: reviews.id, status: reviews.status }).from(reviews).where(inArray(reviews.id, ids));
  return new Map(rows.map((r) => [r.id, r.status]));
}

export interface SourceCount {
  listingId: string;
  source: string;
  n: number;
  sum: number;
  /** Of these, published since `recent`. */
  recent: number;
}

/** Live reviews per listing and source published since `since` (Z07). */
export async function sourceCounts(db: Db, since: Date, recent: Date): Promise<SourceCount[]> {
  return db
    .select({
      listingId: reviews.listingId,
      source: reviews.source,
      n: sql<number>`count(*)::int`,
      sum: sql<number>`coalesce(sum(${reviews.rating}), 0)::int`,
      recent: sql<number>`count(*) filter (where ${reviews.publishedAt} >= ${recent})::int`,
    })
    .from(reviews)
    .where(and(inArray(reviews.status, LIVE), gte(reviews.publishedAt, since)))
    .groupBy(reviews.listingId, reviews.source);
}

/** Every live review by source (Z07). */
export async function sourceTotals(db: Db): Promise<{ source: string; n: number; sum: number }[]> {
  return db
    .select({ source: reviews.source, n: sql<number>`count(*)::int`, sum: sql<number>`coalesce(sum(${reviews.rating}), 0)::int` })
    .from(reviews)
    .where(inArray(reviews.status, LIVE))
    .groupBy(reviews.source);
}

/** The month so far, for the admin home (Z01): published, waiting for a decision now, and not published. */
export async function monthReviews(db: Db, from: Date): Promise<{ published: number; waiting: number; notPublished: number }> {
  const [p, w, n] = await Promise.all([
    db.select({ n: count() }).from(reviews).where(and(eq(reviews.status, 'published'), gte(reviews.publishedAt, from))),
    db.select({ n: count() }).from(reviews).where(and(inArray(reviews.status, ['submitted', 'screening', 'in_review', 'needs_info', 'flagged']), gte(reviews.createdAt, from))),
    db.select({ n: countDistinct(reviewStatusHistory.reviewId) }).from(reviewStatusHistory).where(and(eq(reviewStatusHistory.toStatus, 'rejected'), gte(reviewStatusHistory.at, from))),
  ]);
  return { published: Number(p[0]?.n ?? 0), waiting: Number(w[0]?.n ?? 0), notPublished: Number(n[0]?.n ?? 0) };
}
