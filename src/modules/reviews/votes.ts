/**
 * Helpful votes (section 49): one per person per review, which they can change or take back. A vote that comes with
 * others from one network or one device, or from the business's own team network, is kept but not counted.
 */
import { and, count, eq, gt, inArray, isNotNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { emit, hitLimit } from '../../platform/store';
import { type ListingRow, listingsByIds } from '../catalog';
import { teamsOnNetwork } from '../trust';
import { isOwnCompany } from './domain';
import { isLive, type ReviewRow } from './repo';
import { helpfulVotes, reviews } from './tables';

export type Vote = 'yes' | 'no';

const VOTES_PER_HOUR = 60;
/** Counted votes on one review from one network in a day. Offices and phone networks are shared, so a few count. */
const NETWORK_VOTES_PER_DAY = 3;
const DAY = 86_400_000;
const SIGNAL_DAYS = 30;

export type VoteResult =
  | { kind: 'ok'; vote: Vote | null; yes: number; no: number }
  | { kind: 'not_live' }
  | { kind: 'own' }
  | { kind: 'business' }
  | { kind: 'too_many'; retryAfterSec: number };

export async function castVote(
  deps: Deps,
  input: { review: ReviewRow; listing: ListingRow; viewer: Viewer; vote: Vote | null; ipPrefix: string; deviceId: string | null; teams: string[] },
): Promise<VoteResult> {
  const { review, listing, viewer } = input;
  if (!isLive(review.status)) return { kind: 'not_live' };
  if (review.authorId === viewer.id) return { kind: 'own' };
  if (isOwnCompany(viewer, listing) || (listing.vendorId !== null && input.teams.includes(listing.vendorId))) return { kind: 'business' };
  const now = deps.now();
  const limit = await hitLimit(deps.db, `helpful:${viewer.id}`, VOTES_PER_HOUR, 3600, now);
  if (!limit.ok) return { kind: 'too_many', retryAfterSec: limit.retryAfterSec };
  const networkHash = await deps.keys.hash('ip-prefix', input.ipPrefix);
  const deviceHash = input.deviceId ? await deps.keys.hash('device', input.deviceId) : null;
  const team = listing.vendorId !== null && (await teamsOnNetwork(deps.db, networkHash, now)).includes(listing.vendorId);
  return deps.db.transaction(async (tx) => {
    // One review's votes are decided one at a time, so two at once from one network can't both slip under the limit.
    await tx.select({ id: reviews.id }).from(reviews).where(eq(reviews.id, review.id)).for('update');
    const mine = and(eq(helpfulVotes.reviewId, review.id), eq(helpfulVotes.voterId, viewer.id));
    const [before] = await tx.select({ helpful: helpfulVotes.helpful, counted: helpfulVotes.counted }).from(helpfulVotes).where(mine);
    let after: Counted | null = null;
    if (input.vote === null) {
      await tx.delete(helpfulVotes).where(mine);
    } else {
      const helpful = input.vote === 'yes';
      const counted = !team && (await fitsIn(tx, review.id, viewer.id, networkHash, deviceHash, now));
      after = { helpful, counted };
      await tx
        .insert(helpfulVotes)
        .values({ reviewId: review.id, voterId: viewer.id, helpful, counted, networkHash, deviceHash, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: [helpfulVotes.reviewId, helpfulVotes.voterId], set: { helpful, counted, networkHash, deviceHash, updatedAt: now } });
    }
    const c = await shift(tx, review.id, delta(after).yes - delta(before).yes, delta(after).no - delta(before).no);
    // Badges read helpful counts, so a change is a reason to check them.
    if (delta(after).yes !== delta(before).yes) await emit(tx, 'review.voted', { reviewId: review.id }, now);
    return { kind: 'ok', vote: input.vote, yes: c.yes, no: c.no };
  });
}

type Counted = { helpful: boolean; counted: boolean };
const delta = (v: Counted | null | undefined) => ({ yes: v?.counted && v.helpful ? 1 : 0, no: v?.counted && !v.helpful ? 1 : 0 });

/** Moves a review's counts by what changed. Counts move by difference, never recounted, so they never jump. */
async function shift(tx: Db, reviewId: string, yes: number, no: number): Promise<{ yes: number; no: number }> {
  const [r] = await tx
    .update(reviews)
    .set({ helpfulCount: sql`greatest(0, ${reviews.helpfulCount} + ${yes})`, notHelpfulCount: sql`greatest(0, ${reviews.notHelpfulCount} + ${no})` })
    .where(eq(reviews.id, reviewId))
    .returning({ yes: reviews.helpfulCount, no: reviews.notHelpfulCount });
  return r ?? { yes: 0, no: 0 };
}

/** Whether a new vote still counts: few counted votes on this review from its network today, none from its device. */
async function fitsIn(tx: Db, reviewId: string, voterId: string, networkHash: string, deviceHash: string | null, now: Date): Promise<boolean> {
  const others = and(eq(helpfulVotes.reviewId, reviewId), ne(helpfulVotes.voterId, voterId), eq(helpfulVotes.counted, true));
  const [net] = await tx
    .select({ n: count() })
    .from(helpfulVotes)
    .where(and(others, eq(helpfulVotes.networkHash, networkHash), gt(helpfulVotes.updatedAt, new Date(now.getTime() - DAY))));
  if ((net?.n ?? 0) >= NETWORK_VOTES_PER_DAY) return false;
  if (!deviceHash) return true;
  const [dev] = await tx.select({ n: count() }).from(helpfulVotes).where(and(others, eq(helpfulVotes.deviceHash, deviceHash)));
  return (dev?.n ?? 0) === 0;
}

export async function voteOf(db: Db, reviewId: string, voterId: string): Promise<{ vote: Vote; at: Date } | null> {
  const [row] = await db
    .select({ helpful: helpfulVotes.helpful, at: helpfulVotes.updatedAt })
    .from(helpfulVotes)
    .where(and(eq(helpfulVotes.reviewId, reviewId), eq(helpfulVotes.voterId, voterId)));
  return row ? { vote: row.helpful ? 'yes' : 'no', at: row.at } : null;
}

/** The votes this person gave, for their data copy. Whether a vote counted is our check, so it stays out. */
export async function votesExport(db: Db, voterId: string) {
  const rows = await db
    .select({ v: helpfulVotes, publicId: reviews.publicId, listingId: reviews.listingId })
    .from(helpfulVotes)
    .innerJoin(reviews, eq(reviews.id, helpfulVotes.reviewId))
    .where(eq(helpfulVotes.voterId, voterId))
    .orderBy(helpfulVotes.createdAt);
  const listings = await listingsByIds(db, [...new Set(rows.map((r) => r.listingId))]);
  const product = new Map(listings.map((l) => [l.id, l.name]));
  return rows.map(({ v, publicId, listingId }) => ({
    review: publicId,
    product: product.get(listingId) ?? null,
    helpful: v.helpful ? 'Yes' : 'No',
    voted: v.createdAt.toISOString(),
    changed: v.updatedAt.getTime() === v.createdAt.getTime() ? null : v.updatedAt.toISOString(),
  }));
}

/** Erasing an account: its votes go, and the reviews they were on are counted again. Run inside the erasing transaction. */
export async function forgetVoter(tx: Db, voterId: string): Promise<number> {
  const gone = await tx.delete(helpfulVotes).where(eq(helpfulVotes.voterId, voterId)).returning({ reviewId: helpfulVotes.reviewId, helpful: helpfulVotes.helpful, counted: helpfulVotes.counted });
  for (const g of gone.filter((v) => v.counted)) await shift(tx, g.reviewId, -delta(g).yes, -delta(g).no);
  return gone.length;
}

/** Votes on reviews that are being deleted. */
export async function dropVotesOn(tx: Db, reviewIds: string[]): Promise<void> {
  if (reviewIds.length) await tx.delete(helpfulVotes).where(inArray(helpfulVotes.reviewId, reviewIds));
}

/** A vote's network and device are kept 30 days after it last changed, long enough to spot a cluster. */
export async function sweepVoteSignals(db: Db, now: Date): Promise<number> {
  const rows = await db
    .update(helpfulVotes)
    .set({ networkHash: null, deviceHash: null })
    .where(and(lt(helpfulVotes.updatedAt, new Date(now.getTime() - SIGNAL_DAYS * DAY)), or(isNotNull(helpfulVotes.networkHash), isNotNull(helpfulVotes.deviceHash))))
    .returning({ id: helpfulVotes.reviewId });
  return rows.length;
}
