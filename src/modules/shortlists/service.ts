/** Shortlists: what a member saved and their notes. Only the member reads or changes their own. */
import { and, asc, count, eq, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { hitLimit } from '../../platform/store';
import { listingsByIds, type ListingRow } from '../catalog';
import { SHORTLIST } from './domain';
import { shortlistItems } from './tables';

export interface Saved {
  listing: ListingRow;
  note: string;
  savedAt: Date;
}

/** Oldest first, so the list keeps the order the member built it in. */
export async function savedBy(db: Db, userId: string): Promise<Saved[]> {
  const rows = await db.select().from(shortlistItems).where(eq(shortlistItems.userId, userId)).orderBy(asc(shortlistItems.createdAt), asc(shortlistItems.listingId));
  const byId = new Map((await listingsByIds(db, rows.map((r) => r.listingId))).map((l) => [l.id, l]));
  return rows.flatMap((r) => {
    const listing = byId.get(r.listingId);
    return listing ? [{ listing, note: r.note, savedAt: r.createdAt }] : [];
  });
}

const busy = async (deps: Deps, userId: string) => !(await hitLimit(deps.db, `shortlist:${userId}`, SHORTLIST.writesPerHour, 3600, deps.now())).ok;

export async function save(deps: Deps, userId: string, listingId: string): Promise<'added' | 'already' | 'full' | 'busy'> {
  if (await busy(deps, userId)) return 'busy';
  return deps.db.transaction(async (tx) => {
    // One change at a time per member, so two quick saves can't pass the limit together.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shortlist:${userId}`}))`);
    const mine = eq(shortlistItems.userId, userId);
    const [have] = await tx.select({ id: shortlistItems.listingId }).from(shortlistItems).where(and(mine, eq(shortlistItems.listingId, listingId)));
    if (have) return 'already';
    const [row] = await tx.select({ n: count() }).from(shortlistItems).where(mine);
    if ((row?.n ?? 0) >= SHORTLIST.max) return 'full';
    await tx.insert(shortlistItems).values({ userId, listingId, createdAt: deps.now() });
    return 'added';
  });
}

export async function drop(deps: Deps, userId: string, listingId: string): Promise<boolean | 'busy'> {
  if (await busy(deps, userId)) return 'busy';
  const rows = await deps.db.delete(shortlistItems).where(and(eq(shortlistItems.userId, userId), eq(shortlistItems.listingId, listingId))).returning({ id: shortlistItems.listingId });
  return rows.length > 0;
}

export async function dropAll(deps: Deps, userId: string): Promise<number> {
  return (await deps.db.delete(shortlistItems).where(eq(shortlistItems.userId, userId)).returning({ id: shortlistItems.listingId })).length;
}

export async function writeNote(deps: Deps, userId: string, listingId: string, note: string): Promise<boolean | 'busy'> {
  if (await busy(deps, userId)) return 'busy';
  const rows = await deps.db
    .update(shortlistItems)
    .set({ note })
    .where(and(eq(shortlistItems.userId, userId), eq(shortlistItems.listingId, listingId)))
    .returning({ id: shortlistItems.listingId });
  return rows.length > 0;
}

/** For the member's data download. */
export async function shortlistExport(db: Db, userId: string) {
  return (await savedBy(db, userId)).map((s) => ({ product: s.listing.name, page: `/products/${s.listing.slug}/reviews`, note: s.note, savedAt: s.savedAt }));
}

/** Part of erasing an account. */
export async function forgetShortlist(tx: Db, userId: string): Promise<void> {
  await tx.delete(shortlistItems).where(eq(shortlistItems.userId, userId));
}
