/** Catalog's database access. Only this module touches the catalog schema. */
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import { type CategoryInput, type ListingDetails, MAX_NEEDS, type NeedInput, type NewListing, needSlug } from './domain';
import { categories, type ListingAlert, listingRequests, listings, MAX_PROMISES, needs, slugHistory } from './tables';

export type CategoryRow = typeof categories.$inferSelect;
export type ListingRow = typeof listings.$inferSelect;
export type NeedRow = typeof needs.$inferSelect;

/** In lists, search, rankings and sitemaps. */
const LISTED_STATES: string[] = ['unclaimed', 'claimed'];
/** Pages a buyer can open: suspended and discontinued ones stay public with a notice (section 26). Drafts never; merged ones redirect. */
const OPEN_STATES: string[] = [...LISTED_STATES, 'suspended', 'discontinued'];

export function isPublicListing(l: Pick<ListingRow, 'state'>): boolean {
  return OPEN_STATES.includes(l.state);
}

export function isListed(l: Pick<ListingRow, 'state'>): boolean {
  return LISTED_STATES.includes(l.state);
}

/** What the Trust desk can set. Live means claimed or unclaimed, as the listing's owner decides. */
export type ListingStanding = 'live' | 'suspended' | 'discontinued';

export function standingOf(l: Pick<ListingRow, 'state'>): ListingStanding | null {
  return isListed(l) ? 'live' : l.state === 'suspended' || l.state === 'discontinued' ? l.state : null;
}

/** Sets a listing's standing. Returns the row as it was, or null when nothing changed or it can't be set (drafts, merged). */
export async function setStanding(db: Db, id: string, to: ListingStanding, now: Date): Promise<ListingRow | null> {
  const [before] = await db.select().from(listings).where(eq(listings.id, id)).for('update');
  if (!before || standingOf(before) === null || standingOf(before) === to) return null;
  const state = to === 'live' ? (before.vendorId ? 'claimed' : 'unclaimed') : to;
  await db.update(listings).set({ state, updatedAt: now }).where(eq(listings.id, id));
  return before;
}

/** Listings by name, company or address, in every standing the desk can change. With no words, the ones not live. */
export async function deskListings(db: Db, q: string, limit = 30): Promise<ListingRow[]> {
  const p = likePattern(q);
  return db
    .select()
    .from(listings)
    .where(q ? and(inArray(listings.state, OPEN_STATES), or(ilike(listings.name, p), ilike(listings.companyName, p), ilike(listings.slug, p))) : inArray(listings.state, ['suspended', 'discontinued']))
    .orderBy(sql`case when ${listings.name} ilike ${p} then 0 else 1 end`, asc(listings.name))
    .limit(limit);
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

/** Product addresses that changed, newest first: each old one answers 301 to the current one (SEO console, G05). */
export async function slugMoves(db: Db, limit: number): Promise<{ from: string; to: string; at: Date }[]> {
  return db
    .select({ from: slugHistory.oldSlug, to: listings.slug, at: slugHistory.changedAt })
    .from(slugHistory)
    .innerJoin(listings, eq(listings.id, slugHistory.listingId))
    .orderBy(desc(slugHistory.changedAt))
    .limit(limit);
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

const inPublic = (categoryId?: string) => and(inArray(listings.state, LISTED_STATES), categoryId ? eq(listings.primaryCategoryId, categoryId) : undefined);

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

/** The same for a category known only inside the asking query, such as one per row. */
export function publicListingsIn(db: Db, categoryId: SQL) {
  return db.select({ id: listings.id }).from(listings).where(and(inPublic(), sql`${listings.primaryCategoryId} = ${categoryId}`));
}

/** The listed products with these names or addresses, whatever the case. */
export async function listingsNamed(db: Db, names: string[]): Promise<ListingRow[]> {
  if (!names.length) return [];
  const low = names.map((n) => n.toLowerCase());
  return db.select().from(listings).where(and(inPublic(), or(inArray(sql`lower(${listings.name})`, low), inArray(listings.slug, low)))).orderBy(asc(listings.name)).limit(50);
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
        inArray(listings.state, LISTED_STATES),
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

/** A business sanction's consumer alert (G18). `updatedAt` stays: a business's open details form shouldn't go stale. */
export async function putAlert(db: Db, listingId: string, alert: ListingAlert): Promise<void> {
  await db.update(listings).set({ alert }).where(eq(listings.id, listingId));
}

/** Only this case's alert comes down, never a later one. */
export async function clearAlert(db: Db, listingId: string, caseId: string): Promise<boolean> {
  const rows = await db.update(listings).set({ alert: null }).where(and(eq(listings.id, listingId), sql`${listings.alert}->>'caseId' = ${caseId}`)).returning({ id: listings.id });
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

// ---- A business's own edits ---------------------------------------------------------------------------

/** The keys a business writes in `attributes`; anything else there (head office, city) is ours and stays. */
const OWN_ATTRIBUTES = ['features', 'integrations', 'founded', 'teamSize', 'languages', 'supportHours'];

/**
 * Saves what a business typed. Prices are dated now: saving says they are current. `seen` is the `updatedAt` the form
 * was drawn from; false means someone saved in between, and nothing was written.
 */
export async function saveListingDetails(db: Db, id: string, seen: Date, d: ListingDetails, now: Date): Promise<boolean> {
  const own = {
    ...(d.features.length ? { features: d.features } : {}),
    ...(d.integrations.length ? { integrations: d.integrations } : {}),
    ...(d.founded !== null ? { founded: d.founded } : {}),
    ...(d.teamSize ? { teamSize: d.teamSize } : {}),
    ...(d.languages.length ? { languages: d.languages } : {}),
    ...(d.supportHours ? { supportHours: d.supportHours } : {}),
  };
  const rows = await db
    .update(listings)
    .set({
      tagline: d.tagline,
      logoColor: d.logoColor,
      pricing: d.plans.length ? { plans: d.plans, checkedAt: now.toISOString() } : null,
      attributes: sql`(${listings.attributes} - ${sql.raw(`array[${OWN_ATTRIBUTES.map((k) => `'${k}'`).join(',')}]`)}::text[]) || ${JSON.stringify(own)}::jsonb`,
      // At least a millisecond on, so two saves in the same millisecond still differ and the second is caught.
      updatedAt: sql`greatest(${now.toISOString()}::timestamptz, date_trunc('milliseconds', ${listings.updatedAt}) + interval '1 millisecond')`,
    })
    // Milliseconds: what a JavaScript date holds, whatever precision the column keeps.
    .where(and(eq(listings.id, id), sql`date_trunc('milliseconds', ${listings.updatedAt}) = ${seen.toISOString()}::timestamptz`))
    .returning({ id: listings.id });
  return rows.length > 0;
}

// ---- Needs, as the Trust desk keeps them ---------------------------------------------------------------

/** Every listing in a category, whatever its state, as a subquery: other modules count their own rows by it. */
export function categoryListingIds(db: Db, categoryId: string) {
  return db.select({ id: listings.id }).from(listings).where(eq(listings.primaryCategoryId, categoryId));
}

/** How many listings promise each of these needs. One row, one filter per need. */
export async function promiseCounts(db: Db, categoryId: string, needIds: string[]): Promise<Map<string, number>> {
  if (!needIds.length) return new Map();
  const cols = Object.fromEntries(needIds.map((id, i) => [`n${i}`, sql<number>`count(*) filter (where ${id}::uuid = any(${listings.promises}))`.mapWith(Number)]));
  const [row] = await db.select(cols).from(listings).where(eq(listings.primaryCategoryId, categoryId));
  return new Map(needIds.map((id, i) => [id, row?.[`n${i}`] ?? 0]));
}

export type NeedChange = { kind: 'ok'; need: NeedRow } | { kind: 'full' } | { kind: 'taken' } | { kind: 'gone' };

/** Adds a need at the end. The category row is locked, so two adds at once can't pass the limit. */
export async function addNeed(db: Db, categoryId: string, input: NeedInput, now: Date): Promise<NeedChange> {
  const [cat] = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).for('update');
  if (!cat) return { kind: 'gone' };
  const existing = await needsOf(db, categoryId);
  if (existing.length >= MAX_NEEDS) return { kind: 'full' };
  const slug = needSlug(input.name);
  if (existing.some((n) => n.slug === slug || n.name.toLowerCase() === input.name.toLowerCase())) return { kind: 'taken' };
  const sort = Math.max(0, ...existing.map((n) => n.sort)) + 10;
  const [need] = await db.insert(needs).values({ id: uuidv7(now.getTime()), categoryId, slug, name: input.name, phrase: input.phrase, sort, createdAt: now }).returning();
  return { kind: 'ok', need: need! };
}

/** Renames a need. Its address stays, so links and badges keep working. */
export async function changeNeed(db: Db, id: string, input: NeedInput): Promise<NeedChange> {
  const [need] = await db.update(needs).set({ name: input.name, phrase: input.phrase }).where(eq(needs.id, id)).returning();
  return need ? { kind: 'ok', need } : { kind: 'gone' };
}

/** Swaps a need with the one above it. */
export async function moveNeedUp(db: Db, id: string): Promise<NeedRow | null> {
  const [need] = await db.select().from(needs).where(eq(needs.id, id)).for('update');
  if (!need) return null;
  const list = await needsOf(db, need.categoryId);
  const at = list.findIndex((n) => n.id === id);
  if (at < 1) return null;
  // Spread the order out first, so equal sort values from the sample data can still swap.
  for (const [i, n] of list.entries()) {
    const sort = (i === at ? at - 1 : i === at - 1 ? at : i) * 10 + 10;
    if (n.sort !== sort) await db.update(needs).set({ sort }).where(eq(needs.id, n.id));
  }
  return need;
}

/** Deletes a need no listing promises. The caller checks reviewers' answers in the same transaction. */
export async function deleteNeed(db: Db, id: string): Promise<NeedRow | null> {
  const [gone] = await db
    .delete(needs)
    .where(and(eq(needs.id, id), sql`not exists (select 1 from ${listings} where ${id}::uuid = any(${listings.promises}))`))
    .returning();
  return gone ?? null;
}

export async function needById(db: Db, id: string): Promise<NeedRow | undefined> {
  return (await db.select().from(needs).where(eq(needs.id, id)).limit(1))[0];
}

export async function listingsOfVendor(db: Db, vendorId: string): Promise<ListingRow[]> {
  return db.select().from(listings).where(eq(listings.vendorId, vendorId)).orderBy(asc(listings.name));
}

/** How many products each business has. A merged one lives on in the other, so it isn't counted twice. */
export async function productCounts(db: Db, vendorIds: string[]): Promise<Map<string, number>> {
  if (!vendorIds.length) return new Map();
  const rows = await db
    .select({ v: listings.vendorId, n: count() })
    .from(listings)
    .where(and(inArray(listings.vendorId, [...new Set(vendorIds)]), ne(listings.state, 'merged')))
    .groupBy(listings.vendorId);
  return new Map(rows.map((r) => [r.v!, r.n]));
}

// ---- New listings a business asks for ----------------------------------------------------------------

export type ListingRequestRow = typeof listingRequests.$inferSelect;

/** A listing by this name that buyers can see, or one already waiting. Names are compared without case. */
export async function listingNamed(db: Db, name: string): Promise<ListingRow | undefined> {
  const rows = await db
    .select({ l: listings, declined: listingRequests.declinedAt })
    .from(listings)
    .leftJoin(listingRequests, eq(listingRequests.listingId, listings.id))
    .where(and(sql`lower(${listings.name}) = lower(${name})`, sql`${listings.state} <> 'merged'`))
    .limit(5);
  return rows.find((r) => !(r.l.state === 'draft' && r.declined))?.l;
}

/** An address part nobody uses or used: the name's, or the name's with a number after it. */
async function freeSlug(db: Db, name: string): Promise<string> {
  const base = needSlug(name).slice(0, 60).replace(/-+$/, '') || 'listing';
  for (let i = 1; i < 50; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const [taken] = await db.select({ id: listings.id }).from(listings).where(eq(listings.slug, slug)).limit(1);
    const [old] = taken ? [] : await db.select({ s: slugHistory.oldSlug }).from(slugHistory).where(eq(slugHistory.oldSlug, slug)).limit(1);
    if (!taken && !old) return slug;
  }
  return `${base}-${uuidv7().slice(-6)}`;
}

/** Adds the product as a draft of this business, and remembers who asked. */
export async function insertDraft(db: Db, v: NewListing, o: { vendorId: string; by: string; color: string }, now: Date): Promise<ListingRow> {
  const [row] = await db
    .insert(listings)
    .values({
      id: uuidv7(now.getTime()),
      vendorId: o.vendorId,
      type: v.type,
      slug: await freeSlug(db, v.name),
      name: v.name,
      tagline: v.tagline,
      companyName: v.company,
      websiteDomain: v.domain,
      primaryCategoryId: v.categoryId,
      state: 'draft',
      logoColor: o.color,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  await db.insert(listingRequests).values({ listingId: row!.id, requestedBy: o.by, createdAt: now });
  return row!;
}

/** Drafts this person asked for, waiting or turned down. */
export async function requestsBy(db: Db, userId: string): Promise<{ listing: ListingRow; request: ListingRequestRow }[]> {
  const rows = await db
    .select({ listing: listings, request: listingRequests })
    .from(listingRequests)
    .innerJoin(listings, eq(listings.id, listingRequests.listingId))
    .where(and(eq(listingRequests.requestedBy, userId), eq(listings.state, 'draft')))
    .orderBy(asc(listingRequests.createdAt));
  return rows;
}

/** Drafts waiting for the desk, oldest first. */
export async function draftsWaiting(db: Db, limit = 50): Promise<{ listing: ListingRow; request: ListingRequestRow }[]> {
  return db
    .select({ listing: listings, request: listingRequests })
    .from(listingRequests)
    .innerJoin(listings, eq(listings.id, listingRequests.listingId))
    .where(and(eq(listings.state, 'draft'), isNull(listingRequests.declinedAt)))
    .orderBy(asc(listingRequests.createdAt))
    .limit(limit);
}

export async function requestOf(db: Db, listingId: string): Promise<ListingRequestRow | undefined> {
  return (await db.select().from(listingRequests).where(eq(listingRequests.listingId, listingId)).limit(1))[0];
}

/** Puts a waiting draft live as the asking business's page. False when it isn't waiting any more. */
export async function publishDraft(db: Db, listingId: string, now: Date): Promise<boolean> {
  const [req] = await db.select().from(listingRequests).where(eq(listingRequests.listingId, listingId)).for('update');
  if (!req || req.declinedAt) return false;
  const rows = await db
    .update(listings)
    .set({ state: 'claimed', claimedAt: now, updatedAt: now })
    .where(and(eq(listings.id, listingId), eq(listings.state, 'draft')))
    .returning({ id: listings.id });
  return rows.length === 1;
}

/** Turns a waiting draft down. False when it isn't waiting any more. */
export async function declineDraft(db: Db, listingId: string, reason: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(listingRequests)
    .set({ declinedAt: now, declineReason: reason })
    .where(
      and(
        eq(listingRequests.listingId, listingId),
        isNull(listingRequests.declinedAt),
        inArray(listingRequests.listingId, db.select({ id: listings.id }).from(listings).where(eq(listings.state, 'draft'))),
      ),
    )
    .returning({ id: listingRequests.listingId });
  return rows.length === 1;
}

/** Deletes drafts turned down before this time. Returns how many. */
export async function sweepDeclinedDrafts(db: Db, before: Date): Promise<number> {
  const old = await db
    .select({ id: listingRequests.listingId })
    .from(listingRequests)
    .innerJoin(listings, eq(listings.id, listingRequests.listingId))
    .where(and(isNotNull(listingRequests.declinedAt), lt(listingRequests.declinedAt, before), eq(listings.state, 'draft')));
  const ids = old.map((r) => r.id);
  if (!ids.length) return 0;
  await db.delete(listings).where(and(inArray(listings.id, ids), eq(listings.state, 'draft')));
  await db.delete(listingRequests).where(inArray(listingRequests.listingId, ids));
  return ids.length;
}

/** Listings buyers can see at this website, to spot a product listed twice. */
export async function listedAt(db: Db, domain: string): Promise<ListingRow[]> {
  return db.select().from(listings).where(and(eq(listings.websiteDomain, domain), inArray(listings.state, OPEN_STATES))).orderBy(asc(listings.name)).limit(20);
}

// ---- Categories (Z08) ----

export type CategoryChange = { kind: 'ok'; category: CategoryRow } | { kind: 'taken' } | { kind: 'gone' };

/** Adds a category at the end of the list. Two staff choosing one address at once: the second is told it's taken. */
export async function addCategory(db: Db, input: CategoryInput, now: Date): Promise<CategoryChange> {
  const [{ top } = { top: 0 }] = await db.select({ top: sql<number>`coalesce(max(${categories.sort}), 0)::int` }).from(categories);
  const [row] = await db
    .insert(categories)
    .values({ id: uuidv7(now.getTime()), slug: input.slug, name: input.name, listName: input.listName, description: input.description, sort: Math.min(top + 10, 32_000), createdAt: now })
    .onConflictDoNothing({ target: categories.slug })
    .returning();
  return row ? { kind: 'ok', category: row } : { kind: 'taken' };
}

/** Renames a category or changes its words. Its address stays. */
export async function changeCategory(db: Db, id: string, input: Omit<CategoryInput, 'slug'>): Promise<CategoryChange> {
  const [row] = await db.update(categories).set({ name: input.name, listName: input.listName, description: input.description }).where(eq(categories.id, id)).returning();
  return row ? { kind: 'ok', category: row } : { kind: 'gone' };
}
