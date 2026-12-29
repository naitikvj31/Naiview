/**
 * Demos at a set time (B04, S08, V04): a buyer books a free time, the lead rules pick the host, and either side can move
 * or cancel it. Each demo belongs to a request (leads.ts), which holds what the buyer shared. Nothing is charged.
 */
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, type SQL, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { charCount, hostBelongsTo, tidyText } from '../../platform/text';
import { dayStart, localDay, shiftDay } from '../../platform/zone';
import { type ListingRow, listingById, listingsByIds } from '../catalog';
import { teammates } from '../identity';
import { lockRequestPerson, provedDomain, requestTeams } from '../vendors';
import { answersEnd, type CalendarEvent, checkMeetingLink, type DemoResult, demoResult, type Hours, slotTimes } from './demo-rules';
import { cancelBooked, type DemoRow, freeAt, holdSlots, hoursOf, leastBusy, lockHosts, remindersFor, slotTaken, takesDemos, tell } from './demo-store';
import { checkLead, DEMO, LEAD, type LeadDetails, type LeadForm } from './domain';
import { routeLead } from './lead-rules';
import { canAsk, detailsIn, leadAccess, openRequest, sealDetails } from './leads';
import { blockedDomains, DEMO_OUTCOMES, demoHosts, demoHours, type DemoOutcome, demos, leads } from './tables';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ---- What a business sets ----------------------------------------------------------------------------------------

/** Saves a listing's demo hours, or with null, goes back to the request form. Booked demos stay as they are. */
export async function saveHours(deps: Deps, by: string, l: ListingRow, h: Hours | null): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    if (h) {
      const values = { ...h, vendorId: l.vendorId!, updatedBy: by, updatedAt: now };
      await tx.insert(demoHours).values({ listingId: l.id, ...values }).onConflictDoUpdate({ target: demoHours.listingId, set: values });
    } else await tx.delete(demoHours).where(eq(demoHours.listingId, l.id));
    await audit(tx, { actorId: by, actorKind: 'user', action: h ? 'demo_hours.saved' : 'demo_hours.stopped', target: `listing:${l.id}`, detail: h ? { ...h } : {} }, now);
  });
}

/** Each person's limits and whether they added a link. Nobody but the person sees the link itself. */
export async function hostRows(db: Db, vendorId: string): Promise<Map<string, { demosADay: number; requestsADay: number | null; hasLink: boolean }>> {
  const rows = await db.select().from(demoHosts).where(eq(demoHosts.vendorId, vendorId));
  return new Map(rows.map((r) => [r.userId, { demosADay: r.demosADay, requestsADay: r.requestsADay, hasLink: !!r.linkEnc }]));
}

const linkBlocked = async (db: Db, url: string): Promise<boolean> => {
  const host = new URL(url).hostname;
  return (await db.select({ d: blockedDomains.domain }).from(blockedDomains)).some((r) => hostBelongsTo(host, r.d));
};

/** The businesses this person takes demos for, with their own link for each. */
export async function myLinks(deps: Deps, userId: string): Promise<{ vendorId: string; link: string }[]> {
  const teams = await requestTeams(deps, userId);
  if (!teams.length) return [];
  const rows = await deps.db.select().from(demoHosts).where(and(eq(demoHosts.userId, userId), inArray(demoHosts.vendorId, teams.map((t) => t.vendorId))));
  return Promise.all(teams.map(async ({ vendorId }) => {
    const enc = rows.find((r) => r.vendorId === vendorId)?.linkEnc;
    return { vendorId, link: enc ? await deps.keys.decrypt(enc) : '' };
  }));
}

/** Saves the person's own meeting link, or with an empty one removes it. A message when it can't be saved. */
export async function saveLink(deps: Deps, userId: string, vendorId: string, raw: string): Promise<string | null> {
  const now = deps.now();
  let linkEnc: string | null = null;
  if (raw.trim()) {
    const checked = checkMeetingLink(raw, await provedDomain(deps, vendorId));
    if (!checked.ok) return checked.message;
    if (await linkBlocked(deps.db, checked.url)) return 'NaiView has stopped links to this website. Use another meeting service.';
    linkEnc = await deps.keys.encrypt(checked.url);
  }
  return deps.db.transaction(async (tx) => {
    await lockHosts(tx, vendorId);
    if (!(await lockRequestPerson(tx, vendorId, userId))) return 'You no longer answer requests for this business.';
    if (!linkEnc) {
      const [next] = await tx.select({ id: demos.id }).from(demos).where(and(eq(demos.vendorId, vendorId), eq(demos.hostId, userId), eq(demos.status, 'booked'), gt(demos.endsAt, now))).limit(1);
      if (next) return 'Buyers have demos booked with you. Move or cancel those first, or paste a new link instead.';
    }
    await tx
      .insert(demoHosts)
      .values({ vendorId, userId, linkEnc, demosADay: DEMO.demosADay, updatedAt: now })
      .onConflictDoUpdate({ target: [demoHosts.vendorId, demoHosts.userId], set: { linkEnc, updatedAt: now } });
    await audit(tx, { actorId: userId, actorKind: 'user', action: linkEnc ? 'demo_link.saved' : 'demo_link.removed', target: `vendor:${vendorId}` }, now);
    return null;
  });
}

// ---- Free times --------------------------------------------------------------------------------------------------

/** Null when this listing has no demo times: no hours, or nobody who can host. An empty list: all of them are taken. */
export async function freeTimes(deps: Pick<Deps, 'db' | 'now'>, l: ListingRow, only?: { hostId: string; except: string }): Promise<{ hours: Hours; times: Date[] } | null> {
  const hours = await hoursOf(deps.db, l.id);
  if (!hours || !l.vendorId || hours.vendorId !== l.vendorId) return null;
  const hosts = (await takesDemos(deps.db, l.vendorId)).filter((x) => !only || x.userId === only.hostId);
  if (!hosts.length) return null;
  const times = slotTimes(hours, deps.now());
  const free = await freeAt(deps.db, l.vendorId, hours, times, hosts, only?.except);
  return { hours, times: times.filter((t) => free.has(t.getTime())) };
}

/** Runs a booking. Someone else taking the same time in between is an answer, not an error. */
async function orTaken<T>(run: () => Promise<T>): Promise<T | { kind: 'taken' }> {
  try {
    return await run();
  } catch (err) {
    if (slotTaken(err)) return { kind: 'taken' };
    throw err;
  }
}

/** With the hosts locked: who takes this time. The rules choose first, then whoever has the fewest demos that week. */
async function pickHost(tx: Db, l: ListingRow, at: Date, facts: { size: string; language: string }, now: Date, except?: string) {
  const hours = await hoursOf(tx, l.id);
  if (!hours || hours.vendorId !== l.vendorId || !slotTimes(hours, now).some((t) => t.getTime() === at.getTime())) return null;
  const free = (await freeAt(tx, l.vendorId, hours, [at], await takesDemos(tx, l.vendorId), except)).get(at.getTime());
  if (!free) return null;
  const rule = await routeLead(tx, l.vendorId, { ...facts, listingId: l.id }, (p) => free.includes(p));
  return { hours, hostId: rule?.to ?? (await leastBusy(tx, l.vendorId, free, at, hours.zone)), ruleId: rule?.ruleId ?? null };
}

// ---- Booking -----------------------------------------------------------------------------------------------------

export type BookResult =
  | { kind: 'ok'; publicId: string }
  | { kind: 'invalid'; errors: FieldError[] }
  | { kind: 'taken' }
  | { kind: 'already' }
  | { kind: 'closed' }
  | { kind: 'too_many'; retryAfterSec: number };

export async function bookDemo(deps: Deps, viewer: Viewer, l: ListingRow, form: LeadForm, at: Date): Promise<BookResult> {
  if ((await canAsk(deps, viewer, l)) !== 'ok' || viewer.kind !== 'member') return { kind: 'closed' };
  const errors = checkLead({ ...form, kind: 'demo' }, l.attributes.languages ?? []);
  if (errors.length) return { kind: 'invalid', errors };
  if (await openRequest(deps, viewer.id, l.id)) return { kind: 'already' };
  const now = deps.now();
  const limit = await hitLimit(deps.db, `lead:${viewer.id}`, LEAD.perDay, 86_400, now);
  if (!limit.ok) return { kind: 'too_many', retryAfterSec: limit.retryAfterSec };
  const detailsEnc = await sealDetails(deps, viewer, form);
  if (!detailsEnc) return { kind: 'closed' };
  return orTaken<BookResult>(() =>
    deps.db.transaction(async (tx) => {
      await lockHosts(tx, l.vendorId!);
      // Pressing the button twice books once: the second one waits above, then finds the first.
      if (await openRequest({ db: tx, now: deps.now }, viewer.id, l.id)) return { kind: 'already' };
      const pick = await pickHost(tx, l, at, form, now);
      if (!pick) return { kind: 'taken' };
      const lead = { id: uuidv7(now.getTime()), publicId: randomId(6) };
      // Booked is answered: nobody has to reply, so it isn't New and doesn't pass on.
      await tx.insert(leads).values({ ...lead, listingId: l.id, vendorId: l.vendorId!, buyerId: viewer.id, assignedTo: pick.hostId, kind: 'demo', status: 'contacted', detailsEnc, createdAt: now, updatedAt: now });
      const demo = { id: uuidv7(now.getTime()), publicId: randomId(10), hostId: pick.hostId, version: 0 };
      const endsAt = new Date(at.getTime() + pick.hours.minutes * 60_000);
      await tx.insert(demos).values({ ...demo, leadId: lead.id, listingId: l.id, vendorId: l.vendorId!, buyerId: viewer.id, startsAt: at, endsAt, ...remindersFor(at, now), createdAt: now, updatedAt: now });
      await holdSlots(tx, pick.hostId, demo.id, at, endsAt);
      await emit(tx, 'lead.created', { leadId: lead.id, booked: true }, now);
      await tell(tx, 'demo.booked', demo, ['buyer', 'host'], now);
      await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'demo.booked', target: `listing:${l.id}`, detail: { demo: demo.publicId, lead: lead.publicId, to: pick.hostId, rule: pick.ruleId, at: at.toISOString() } }, now);
      return { kind: 'ok', publicId: demo.publicId };
    }),
  );
}

export type Side = 'buyer' | 'business';

/** The demo, when this person is on that side of it: its buyer, its host, or an owner or admin of the business. */
async function reach(deps: Deps, userId: string, side: Side, publicId: string): Promise<{ d: DemoRow; l: ListingRow } | null> {
  const [d] = await deps.db.select().from(demos).where(and(eq(demos.publicId, publicId), side === 'buyer' ? eq(demos.buyerId, userId) : undefined));
  const l = d && (await listingById(deps.db, d.listingId));
  if (!l) return null;
  if (side === 'buyer') return { d, l };
  const access = l.vendorId === d.vendorId ? await leadAccess(deps, userId, l) : null;
  return access === 'all' || (access === 'mine' && d.hostId === userId) ? { d, l } : null;
}

export type ChangeResult = { kind: 'ok' } | { kind: 'taken' } | { kind: 'gone' } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'too_many'; retryAfterSec: number };

const spend = (deps: Deps, userId: string) => hitLimit(deps.db, `demo-changes:${userId}`, DEMO.changesPerDay, 86_400, deps.now());

/** A cancelled demo the buyer can put at a new time: the request still stands and the business still takes them. */
const canRebook = (d: DemoRow, lead: { detailsEnc: string | null; status: string } | undefined, side: Side): boolean => side === 'buyer' && d.status === 'cancelled' && !!lead?.detailsEnc && lead.status !== 'withdrawn';

/** Moves a booked demo to another free time of the same host. After a cancellation, the buyer books anew with whoever is free. */
export async function moveDemo(deps: Deps, viewer: Viewer, side: Side, publicId: string, at: Date): Promise<ChangeResult> {
  const found = await reach(deps, viewer.id, side, publicId);
  if (!found) return { kind: 'gone' };
  const limit = await spend(deps, viewer.id);
  if (!limit.ok) return { kind: 'too_many', retryAfterSec: limit.retryAfterSec };
  const { l } = found;
  const now = deps.now();
  if (found.d.status === 'cancelled' && (await canAsk(deps, viewer, l)) !== 'ok') return { kind: 'gone' };
  return orTaken<ChangeResult>(() =>
    deps.db.transaction(async (tx) => {
      await lockHosts(tx, found.d.vendorId);
      const [lead] = await tx.select().from(leads).where(eq(leads.id, found.d.leadId)).for('update');
      const [d] = await tx.select().from(demos).where(eq(demos.id, found.d.id)).for('update');
      const again = !!d && canRebook(d, lead, side);
      if (!d || !lead || !(again || (d.status === 'booked' && d.startsAt > now && d.hostId))) return { kind: 'gone' };
      let hostId = d.hostId!;
      let minutes: number;
      if (again) {
        const facts = await detailsIn(deps, lead);
        const pick = await pickHost(tx, l, at, { size: facts?.size ?? '', language: facts?.language ?? '' }, now);
        if (!pick) return { kind: 'taken' };
        hostId = pick.hostId;
        minutes = pick.hours.minutes;
      } else {
        if (d.startsAt.getTime() === at.getTime()) return { kind: 'ok' };
        const hours = await hoursOf(tx, l.id);
        const hosts = (await takesDemos(tx, d.vendorId)).filter((x) => x.userId === hostId);
        if (!hours || !slotTimes(hours, now).some((t) => t.getTime() === at.getTime()) || !(await freeAt(tx, d.vendorId, hours, [at], hosts, d.id)).size) return { kind: 'taken' };
        minutes = hours.minutes;
      }
      const endsAt = new Date(at.getTime() + minutes * 60_000);
      const next = { hostId, version: d.version + 1 };
      await tx.update(demos).set({ ...next, status: 'booked', cancelledBy: null, startsAt: at, endsAt, ...remindersFor(at, now), updatedAt: now }).where(eq(demos.id, d.id));
      await holdSlots(tx, hostId, d.id, at, endsAt);
      if (lead.assignedTo !== hostId) await tx.update(leads).set({ assignedTo: hostId, updatedAt: now }).where(eq(leads.id, lead.id));
      await tell(tx, again ? 'demo.booked' : 'demo.moved', { ...d, ...next }, ['buyer', 'host'], now, again ? {} : { was: d.startsAt.toISOString(), by: side, byId: viewer.id });
      await audit(tx, { actorId: viewer.id, actorKind: 'user', action: again ? 'demo.booked_again' : 'demo.moved', target: `listing:${l.id}`, detail: { demo: publicId, by: side, from: d.startsAt.toISOString(), at: at.toISOString() } }, now);
      return { kind: 'ok' };
    }),
  );
}

export async function cancelDemo(deps: Deps, viewer: Viewer, side: Side, publicId: string, rawNote: string): Promise<ChangeResult> {
  const found = await reach(deps, viewer.id, side, publicId);
  if (!found) return { kind: 'gone' };
  const note = tidyText(rawNote);
  if (charCount(note) > DEMO.noteMax) return { kind: 'invalid', errors: [{ field: 'note', message: `Keep it under ${DEMO.noteMax} characters.` }] };
  const now = deps.now();
  // The note is only for the email: it waits encrypted in the queue and is kept nowhere else.
  const noteEnc = note ? await deps.keys.encrypt(note) : undefined;
  return deps.db.transaction(async (tx) => {
    const [d] = await tx.select().from(demos).where(and(eq(demos.id, found.d.id), eq(demos.status, 'booked'), gt(demos.startsAt, now))).for('update');
    if (!d) return { kind: 'gone' };
    await cancelBooked(tx, d, side, now, { noteEnc, byId: viewer.id });
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'demo.cancelled', target: `listing:${d.listingId}`, detail: { demo: publicId, by: side } }, now);
    return { kind: 'ok' };
  });
}

// ---- What happened (V04) -----------------------------------------------------------------------------------------

export const isOutcome = (v: string): v is DemoOutcome => (DEMO_OUTCOMES as readonly string[]).includes(v);

/** The host's word on a demo that has started, or the buyer's on one that has ended. Either can change it for 7 days. */
export async function sayWhatHappened(deps: Deps, viewer: Viewer, side: Side, publicId: string, said: { outcome: DemoOutcome } | { buyerSays: 'yes' | 'no' }): Promise<boolean> {
  const found = await reach(deps, viewer.id, side, publicId);
  if (!found || ('outcome' in said) !== (side === 'business')) return false;
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [d] = await tx.select().from(demos).where(and(eq(demos.id, found.d.id), eq(demos.status, 'booked'))).for('update');
    if (!d || now >= answersEnd(d.endsAt) || now < (side === 'buyer' ? d.endsAt : d.startsAt)) return false;
    await tx.update(demos).set('outcome' in said ? { outcome: said.outcome, outcomeBy: viewer.id, outcomeAt: now, updatedAt: now } : { buyerSays: said.buyerSays, buyerSaidAt: now, updatedAt: now }).where(eq(demos.id, d.id));
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: side === 'buyer' ? 'demo.buyer_said' : 'demo.outcome', target: `listing:${d.listingId}`, detail: { demo: publicId, ...said } }, now);
    return true;
  });
}

// ---- Reading -----------------------------------------------------------------------------------------------------

export interface DemoView {
  publicId: string;
  side: Side;
  isHost: boolean;
  listing: ListingRow;
  status: DemoRow['status'];
  cancelledBy: DemoRow['cancelledBy'];
  startsAt: Date;
  endsAt: Date;
  hostName: string;
  /** For the business only. */
  details: LeadDetails | null;
  leadId: string | null;
  outcome: DemoRow['outcome'];
  buyerSays: DemoRow['buyerSays'];
  result: DemoResult;
  now: Date;
  can: { change: boolean; join: boolean; rebook: boolean; mark: boolean; answer: boolean };
}

const JOIN_FROM = HOUR;
/** The link works from an hour before until an hour after, for the two people in the demo. */
const joinable = (d: DemoRow, now: Date): boolean => d.status === 'booked' && now.getTime() >= d.startsAt.getTime() - JOIN_FROM && now.getTime() <= d.endsAt.getTime() + HOUR;

export const hostNameOf = async (deps: Deps, hostId: string | null): Promise<string> => (hostId && (await teammates(deps, [hostId])).get(hostId)?.name) || 'their team';

export async function demoView(deps: Deps, viewer: Viewer, side: Side, publicId: string): Promise<DemoView | null> {
  const found = await reach(deps, viewer.id, side, publicId);
  if (!found) return null;
  const { d, l } = found;
  const now = deps.now();
  const [[lead], hostName] = await Promise.all([deps.db.select().from(leads).where(eq(leads.id, d.leadId)), hostNameOf(deps, d.hostId)]);
  const booked = d.status === 'booked';
  const open = booked && now < answersEnd(d.endsAt);
  const isHost = side === 'business' && d.hostId === viewer.id;
  return {
    publicId, side, isHost, listing: l, status: d.status, cancelledBy: d.cancelledBy, startsAt: d.startsAt, endsAt: d.endsAt, hostName,
    details: side === 'business' && lead ? await detailsIn(deps, lead) : null,
    leadId: lead?.publicId ?? null,
    outcome: d.outcome, buyerSays: d.buyerSays, result: demoResult(d, now), now,
    can: {
      change: booked && d.startsAt > now,
      join: (side === 'buyer' || isHost) && joinable(d, now),
      rebook: canRebook(d, lead, side),
      mark: side === 'business' && open && d.startsAt <= now,
      answer: side === 'buyer' && open && d.endsAt <= now,
    },
  };
}

/** Times this demo can go to: its own host's when it is moved, anyone's when the buyer books it again. */
export async function timesFor(deps: Deps, viewer: Viewer, side: Side, publicId: string): Promise<{ hours: Hours; times: Date[] } | null> {
  const found = await reach(deps, viewer.id, side, publicId);
  if (!found) return null;
  const { d, l } = found;
  if (d.status === 'cancelled') return freeTimes(deps, l);
  if (!d.hostId) return null;
  const free = await freeTimes(deps, l, { hostId: d.hostId, except: d.id });
  return free && { ...free, times: free.times.filter((t) => t.getTime() !== d.startsAt.getTime()) };
}

/** The host's meeting link, only for the demo's buyer and host, only around its time. */
export async function joinLink(deps: Deps, viewer: Viewer, side: Side, publicId: string): Promise<string | null> {
  const found = await reach(deps, viewer.id, side, publicId);
  if (!found || !found.d.hostId || !joinable(found.d, deps.now()) || (side === 'business' && found.d.hostId !== viewer.id)) return null;
  const [host] = await deps.db.select().from(demoHosts).where(and(eq(demoHosts.vendorId, found.d.vendorId), eq(demoHosts.userId, found.d.hostId)));
  const url = host?.linkEnc ? await deps.keys.decrypt(host.linkEnc) : null;
  return url && !(await linkBlocked(deps.db, url)) ? url : null;
}

export async function calendarFor(deps: Deps, viewer: Viewer, side: Side, publicId: string): Promise<CalendarEvent | null> {
  const v = await demoView(deps, viewer, side, publicId);
  const [d] = v ? await deps.db.select().from(demos).where(eq(demos.publicId, publicId)) : [];
  if (!v || !d) return null;
  const url = `${deps.config.siteUrl}/${side === 'buyer' ? 'account' : 'business'}/demos/${publicId}`;
  const other = side === 'buyer' ? `${v.hostName} of ${v.listing.companyName}` : [v.details?.name ?? 'the buyer', v.details?.company].filter(Boolean).join(' of ');
  return {
    uid: `demo-${publicId}`, version: d.version, startsAt: d.startsAt, endsAt: d.endsAt, updatedAt: d.updatedAt, cancelled: d.status === 'cancelled',
    title: `${v.listing.name} demo with ${other}`,
    text: `Join, move or cancel it on NaiView: ${url}`,
    url,
  };
}

export const MEETING_TABS = ['upcoming', 'past', 'cancelled'] as const;
export type MeetingTab = (typeof MEETING_TABS)[number];

export interface Meeting {
  publicId: string;
  /** Null once the buyer withdrew or their details went after a year. */
  buyer: string | null;
  company: string;
  startsAt: Date;
  endsAt: Date;
  host: string;
  outcome: DemoRow['outcome'];
  buyerSays: DemoRow['buyerSays'];
  result: DemoResult;
  cancelledBy: DemoRow['cancelledBy'];
}

/** A listing's demos for its Meetings page (S08): every one for owners and admins, their own for a host. */
export async function meetingsOf(deps: Deps, l: ListingRow, only: string | null, tab: MeetingTab): Promise<{ items: Meeting[]; counts: Record<MeetingTab, number> }> {
  const now = deps.now();
  const mine = and(eq(demos.listingId, l.id), only ? eq(demos.hostId, only) : undefined);
  const where: Record<MeetingTab, SQL | undefined> = {
    upcoming: and(eq(demos.status, 'booked'), gt(demos.endsAt, now)),
    past: and(eq(demos.status, 'booked'), lte(demos.endsAt, now)),
    cancelled: eq(demos.status, 'cancelled'),
  };
  const [[n], rows] = await Promise.all([
    deps.db
      .select({
        upcoming: sql<number>`count(*) filter (where ${where.upcoming})::int`,
        past: sql<number>`count(*) filter (where ${where.past})::int`,
        cancelled: sql<number>`count(*) filter (where ${where.cancelled})::int`,
      })
      .from(demos)
      .where(mine),
    deps.db
      .select()
      .from(demos)
      .innerJoin(leads, eq(leads.id, demos.leadId))
      .where(and(mine, where[tab]))
      .orderBy(tab === 'upcoming' ? asc(demos.startsAt) : desc(demos.startsAt))
      .limit(100),
  ]);
  const hosts = await teammates(deps, [...new Set(rows.flatMap((r) => (r.demos.hostId ? [r.demos.hostId] : [])))]);
  const items = await Promise.all(
    rows.map(async ({ demos: d, leads: lead }) => {
      const details = await detailsIn(deps, lead);
      return {
        publicId: d.publicId, buyer: details?.name ?? null, company: details?.company ?? '', startsAt: d.startsAt, endsAt: d.endsAt,
        host: (d.hostId && hosts.get(d.hostId)?.name) || 'Nobody yet', outcome: d.outcome, buyerSays: d.buyerSays, result: demoResult(d, now), cancelledBy: d.cancelledBy,
      };
    }),
  );
  return { items, counts: { upcoming: n?.upcoming ?? 0, past: n?.past ?? 0, cancelled: n?.cancelled ?? 0 } };
}

export interface DayDemo {
  publicId: string;
  product: string;
  startsAt: Date;
  endsAt: Date;
  details: LeadDetails | null;
  /** Past the 24 hours a host has to say how it went. */
  late: boolean;
  join: boolean;
}

/** The person's demos of today and the next 7 days, and those to mark, for My day. */
export async function demosOf(deps: Deps, userId: string, zone: string): Promise<{ today: DayDemo[]; soon: DayDemo[]; toMark: DayDemo[] }> {
  const now = deps.now();
  const teams = await requestTeams(deps, userId);
  if (!teams.length) return { today: [], soon: [], toMark: [] };
  const day = localDay(now, zone);
  const [from, to] = [dayStart(zone, day), dayStart(zone, shiftDay(day, 1))];
  const rows = await deps.db
    .select()
    .from(demos)
    .innerJoin(leads, eq(leads.id, demos.leadId))
    .where(and(eq(demos.hostId, userId), inArray(demos.vendorId, teams.map((t) => t.vendorId)), eq(demos.status, 'booked'), gte(demos.startsAt, new Date(from - 8 * DAY)), lt(demos.startsAt, new Date(to + 7 * DAY))))
    .orderBy(asc(demos.startsAt));
  const ls = new Map((await listingsByIds(deps.db, [...new Set(rows.map((r) => r.demos.listingId))])).map((l) => [l.id, l.name]));
  const items = await Promise.all(
    rows.map(async ({ demos: d, leads: lead }) => ({
      d,
      item: { publicId: d.publicId, product: ls.get(d.listingId) ?? 'A product', startsAt: d.startsAt, endsAt: d.endsAt, details: await detailsIn(deps, lead), late: now.getTime() > d.endsAt.getTime() + DEMO.markHours * HOUR, join: joinable(d, now) },
    })),
  );
  const pick = (f: (d: DemoRow) => boolean) => items.filter((x) => f(x.d)).map((x) => x.item);
  return {
    today: pick((d) => d.startsAt.getTime() >= from && d.startsAt.getTime() < to),
    soon: pick((d) => d.startsAt.getTime() >= to),
    toMark: pick((d) => !d.outcome && d.endsAt <= now && now < answersEnd(d.endsAt)),
  };
}

// ---- By the clock ------------------------------------------------------------------------------------------------

/** Queues the reminders 24 hours and 1 hour before (H06, H07) and the question after (H19), each once. */
export async function remindDemos(deps: Pick<Deps, 'db' | 'now'>): Promise<number> {
  const now = deps.now();
  const at = (ms: number) => new Date(now.getTime() + ms);
  const booked = eq(demos.status, 'booked');
  const day = and(booked, isNull(demos.dayRemindedAt), gt(demos.startsAt, at(20 * HOUR)), lte(demos.startsAt, at(DAY)));
  const hour = and(booked, isNull(demos.hourRemindedAt), gt(demos.startsAt, now), lte(demos.startsAt, at(HOUR)));
  // The host said it didn't take place: there is nothing to ask.
  const ask = and(booked, isNull(demos.askedAt), isNull(demos.buyerSays), isNotNull(demos.buyerId), lte(demos.endsAt, at(-DEMO.askAfterHours * HOUR)), gt(demos.endsAt, at(-3 * DAY)), or(isNull(demos.outcome), inArray(demos.outcome, ['held', 'no_show'])));
  return deps.db.transaction(async (tx) => {
    const tomorrow = await tx.update(demos).set({ dayRemindedAt: now }).where(day).returning();
    const soon = await tx.update(demos).set({ hourRemindedAt: now }).where(hour).returning();
    const asked = await tx.update(demos).set({ askedAt: now }).where(ask).returning();
    for (const d of tomorrow) await tell(tx, 'demo.soon', d, ['buyer', 'host'], now, { hours: 24 });
    for (const d of soon) await tell(tx, 'demo.soon', d, ['buyer', 'host'], now, { hours: 1 });
    for (const d of asked) await tell(tx, 'demo.ask', d, ['buyer'], now);
    return tomorrow.length + soon.length + asked.length;
  });
}

/** For a host's own copy of their data: their links and limits. */
export async function hostingExport(deps: Pick<Deps, 'db' | 'keys'>, userId: string) {
  const rows = await deps.db.select().from(demoHosts).where(eq(demoHosts.userId, userId));
  return Promise.all(rows.map(async (r) => ({ business: r.vendorId, meetingLink: r.linkEnc ? await deps.keys.decrypt(r.linkEnc) : null, demosADay: r.demosADay, requestsADay: r.requestsADay })));
}
