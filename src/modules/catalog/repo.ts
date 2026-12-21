/** Catalog's database access. Only this module touches the catalog schema. */
import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { categories, listings, slugHistory } from './tables';

export type CategoryRow = typeof categories.$inferSelect;
export type ListingRow = typeof listings.$inferSelect;

/**
 * States whose page a buyer can open and that appear in lists, search and sitemaps. Drafts never; merged ones redirect.
 * Blueprint "Listing states": suspended and discontinued pages stay public with a banner (ProductPage already has
 * both). Only the moderation desk sets those states, so opening them, and deciding whether they take new reviews
 * and appear in search, belongs with it.
 */
const PUBLIC_STATES: string[] = ['unclaimed', 'claimed'];

export function isPublicListing(l: Pick<ListingRow, 'state'>): boolean {
  return PUBLIC_STATES.includes(l.state);
}

export async function categoryBySlug(db: Db, slug: string): Promise<CategoryRow | undefined> {
  return (await db.select().from(categories).where(eq(categories.slug, slug)).limit(1))[0];
}

export async function categoryById(db: Db, id: string): Promise<CategoryRow | undefined> {
  return (await db.select().from(categories).where(eq(categories.id, id)).limit(1))[0];
}

export async function allCategories(db: Db): Promise<CategoryRow[]> {
  return db.select().from(categories).orderBy(asc(categories.sort), asc(categories.name));
}

export async function listingBySlug(db: Db, slug: string): Promise<ListingRow | undefined> {
  return (await db.select().from(listings).where(eq(listings.slug, slug)).limit(1))[0];
}

export async function listingById(db: Db, id: string): Promise<ListingRow | undefined> {
  return (await db.select().from(listings).where(eq(listings.id, id)).limit(1))[0];
}

export async function listingsByIds(db: Db, ids: string[]): Promise<ListingRow[]> {
  if (ids.length === 0) return [];
  return db.select().from(listings).where(inArray(listings.id, ids));
}

export async function slugRedirect(db: Db, oldSlug: string): Promise<string | undefined> {
  const rows = await db
    .select({ slug: listings.slug })
    .from(slugHistory)
    .innerJoin(listings, eq(listings.id, slugHistory.listingId))
    .where(eq(slugHistory.oldSlug, oldSlug))
    .limit(1);
  return rows[0]?.slug;
}

export async function listingsInCategory(db: Db, categoryId: string): Promise<ListingRow[]> {
  return db
    .select()
    .from(listings)
    .where(and(eq(listings.primaryCategoryId, categoryId), inArray(listings.state, PUBLIC_STATES)));
}

export async function publicListings(db: Db): Promise<ListingRow[]> {
  return db.select().from(listings).where(inArray(listings.state, PUBLIC_STATES));
}

/** Escapes LIKE wildcards so a search for "100%" means the text "100%". */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

export async function searchListings(db: Db, q: string, limit = 20): Promise<ListingRow[]> {
  const p = likePattern(q);
  return db
    .select()
    .from(listings)
    .where(
      and(
        inArray(listings.state, PUBLIC_STATES),
        or(
          ilike(listings.name, p),
          ilike(listings.tagline, p),
          ilike(listings.companyName, p),
          ilike(listings.description, p),
          // "accounting" should also find every product in the accounting category.
          inArray(
            listings.primaryCategoryId,
            db.select({ id: categories.id }).from(categories).where(or(ilike(categories.name, p), ilike(categories.listName, p), ilike(categories.nameHi, p))),
          ),
        ),
      ),
    )
    .orderBy(sql`case when ${listings.name} ilike ${p} then 0 else 1 end`, asc(listings.name))
    .limit(limit);
}

export async function searchCategories(db: Db, q: string, limit = 5): Promise<CategoryRow[]> {
  const p = likePattern(q);
  return db
    .select()
    .from(categories)
    .where(or(ilike(categories.name, p), ilike(categories.listName, p), ilike(categories.nameHi, p)))
    .limit(limit);
}

export async function markClaimed(db: Db, listingId: string, vendorId: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(listings)
    .set({ vendorId, state: 'claimed', claimedAt: now, updatedAt: now })
    .where(and(eq(listings.id, listingId), eq(listings.state, 'unclaimed')))
    .returning({ id: listings.id });
  return rows.length === 1;
}

export async function listingsOfVendor(db: Db, vendorId: string): Promise<ListingRow[]> {
  return db.select().from(listings).where(eq(listings.vendorId, vendorId)).orderBy(asc(listings.name));
}
