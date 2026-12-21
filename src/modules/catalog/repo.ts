/** Catalog's database access. Only this module touches the catalog schema. */
import { and, asc, count, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { categories, listings, MAX_PROMISES, needs, slugHistory } from './tables';

export type CategoryRow = typeof categories.$inferSelect;
export type ListingRow = typeof listings.$inferSelect;
export type NeedRow = typeof needs.$inferSelect;

/**
 * States whose page a buyer can open and that appear in lists, search and sitemaps. Drafts never; merged ones redirect.
 * The blueprint keeps suspended and discontinued pages public with a banner, but only the moderation desk sets those
 * states, so they stay hidden until it is built.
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

/** The few facts that rank, filter and count a listing. Lists sort on these and load whole rows only for what they show. */
export interface ListingBrief {
  id: string;
  slug: string;
  name: string;
  type: string;
  categoryId: string;
  hasFreePlan: boolean;
  /** When its prices were last checked, or null when it shows none. */
  pricesCheckedAt: string | null;
  updatedAt: Date;
}

const inPublic = (categoryId?: string) => and(inArray(listings.state, PUBLIC_STATES), categoryId ? eq(listings.primaryCategoryId, categoryId) : undefined);

/** Every public listing, or one category's. */
export async function listingBriefs(db: Db, categoryId?: string): Promise<ListingBrief[]> {
  const plans = sql`${listings.pricing}->'plans'`;
  return db
    .select({
      id: listings.id,
      slug: listings.slug,
      name: listings.name,
      type: listings.type,
      categoryId: listings.primaryCategoryId,
      hasFreePlan: sql<boolean>`coalesce(${plans} @> '[{"priceCents":0}]', false)`,
      pricesCheckedAt: sql<string | null>`case when ${plans} <> '[]' then ${listings.pricing}->>'checkedAt' end`,
      updatedAt: listings.updatedAt,
    })
    .from(listings)
    .where(inPublic(categoryId));
}

/** The same listings as a subquery of ids, so other modules can filter their own tables without loading them. */
export function publicListingIds(db: Db, categoryId?: string) {
  return db.select({ id: listings.id }).from(listings).where(inPublic(categoryId));
}

/** Public listings per category id. */
export async function listingCounts(db: Db): Promise<Map<string, number>> {
  const rows = await db.select({ categoryId: listings.primaryCategoryId, n: count() }).from(listings).where(inPublic()).groupBy(listings.primaryCategoryId);
  return new Map(rows.map((r) => [r.categoryId, r.n]));
}

/** The first public listings from A to Z. */
export async function firstListings(db: Db, limit: number): Promise<ListingRow[]> {
  return db.select().from(listings).where(inPublic()).orderBy(asc(listings.name)).limit(limit);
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

// ---- Needs and promises ------------------------------------------------------------------------------

/** A category's needs, in the order buyers and reviewers see them. */
export async function needsOf(db: Db, categoryId: string): Promise<NeedRow[]> {
  return db.select().from(needs).where(eq(needs.categoryId, categoryId)).orderBy(asc(needs.sort), asc(needs.name));
}

export async function allNeeds(db: Db): Promise<NeedRow[]> {
  return db.select().from(needs).orderBy(asc(needs.sort), asc(needs.name));
}

/** The needs of the first few categories that have any, for the home page. */
export async function firstNeeds(db: Db, categoryLimit: number): Promise<NeedRow[]> {
  const first = db
    .select({ id: categories.id })
    .from(categories)
    .where(inArray(categories.id, db.select({ id: needs.categoryId }).from(needs)))
    .orderBy(asc(categories.sort), asc(categories.name))
    .limit(categoryLimit);
  return db.select().from(needs).where(inArray(needs.categoryId, first)).orderBy(asc(needs.sort), asc(needs.name));
}

export async function searchNeeds(db: Db, q: string, limit = 6): Promise<{ need: NeedRow; category: CategoryRow }[]> {
  const p = likePattern(q);
  return db
    .select({ need: needs, category: categories })
    .from(needs)
    .innerJoin(categories, eq(categories.id, needs.categoryId))
    .where(or(ilike(needs.name, p), ilike(needs.phrase, p)))
    .orderBy(asc(categories.sort), asc(needs.sort))
    .limit(limit);
}

/** Adds a promise if there is room. One statement, so two clicks at once can't pass the limit. */
export async function addPromise(db: Db, listingId: string, needId: string): Promise<boolean> {
  const rows = await db
    .update(listings)
    .set({ promises: sql`array_append(${listings.promises}, ${needId}::uuid)` })
    .where(and(eq(listings.id, listingId), eq(listings.state, 'claimed'), sql`cardinality(${listings.promises}) < ${MAX_PROMISES}`, sql`not (${needId}::uuid = any(${listings.promises}))`))
    .returning({ id: listings.id });
  return rows.length === 1;
}

export async function removePromise(db: Db, listingId: string, needId: string): Promise<boolean> {
  const rows = await db
    .update(listings)
    .set({ promises: sql`array_remove(${listings.promises}, ${needId}::uuid)` })
    .where(and(eq(listings.id, listingId), sql`${needId}::uuid = any(${listings.promises})`))
    .returning({ id: listings.id });
  return rows.length === 1;
}

export async function listingsOfVendor(db: Db, vendorId: string): Promise<ListingRow[]> {
  return db.select().from(listings).where(eq(listings.vendorId, vendorId)).orderBy(asc(listings.name));
}
