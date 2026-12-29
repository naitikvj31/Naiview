/** Shortlists: what a member saved and their notes. Only the member reads or changes their own. */
import { and, asc, count, eq, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { emit, hitLimit } from '../../platform/store';
import { categoryById, listingsByIds, type ListingRow } from '../catalog';
import { draftProofListingIds, reviewedListingIds } from '../reviews';
import { hostBelongsTo } from '../../platform/text';
import { SHORTLIST } from './domain';
import { shortlistItems, suggestionHides } from './tables';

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
    // Counts as company interest, for someone who shares it.
    await emit(tx, 'shortlist.added', { userId, listingId }, deps.now());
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

// ---- Suggestions for you (K06) ----------------------------------------------------------------------------

export interface Suggestion {
  listing: ListingRow;
  category: string | null;
  why: 'proof' | 'shortlist';
}

const SUGGESTIONS_MAX = 12;
const writable = (l: ListingRow) => l.state === 'claimed' || l.state === 'unclaimed';

/**
 * Products this member may use and hasn't reviewed: ones they added proof for, then ones on their shortlist. Only
 * their own NaiView activity; never their own company's products, and never one they said they don't use.
 */
export async function suggestionsFor(db: Db, viewer: { id: string; emailDomain: string }): Promise<Suggestion[]> {
  const [proof, saved, reviewed, hidden] = await Promise.all([
    draftProofListingIds(db, viewer.id),
    db.select({ id: shortlistItems.listingId }).from(shortlistItems).where(eq(shortlistItems.userId, viewer.id)).orderBy(asc(shortlistItems.createdAt)),
    reviewedListingIds(db, viewer.id),
    db.select({ id: suggestionHides.listingId }).from(suggestionHides).where(eq(suggestionHides.userId, viewer.id)),
  ]);
  const skip = new Set([...reviewed, ...hidden.map((h) => h.id)]);
  const order: [string, Suggestion['why']][] = [...proof.map((id) => [id, 'proof'] as [string, 'proof']), ...saved.map((r) => [r.id, 'shortlist'] as [string, 'shortlist'])];
  const seen = new Set<string>();
  const want = order.filter(([id]) => !skip.has(id) && !seen.has(id) && seen.add(id));
  const byId = new Map((await listingsByIds(db, want.map(([id]) => id))).map((l) => [l.id, l]));
  const picked = want.flatMap(([id, why]) => {
    const l = byId.get(id);
    return l && writable(l) && !hostBelongsTo(viewer.emailDomain, l.websiteDomain) ? [{ listing: l, why }] : [];
  }).slice(0, SUGGESTIONS_MAX);
  const cats = new Map<string, string | null>();
  for (const p of picked) if (p.listing.primaryCategoryId && !cats.has(p.listing.primaryCategoryId)) cats.set(p.listing.primaryCategoryId, (await categoryById(db, p.listing.primaryCategoryId))?.name ?? null);
  return picked.map((p) => ({ ...p, category: p.listing.primaryCategoryId ? (cats.get(p.listing.primaryCategoryId) ?? null) : null }));
}

export async function hideSuggestion(deps: Deps, userId: string, listingId: string): Promise<boolean | 'busy'> {
  if (await busy(deps, userId)) return 'busy';
  const rows = await deps.db.insert(suggestionHides).values({ userId, listingId, createdAt: deps.now() }).onConflictDoNothing().returning({ id: suggestionHides.listingId });
  return rows.length > 0;
}

export async function showSuggestion(deps: Deps, userId: string, listingId: string): Promise<boolean | 'busy'> {
  if (await busy(deps, userId)) return 'busy';
  const rows = await deps.db.delete(suggestionHides).where(and(eq(suggestionHides.userId, userId), eq(suggestionHides.listingId, listingId))).returning({ id: suggestionHides.listingId });
  return rows.length > 0;
}

/** For the member's data download: the products they said they don't use. */
export async function hiddenSuggestionsExport(db: Db, userId: string) {
  const rows = await db.select().from(suggestionHides).where(eq(suggestionHides.userId, userId)).orderBy(asc(suggestionHides.createdAt));
  const byId = new Map((await listingsByIds(db, rows.map((r) => r.listingId))).map((l) => [l.id, l]));
  return rows.map((r) => ({ product: byId.get(r.listingId)?.name ?? 'A product no longer listed', hiddenAt: r.createdAt }));
}

/** For the member's data download. */
export async function shortlistExport(db: Db, userId: string) {
  return (await savedBy(db, userId)).map((s) => ({ product: s.listing.name, page: `/products/${s.listing.slug}/reviews`, note: s.note, savedAt: s.savedAt }));
}

/** Part of erasing an account. */
export async function forgetShortlist(tx: Db, userId: string): Promise<void> {
  await tx.delete(shortlistItems).where(eq(shortlistItems.userId, userId));
  await tx.delete(suggestionHides).where(eq(suggestionHides.userId, userId));
}
