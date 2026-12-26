/** C10: someone the form stopped at "Under 1 month" hears once, 30 days later, that it's time for their review. */
import { and, eq, lte, ne } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { emit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById, listingsByIds } from '../catalog';
import { recipientOf } from '../identity';
import { reviews, writeReminders } from './tables';

export const REMIND = { afterDays: 30, note: 'We’ll email you once when it’s time.' } as const;
const DAY = 86_400_000;

/** The first stop counts: trying again doesn't move the reminder. */
export async function rememberTooSoon(db: Db, userId: string, listingId: string, now: Date): Promise<void> {
  await db
    .insert(writeReminders)
    .values({ userId, listingId, stoppedAt: now, dueAt: new Date(now.getTime() + REMIND.afterDays * DAY) })
    .onConflictDoNothing();
}

/** Hourly: each due reminder leaves the table and becomes one C10 event. */
export async function sendWriteReminders(deps: Deps): Promise<number> {
  const now = deps.now();
  const due = await deps.db.select().from(writeReminders).where(lte(writeReminders.dueAt, now)).limit(200);
  for (const r of due) {
    await deps.db.transaction(async (tx) => {
      const gone = await tx
        .delete(writeReminders)
        .where(and(eq(writeReminders.userId, r.userId), eq(writeReminders.listingId, r.listingId)))
        .returning({ userId: writeReminders.userId });
      if (gone.length) await emit(tx, 'review.write_reminder', { userId: r.userId, listingId: r.listingId, stoppedAt: r.stoppedAt.toISOString() }, now);
    });
  }
  return due.length;
}

export const reminderHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // Not sent if they've written it since, or the product can't take reviews now.
  'review.write_reminder': async (deps, p) => {
    const userId = String(p.userId);
    const listingId = String(p.listingId);
    const [written] = await deps.db
      .select({ id: reviews.id })
      .from(reviews)
      .where(and(eq(reviews.authorId, userId), eq(reviews.listingId, listingId), ne(reviews.status, 'withdrawn')))
      .limit(1);
    if (written) return;
    const [to, listing] = await Promise.all([recipientOf(deps, userId), listingById(deps.db, listingId)]);
    if (!to || !listing || (listing.state !== 'claimed' && listing.state !== 'unclaimed')) return;
    await sendEmail(deps, to.email, 'C10', { firstName: to.firstName, product: listing.name, started: emailDate(new Date(String(p.stoppedAt))), writePath: `/products/${listing.slug}/write` });
  },
};

/** For the data download. */
export async function remindersExport(db: Db, userId: string) {
  const rows = await db.select().from(writeReminders).where(eq(writeReminders.userId, userId));
  const names = new Map((await listingsByIds(db, rows.map((r) => r.listingId))).map((l) => [l.id, l.name]));
  return rows.map((r) => ({ product: names.get(r.listingId) ?? 'A removed listing', stopped: r.stoppedAt.toISOString(), remindOn: r.dueAt.toISOString() }));
}

/** A review written now needs no reminder. */
export async function dropReminder(db: Db, userId: string, listingId: string): Promise<void> {
  await db.delete(writeReminders).where(and(eq(writeReminders.userId, userId), eq(writeReminders.listingId, listingId)));
}

export async function eraseReminders(tx: Db, userId: string): Promise<void> {
  await tx.delete(writeReminders).where(eq(writeReminders.userId, userId));
}
