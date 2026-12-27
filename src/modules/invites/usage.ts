/** The plan's review invites a month (section 74): the count, and the two emails about it, G25 at 80% and G26 at 100%. */
import { and, count, eq, gte, lt } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { emit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { recipientOf } from '../identity';
import { ownerIds } from '../vendors';
import { INVITE, monthOf } from './domain';
import { reviewLinks, usageNotices } from './tables';

export async function monthUse(db: Db, vendorId: string, now: Date): Promise<{ used: number; left: number; next: Date }> {
  const { start, next } = monthOf(now);
  const [row] = await db
    .select({ n: count() })
    .from(reviewLinks)
    .where(and(eq(reviewLinks.vendorId, vendorId), eq(reviewLinks.test, false), gte(reviewLinks.createdAt, start)));
  const used = row?.n ?? 0;
  return { used, left: Math.max(0, INVITE.perMonth - used), next };
}

/**
 * After invites are sent, in the same transaction: tells the owners once a month at 80% and once at 100%. A file that
 * jumps past both sends only the second.
 */
export async function noteUsage(tx: Db, o: { vendorId: string; listingId: string }, now: Date): Promise<void> {
  const use = await monthUse(tx, o.vendorId, now);
  const month = monthOf(now).start.toISOString().slice(0, 7);
  let reached: 80 | 100 | null = null;
  for (const level of [80, 100] as const) {
    if (use.used * 100 < INVITE.perMonth * level) continue;
    const [row] = await tx.insert(usageNotices).values({ vendorId: o.vendorId, month, level, sentAt: now }).onConflictDoNothing().returning({ level: usageNotices.level });
    if (row) reached = level;
  }
  if (reached) await emit(tx, 'invites.usage', { vendorId: o.vendorId, listingId: o.listingId, level: reached, used: use.used, reset: use.next.toISOString() }, now);
}

/** Last month's notes are no longer needed: a new month counts from zero. */
export async function sweepUsageNotices(db: Db, now: Date): Promise<number> {
  const start = monthOf(now).start;
  const lastMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  return (await db.delete(usageNotices).where(lt(usageNotices.month, lastMonth)).returning({ v: usageNotices.vendorId })).length;
}

export const usageHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'invites.usage': async (deps, p) => {
    const listing = await listingById(deps.db, String(p.listingId));
    const reset = emailDate(new Date(String(p.reset)));
    const business = listing?.companyName ?? 'Your business';
    const product = listing?.name ?? '';
    for (const id of await ownerIds(deps, String(p.vendorId))) {
      const to = await recipientOf(deps, id);
      if (!to) continue;
      if (p.level === 100) await sendEmail(deps, to.email, 'G26', { firstName: to.firstName, business, product, limit: INVITE.perMonth, reset });
      else await sendEmail(deps, to.email, 'G25', { firstName: to.firstName, business, product, used: Number(p.used), limit: INVITE.perMonth, reset });
    }
  },
};
