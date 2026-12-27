/** Name and category changes a business asks for (G13). The desk decides; an approved one changes the listing in the same transaction. */
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { ChangeInput } from './domain';
import type { ListingRow } from './repo';
import { listingChanges, listings } from './tables';

export type ChangeRow = typeof listingChanges.$inferSelect;

/** Saves the request; null when one is already waiting for this listing. */
export async function askChange(db: Db, l: ListingRow, vendorId: string, userId: string, fromText: string, input: ChangeInput, now: Date): Promise<ChangeRow | null> {
  const [row] = await db
    .insert(listingChanges)
    .values({
      id: uuidv7(now.getTime()),
      listingId: l.id,
      vendorId,
      askedBy: userId,
      what: input.what,
      fromText,
      toName: input.what === 'name' ? input.name : null,
      toCategoryId: input.what === 'category' ? input.categoryId : null,
      reason: input.reason,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function changeById(db: Db, id: string): Promise<ChangeRow | undefined> {
  return (await db.select().from(listingChanges).where(eq(listingChanges.id, id)).limit(1))[0];
}

/** The open request and the last decision, for the business's pages. */
export async function changesOf(db: Db, listingId: string): Promise<{ open: ChangeRow | null; last: ChangeRow | null }> {
  const [open, last] = await Promise.all([
    db.select().from(listingChanges).where(and(eq(listingChanges.listingId, listingId), eq(listingChanges.status, 'open'))).limit(1),
    db.select().from(listingChanges).where(and(eq(listingChanges.listingId, listingId), ne(listingChanges.status, 'open'))).orderBy(desc(listingChanges.decidedAt), desc(listingChanges.createdAt)).limit(1),
  ]);
  return { open: open[0] ?? null, last: last[0] ?? null };
}

export async function changesToDecide(db: Db, limit = 100): Promise<ChangeRow[]> {
  return db.select().from(listingChanges).where(eq(listingChanges.status, 'open')).orderBy(asc(listingChanges.createdAt)).limit(limit);
}

export async function changesToDecideCount(db: Db): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)` }).from(listingChanges).where(eq(listingChanges.status, 'open'));
  return Number(r?.n ?? 0);
}

/** Closes a waiting request. Null when someone else decided it first. */
export async function decideChange(db: Db, id: string, by: string, approved: boolean, answer: string | null, now: Date): Promise<ChangeRow | null> {
  const [row] = await db
    .update(listingChanges)
    .set({ status: approved ? 'approved' : 'refused', decidedBy: by, decidedAt: now, answer: approved ? null : answer })
    .where(and(eq(listingChanges.id, id), eq(listingChanges.status, 'open')))
    .returning();
  return row ?? null;
}

/**
 * Makes an approved change. The slug never changes, so every link to the page keeps working. Promises are needs of the
 * old category, so a move clears them.
 */
export async function applyChange(db: Db, c: ChangeRow, now: Date): Promise<void> {
  if (c.what === 'name') await db.update(listings).set({ name: c.toName!, updatedAt: now }).where(eq(listings.id, c.listingId));
  else await db.update(listings).set({ primaryCategoryId: c.toCategoryId!, promises: [], updatedAt: now }).where(eq(listings.id, c.listingId));
}

/** When an account goes, its requests stay for the listing's history but no longer point to anyone. */
export async function forgetChangeAsker(db: Db, userId: string): Promise<number> {
  return (await db.update(listingChanges).set({ askedBy: null }).where(eq(listingChanges.askedBy, userId)).returning({ id: listingChanges.id })).length;
}
