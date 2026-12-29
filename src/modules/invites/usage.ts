/** The plan's review invites a month (section 74): the count, and the two emails about it, G25 at 80% and G26 at 100%. */
import { and, count, eq, gte, lt } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { emit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { recipientOf } from '../identity';
import { limitsOf, type PlanId } from '../billing';
import { ownerIds } from '../vendors';
import { INVITE, monthOf } from './domain';
import { reviewLinks, usageNotices } from './tables';

type Limited = Pick<Deps, 'db' | 'config' | 'now' | 'payments'>;

/** This month's invites against the plan's number: Free's 50 until a business pays for more. `db` may be a transaction. */
export async function monthUse(deps: Limited, vendorId: string, now: Date, db: Db = deps.db): Promise<{ used: number; left: number; next: Date; limit: number; plan: PlanId }> {
  const { start, next } = monthOf(now);
  const { plan, invitesPerMonth: limit } = await limitsOf({ ...deps, db }, vendorId);
  const [row] = await db
    .select({ n: count() })
    .from(reviewLinks)
    .where(and(eq(reviewLinks.vendorId, vendorId), eq(reviewLinks.test, false), gte(reviewLinks.createdAt, start)));
  const used = row?.n ?? 0;
  return { used, left: Math.max(0, limit - used), next, limit, plan };
}

/**
 * After invites are sent, in the same transaction: tells the owners once a month at 80% and once at 100%. A file that
 * jumps past both sends only the second.
 */
export async function noteUsage(tx: Db, deps: Limited, o: { vendorId: string; listingId: string }, now: Date): Promise<void> {
  const use = await monthUse(deps, o.vendorId, now, tx);
  const month = monthOf(now).start.toISOString().slice(0, 7);
  let reached: 80 | 100 | null = null;
  for (const level of [80, 100] as const) {
    if (use.used * 100 < use.limit * level) continue;
    const [row] = await tx.insert(usageNotices).values({ vendorId: o.vendorId, month, level, sentAt: now }).onConflictDoNothing().returning({ level: usageNotices.level });
    if (row) reached = level;
  }
  if (reached) await emit(tx, 'invites.usage', { vendorId: o.vendorId, listingId: o.listingId, level: reached, used: use.used, limit: use.limit, reset: use.next.toISOString() }, now);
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
    const limit = Number(p.limit ?? INVITE.perMonth);
    for (const id of await ownerIds(deps, String(p.vendorId))) {
      const to = await recipientOf(deps, id);
      if (!to) continue;
      if (p.level === 100) await sendEmail(deps, to.email, 'G26', { firstName: to.firstName, business, product, limit, reset });
      else await sendEmail(deps, to.email, 'G25', { firstName: to.firstName, business, product, used: Number(p.used), limit, reset });
    }
  },
};
