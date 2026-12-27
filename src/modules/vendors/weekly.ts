/** G03: from 9:00 each Monday in the business's time zone, each product's week to the teammates who asked for it. */
import { and, eq, lt } from 'drizzle-orm';
import type { Deps } from '../../platform/deps';
import { emit } from '../../platform/store';
import { lastDays, localHour, zoneFor } from '../../platform/zone';
import { sendEmail } from '../../views/email/send';
import { listingById, listingsOfVendor } from '../catalog';
import { emailStopPath, recipientOf } from '../identity';
import { replyCounts, weekFacts } from '../reviews';
import { canEditListing, type VendorRole } from './domain';
import * as repo from './repo';
import { vendorMembers, vendors, weeklyDigests } from './tables';

const WEEKLY = { hour: 9, keepDays: 35 } as const;
const DAY = 86_400_000;
const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const weekday = (ymd: string): number => new Date(`${ymd}T00:00:00Z`).getUTCDay();
/** "14–20 Dec", or "28 Dec – 3 Jan" across a month. */
function weekLabel(first: string, last: string): string {
  const [a, b] = [SHORT.format(new Date(`${first}T00:00:00Z`)), SHORT.format(new Date(`${last}T00:00:00Z`))];
  return a.split(' ')[1] === b.split(' ')[1] ? `${a.split(' ')[0]}–${b}` : `${a} – ${b}`;
}
const average = (sum: number, n: number): string => (n ? (sum / n).toFixed(1) : '—');

/** Hourly: each business whose Monday 9:00 has come gets one event per claimed product for the week before. */
export async function sendWeeklies(deps: Deps): Promise<{ weeklySummaries: number }> {
  const now = deps.now();
  await deps.db.delete(weeklyDigests).where(lt(weeklyDigests.weekStart, new Date(now.getTime() - WEEKLY.keepDays * DAY)));
  let n = 0;
  for (const v of await deps.db.select({ id: vendors.id, country: vendors.country }).from(vendors)) {
    const zone = zoneFor(v.country);
    const { days, starts } = lastDays(now, 8, zone);
    if (weekday(days[7]!) !== 1 || localHour(now, zone) < WEEKLY.hour) continue;
    const claimed = (await listingsOfVendor(deps.db, v.id)).filter((l) => l.state === 'claimed');
    if (!claimed.length) continue;
    const weekStart = new Date(starts[0]!);
    const fresh = await deps.db
      .insert(weeklyDigests)
      .values(claimed.map((l) => ({ listingId: l.id, weekStart })))
      .onConflictDoNothing()
      .returning({ listingId: weeklyDigests.listingId });
    for (const { listingId } of fresh) {
      await emit(deps.db, 'vendors.weekly', { listingId, from: starts[0], to: starts[7], week: weekLabel(days[0]!, days[6]!) }, now);
      n++;
    }
  }
  return { weeklySummaries: n };
}

export const weeklyHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // A quiet week, with nothing new and nothing waiting, sends nothing.
  'vendors.weekly': async (deps, p) => {
    const l = await listingById(deps.db, String(p.listingId));
    if (!l?.vendorId || l.state !== 'claimed') return;
    const [facts, replies, vendor] = await Promise.all([
      weekFacts(deps.db, l.id, new Date(Number(p.from)), new Date(Number(p.to))),
      replyCounts(deps.db, l.id),
      repo.vendorById(deps.db, l.vendorId),
    ]);
    if (!facts.fresh && !replies.needs) return;
    const team = await deps.db
      .select({ userId: vendorMembers.userId, role: vendorMembers.role })
      .from(vendorMembers)
      .where(and(eq(vendorMembers.vendorId, l.vendorId), eq(vendorMembers.status, 'active')));
    for (const m of team) {
      // Its button is a reply, like G01's.
      if (!canEditListing(m.role as VendorRole)) continue;
      const to = await recipientOf(deps, m.userId);
      if (!to?.weeklyEmails) continue;
      await sendEmail(deps, to.email, 'G03', {
        firstName: to.firstName,
        business: vendor?.name ?? l.companyName,
        product: l.name,
        week: String(p.week),
        fresh: facts.fresh,
        rating: average(facts.ratingSum, facts.live),
        before: average(facts.ratingBefore, facts.before),
        waiting: replies.needs,
        reviewsPath: `/business/listings/${l.slug}/reviews`,
        stopPath: await emailStopPath(deps, m.userId, 'weekly'),
      });
    }
  },
};
