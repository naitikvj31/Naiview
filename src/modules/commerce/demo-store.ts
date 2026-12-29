/**
 * Who can host a demo and when. Everything that books, moves or hands over a demo locks the business's hosts first, then
 * the request, then the demo, so bookings for one business take turns. The key on `demo_slots` holds even if they don't.
 */
import { and, asc, count, eq, gt, gte, inArray, isNotNull, lt, ne } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { type AuditEntry, emit } from '../../platform/store';
import { dayStart, localDay, shiftDay, weekdayOf } from '../../platform/zone';
import { lockRequestPerson } from '../vendors';
import { type Hours, QUARTER, quartersOf } from './demo-rules';
import { demoHosts, demoHours, demos, demoSlots, leads } from './tables';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export type DemoRow = typeof demos.$inferSelect;
export type HoursRow = typeof demoHours.$inferSelect;
type Host = { userId: string; demosADay: number };

export const lockHosts = (tx: Db, vendorId: string) => tx.select().from(demoHosts).where(eq(demoHosts.vendorId, vendorId)).orderBy(asc(demoHosts.userId)).for('update');

export async function hoursOf(db: Db, listingId: string): Promise<HoursRow | null> {
  return (await db.select().from(demoHours).where(eq(demoHours.listingId, listingId)))[0] ?? null;
}

/** The people who take demos now: on the team, with a meeting link and room in their day. */
export async function takesDemos(db: Db, vendorId: string): Promise<Host[]> {
  const rows = await db
    .select({ userId: demoHosts.userId, demosADay: demoHosts.demosADay })
    .from(demoHosts)
    .where(and(eq(demoHosts.vendorId, vendorId), isNotNull(demoHosts.linkEnc), gt(demoHosts.demosADay, 0)))
    .orderBy(asc(demoHosts.userId));
  const out: Host[] = [];
  for (const r of rows) if (await lockRequestPerson(db, vendorId, r.userId)) out.push(r);
  return out;
}

/** Who is free at each time, by its milliseconds; a time nobody can take is left out. `except` is the demo being moved. */
export async function freeAt(db: Db, vendorId: string, h: Pick<Hours, 'zone' | 'minutes'>, times: Date[], hosts: Host[], except?: string): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!times.length || !hosts.length) return out;
  const ids = hosts.map((x) => x.userId);
  const [first, last] = [times[0]!.getTime(), times.at(-1)!.getTime()];
  const [taken, booked] = await Promise.all([
    db
      .select({ hostId: demoSlots.hostId, at: demoSlots.at })
      .from(demoSlots)
      .where(and(inArray(demoSlots.hostId, ids), gte(demoSlots.at, new Date(first)), lt(demoSlots.at, new Date(last + HOUR)), except ? ne(demoSlots.demoId, except) : undefined)),
    db
      .select({ hostId: demos.hostId, startsAt: demos.startsAt })
      .from(demos)
      .where(and(eq(demos.vendorId, vendorId), inArray(demos.hostId, ids), eq(demos.status, 'booked'), gte(demos.startsAt, new Date(first - DAY)), lt(demos.startsAt, new Date(last + DAY)), except ? ne(demos.id, except) : undefined)),
  ]);
  const busy = new Set(taken.map((t) => `${t.hostId} ${t.at.getTime()}`));
  const perDay = new Map<string, number>();
  for (const b of booked) {
    const key = `${b.hostId} ${localDay(b.startsAt, h.zone)}`;
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  for (const t of times) {
    const day = localDay(t, h.zone);
    const quarters = quartersOf(t.getTime(), h.minutes);
    const free = hosts.filter((x) => (perDay.get(`${x.userId} ${day}`) ?? 0) < x.demosADay && !quarters.some((q) => busy.has(`${x.userId} ${q}`)));
    if (free.length) out.set(t.getTime(), free.map((x) => x.userId));
  }
  return out;
}

/** The free host with the fewest demos in the week of that time. */
export async function leastBusy(db: Db, vendorId: string, free: string[], at: Date, zone: string): Promise<string> {
  const day = localDay(at, zone);
  const monday = shiftDay(day, -weekdayOf(day));
  const rows = await db
    .select({ hostId: demos.hostId, n: count() })
    .from(demos)
    .where(and(eq(demos.vendorId, vendorId), inArray(demos.hostId, free), eq(demos.status, 'booked'), gte(demos.startsAt, new Date(dayStart(zone, monday))), lt(demos.startsAt, new Date(dayStart(zone, shiftDay(monday, 7))))))
    .groupBy(demos.hostId);
  const n = new Map(rows.map((r) => [r.hostId, r.n]));
  return free.toSorted((a, b) => (n.get(a) ?? 0) - (n.get(b) ?? 0))[0]!;
}

/** Holds the host for the demo's quarter hours. Throws when one is taken; `slotTaken` recognises it. */
export async function holdSlots(tx: Db, hostId: string, demoId: string, startsAt: Date, endsAt: Date): Promise<void> {
  await tx.delete(demoSlots).where(eq(demoSlots.demoId, demoId));
  const quarters = quartersOf(startsAt.getTime(), (endsAt.getTime() - startsAt.getTime()) / 60_000);
  await tx.insert(demoSlots).values(quarters.map((q) => ({ hostId, demoId, at: new Date(q) })));
}

export function slotTaken(err: unknown): boolean {
  const e = (err instanceof Error && err.cause ? err.cause : err) as { code?: unknown; constraint?: unknown; constraint_name?: unknown };
  return e?.code === '23505' && [e.constraint, e.constraint_name].includes('demo_slots_host_id_at_pk');
}

/** A reminder whose moment has passed at the time of booking is never sent: the booking email said it all. */
export const remindersFor = (startsAt: Date, now: Date) => {
  const left = startsAt.getTime() - now.getTime();
  return { dayRemindedAt: left < 25 * HOUR ? now : null, hourRemindedAt: left < 75 * 60_000 ? now : null };
};

/** One event per email, so one that fails is tried again without repeating the other. */
export async function tell(tx: Db, topic: 'demo.booked' | 'demo.moved' | 'demo.cancelled' | 'demo.soon' | 'demo.ask', d: Pick<DemoRow, 'id' | 'version' | 'hostId'>, to: ('buyer' | 'host')[], now: Date, more: Record<string, unknown> = {}): Promise<void> {
  for (const side of to) await emit(tx, topic, { ...more, demoId: d.id, version: d.version, hostId: d.hostId, to: side }, now);
}

/** Cancels a booked demo that is locked, frees its time and queues the emails. `note` is already encrypted. */
export async function cancelBooked(tx: Db, d: DemoRow, by: 'buyer' | 'business', now: Date, o: { tell?: ('buyer' | 'host')[]; noteEnc?: string; byId?: string } = {}): Promise<void> {
  const version = d.version + 1;
  await tx.update(demos).set({ status: 'cancelled', cancelledBy: by, version, updatedAt: now }).where(eq(demos.id, d.id));
  await tx.delete(demoSlots).where(eq(demoSlots.demoId, d.id));
  await tell(tx, 'demo.cancelled', { ...d, version }, o.tell ?? ['buyer', 'host'], now, { by, byId: o.byId, note: o.noteEnc });
}

const ahead = (now: Date) => and(eq(demos.status, 'booked'), gt(demos.startsAt, now));

/** The booked demo of a request that hasn't started yet, locked. */
export async function lockAheadOf(tx: Db, leadId: string, now: Date): Promise<DemoRow | undefined> {
  return (await tx.select().from(demos).where(and(eq(demos.leadId, leadId), ahead(now))).for('update'))[0];
}

/** The buyer took their request back: a demo still to come goes with it. */
export async function dropDemoOf(tx: Db, leadId: string, now: Date): Promise<boolean> {
  const d = await lockAheadOf(tx, leadId, now);
  if (d) await cancelBooked(tx, d, 'buyer', now, { tell: ['host'] });
  return !!d;
}

/** Gives a booked demo to someone else at the same time. False when they don't take demos or aren't free. */
export async function giveDemo(tx: Db, d: DemoRow, to: string, now: Date): Promise<boolean> {
  const h = (await hoursOf(tx, d.listingId)) ?? { zone: 'UTC' };
  const minutes = (d.endsAt.getTime() - d.startsAt.getTime()) / 60_000;
  const hosts = (await takesDemos(tx, d.vendorId)).filter((x) => x.userId === to);
  if (!(await freeAt(tx, d.vendorId, { zone: h.zone, minutes }, [d.startsAt], hosts, d.id)).size) return false;
  await tx.update(demos).set({ hostId: to, updatedAt: now }).where(eq(demos.id, d.id));
  await holdSlots(tx, to, d.id, d.startsAt, d.endsAt);
  await tell(tx, 'demo.booked', { ...d, hostId: to }, ['host'], now);
  return true;
}

/**
 * Someone who can't host any more: each of their demos goes to a teammate who is free, else it is cancelled and the
 * buyer told. Without `vendorId`, in every business. The audit entries come back, for the caller to write last.
 */
export async function leaveHosting(tx: Db, userId: string, now: Date, vendorId?: string): Promise<AuditEntry[]> {
  const log: AuditEntry[] = [];
  const mine = and(eq(demos.hostId, userId), vendorId ? eq(demos.vendorId, vendorId) : undefined);
  const teams = vendorId ? [{ id: vendorId }] : await tx.selectDistinct({ id: demoHosts.vendorId }).from(demoHosts).where(eq(demoHosts.userId, userId)).orderBy(asc(demoHosts.vendorId));
  for (const t of teams) await lockHosts(tx, t.id);
  await tx.delete(demoHosts).where(and(eq(demoHosts.userId, userId), vendorId ? eq(demoHosts.vendorId, vendorId) : undefined));
  for (const d of await tx.select().from(demos).where(and(mine, ahead(now))).orderBy(asc(demos.startsAt)).for('update')) {
    const h = await hoursOf(tx, d.listingId);
    const minutes = (d.endsAt.getTime() - d.startsAt.getTime()) / 60_000;
    const free = (await freeAt(tx, d.vendorId, { zone: h?.zone ?? 'UTC', minutes }, [d.startsAt], await takesDemos(tx, d.vendorId), d.id)).get(d.startsAt.getTime());
    const to = free ? await leastBusy(tx, d.vendorId, free, d.startsAt, h?.zone ?? 'UTC') : null;
    if (to && (await giveDemo(tx, d, to, now))) await tx.update(leads).set({ assignedTo: to, updatedAt: now }).where(eq(leads.id, d.leadId));
    else await cancelBooked(tx, d, 'business', now, { tell: ['buyer'] });
    log.push({ actorId: null, actorKind: 'system', action: to ? 'demo.handed_over' : 'demo.cancelled', target: `listing:${d.listingId}`, detail: { demo: d.publicId, from: userId, to } });
  }
  return log;
}

/** The times are only needed while they can clash. */
export async function sweepDemoSlots(deps: Pick<Deps, 'db' | 'now'>): Promise<number> {
  return (await deps.db.delete(demoSlots).where(lt(demoSlots.at, new Date(deps.now().getTime() - DAY - QUARTER))).returning({ at: demoSlots.at })).length;
}
