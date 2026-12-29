/** A team working its requests: who has one, when to follow up, the private note, and My day (V01). */
import { and, asc, eq, gt, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit } from '../../platform/store';
import { charCount, num, tidyText } from '../../platform/text';
import { localDay } from '../../platform/zone';
import { listingsByIds } from '../catalog';
import { lockRequestPerson, requestPeople, requestTeams } from '../vendors';
import { isDay } from './demo-rules';
import { giveDemo, leaveHosting, lockAheadOf, lockHosts } from './demo-store';
import { LEAD } from './domain';
import { detailsIn, type LeadRow, OPEN } from './leads';
import { demoHosts, demos, leadRulePeople, leadRules, leads } from './tables';

const DAY = 86_400_000;

/**
 * Gives a request to someone, or back to the owners and admins. A booked demo goes along, so it needs someone who takes
 * demos and is free then (`busy`). `gone`: either side of it no longer holds.
 */
export async function assignLead(deps: Deps, by: string, listingId: string, publicId: string, to: string | null): Promise<'ok' | 'gone' | 'busy'> {
  const now = deps.now();
  const mine = and(eq(leads.listingId, listingId), eq(leads.publicId, publicId), isNotNull(leads.detailsEnc));
  return deps.db.transaction(async (tx) => {
    const [before] = await tx.select({ vendorId: leads.vendorId }).from(leads).where(mine);
    if (!before) return 'gone';
    await lockHosts(tx, before.vendorId);
    const [row] = await tx.select().from(leads).where(mine).for('update');
    if (!row || (to && !(await lockRequestPerson(tx, row.vendorId, to)))) return 'gone';
    if (row.assignedTo === to) return 'ok';
    const demo = await lockAheadOf(tx, row.id, now);
    if (demo && demo.hostId !== to && (!to || !(await giveDemo(tx, demo, to, now)))) return 'busy';
    await tx.update(leads).set({ assignedTo: to, passAt: null, updatedAt: now }).where(eq(leads.id, row.id));
    // H05 tells them about a demo.
    if (to && to !== by && !demo) await emit(tx, 'lead.assigned', { leadId: row.id, to }, now);
    await audit(tx, { actorId: by, actorKind: 'user', action: 'lead.assigned', target: `listing:${listingId}`, detail: { lead: publicId, from: row.assignedTo, to } }, now);
    return 'ok';
  });
}

/** "I've got this": the request stays with the person who has it. */
export async function acceptLead(deps: Deps, userId: string, listingId: string, publicId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(leads)
      .set({ passAt: null, updatedAt: now })
      .where(and(eq(leads.listingId, listingId), eq(leads.publicId, publicId), eq(leads.assignedTo, userId), isNotNull(leads.passAt)))
      .returning({ id: leads.id });
    if (row) await audit(tx, { actorId: userId, actorKind: 'user', action: 'lead.accepted', target: `listing:${listingId}`, detail: { lead: publicId } }, now);
    return !!row;
  });
}

export interface PlanForm {
  /** YYYY-MM-DD, or empty for none. */
  followUp: string;
  note: string;
}

/** `today` is the reader's. A date already saved may stay after it passes, so the note can still be changed. */
export function checkPlan(f: PlanForm, today: string, saved: string | null): FieldError[] {
  const errors: FieldError[] = [];
  const last = new Date(Date.parse(`${today}T00:00:00Z`) + LEAD.followUpDays * DAY).toISOString().slice(0, 10);
  if (f.followUp && f.followUp !== saved && (!isDay(f.followUp) || f.followUp < today || f.followUp > last)) errors.push({ field: 'followUp', message: 'Choose a day from today to a year from now.' });
  if (charCount(f.note) > LEAD.noteMax) errors.push({ field: 'note', message: `Keep it under ${num(LEAD.noteMax)} characters.` });
  return errors;
}

/** Saves the follow-up date and the note. `only` keeps an editor to the requests they have. */
export async function planLead(deps: Deps, by: string, listingId: string, publicId: string, f: PlanForm, only?: string): Promise<boolean> {
  const now = deps.now();
  const note = tidyText(f.note);
  const noteEnc = note ? await deps.keys.encrypt(note) : null;
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(leads)
      .set({ followUpOn: f.followUp || null, noteEnc, passAt: null, updatedAt: now })
      .where(and(eq(leads.listingId, listingId), eq(leads.publicId, publicId), ne(leads.status, 'withdrawn'), isNotNull(leads.detailsEnc), only ? eq(leads.assignedTo, only) : undefined))
      .returning({ id: leads.id });
    if (!row) return false;
    // The note itself stays out of the audit log, which can't forget.
    await audit(tx, { actorId: by, actorKind: 'user', action: 'lead.planned', target: `listing:${listingId}`, detail: { lead: publicId, followUp: f.followUp || null, note: !!note } }, now);
    return true;
  });
}

/** Takes requests and rule places from anyone who can't answer for this business any more. Safe to run twice. */
async function handBack(deps: Pick<Deps, 'db' | 'keys' | 'now'>, vendorId: string): Promise<void> {
  const active = new Set((await requestPeople(deps, vendorId)).map((p) => p.id));
  const [held, listed, hosts, hosting] = await Promise.all([
    deps.db.selectDistinct({ id: leads.assignedTo }).from(leads).where(and(eq(leads.vendorId, vendorId), isNotNull(leads.assignedTo), inArray(leads.status, [...OPEN]))),
    deps.db.selectDistinct({ id: leadRulePeople.userId }).from(leadRulePeople).innerJoin(leadRules, eq(leadRules.id, leadRulePeople.ruleId)).where(eq(leadRules.vendorId, vendorId)),
    deps.db.select({ id: demoHosts.userId }).from(demoHosts).where(eq(demoHosts.vendorId, vendorId)),
    deps.db.selectDistinct({ id: demos.hostId }).from(demos).where(and(eq(demos.vendorId, vendorId), isNotNull(demos.hostId), eq(demos.status, 'booked'), gt(demos.startsAt, deps.now()))),
  ]);
  for (const id of new Set([...held, ...listed, ...hosts, ...hosting].map((r) => r.id!))) {
    if (active.has(id)) continue;
    await deps.db.transaction(async (tx) => {
      // Let back in since: they keep what they have.
      if (await lockRequestPerson(tx, vendorId, id)) return;
      const now = deps.now();
      const log = await leaveHosting(tx, id, now, vendorId);
      const back = await release(tx, id, now, vendorId);
      for (const entry of log) await audit(tx, entry, now);
      for (const r of back) {
        await audit(tx, { actorId: null, actorKind: 'system', action: 'lead.handed_back', target: `listing:${r.listingId}`, detail: { lead: r.publicId, from: id } }, now);
      }
    });
  }
}

/** Erasing an account: nothing about requests points at the person any more, in any business. The erasure's own audit entry covers it. */
export async function returnLeadsOf(tx: Db, userId: string, now: Date): Promise<void> {
  const log = await leaveHosting(tx, userId, now);
  await release(tx, userId, now);
  await tx.update(leads).set({ assignedTo: null }).where(eq(leads.assignedTo, userId));
  await tx.update(leads).set({ passedBy: sql`array_remove(${leads.passedBy}, ${userId}::uuid)` }).where(sql`${userId}::uuid = any(${leads.passedBy})`);
  await tx.update(demos).set({ hostId: null }).where(eq(demos.hostId, userId));
  await tx.update(demos).set({ outcomeBy: null }).where(eq(demos.outcomeBy, userId));
  for (const entry of log) await audit(tx, entry, now);
}

async function release(tx: Db, userId: string, now: Date, vendorId?: string): Promise<{ publicId: string; listingId: string }[]> {
  const back = await tx
    .update(leads)
    .set({ assignedTo: null, passAt: null, updatedAt: now })
    .where(and(eq(leads.assignedTo, userId), inArray(leads.status, [...OPEN]), vendorId ? eq(leads.vendorId, vendorId) : undefined))
    .returning({ publicId: leads.publicId, listingId: leads.listingId });
  const rules = vendorId ? tx.select({ id: leadRules.id }).from(leadRules).where(eq(leadRules.vendorId, vendorId)) : undefined;
  await tx.delete(leadRulePeople).where(and(eq(leadRulePeople.userId, userId), rules ? inArray(leadRulePeople.ruleId, rules) : undefined));
  return back;
}

export const leadTeamHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'team.removed': (deps, p) => handBack(deps, String(p.vendorId)),
  'team.role_changed': (deps, p) => handBack(deps, String(p.vendorId)),
  // A page that moved to someone else lost its whole team.
  'vendor.dispute_decided': async (deps, p) => {
    if (p.vendorId) await handBack(deps, String(p.vendorId));
  },
};

export interface DayItem {
  publicId: string;
  slug: string;
  product: string;
  name: string;
  company: string;
  kind: LeadRow['kind'];
  status: LeadRow['status'];
  followUpOn: string | null;
  createdAt: Date;
}
export interface MyDay {
  today: string;
  due: DayItem[];
  fresh: DayItem[];
  later: DayItem[];
  /** For owners and admins: open requests nobody has. */
  free: DayItem[];
  seesFree: boolean;
}

/** What is mine and due, across every business I answer for. Null when I answer for none. */
export async function myDay(deps: Deps, userId: string, zone: string): Promise<MyDay | null> {
  const teams = await requestTeams(deps, userId);
  if (!teams.length) return null;
  const all = teams.filter((t) => t.all).map((t) => t.vendorId);
  const open = and(isNotNull(leads.detailsEnc), inArray(leads.status, [...OPEN]));
  const [mine, others, people] = await Promise.all([
    deps.db.select().from(leads).where(and(open, eq(leads.assignedTo, userId), inArray(leads.vendorId, teams.map((t) => t.vendorId)))).orderBy(asc(leads.createdAt)).limit(200),
    all.length ? deps.db.select().from(leads).where(and(open, inArray(leads.vendorId, all))).orderBy(asc(leads.createdAt)).limit(500) : [],
    Promise.all(all.map(async (v) => [v, new Set((await requestPeople(deps, v)).map((p) => p.id))] as const)),
  ]);
  const active = new Map(people);
  // Someone who just left still shows as holding a request until the event that hands it back has run.
  const free = others.filter((r) => !r.assignedTo || !active.get(r.vendorId)!.has(r.assignedTo)).slice(0, 100);
  const ls = new Map((await listingsByIds(deps.db, [...new Set([...mine, ...free].map((r) => r.listingId))])).map((l) => [l.id, l]));
  const items = async (rows: LeadRow[]) =>
    (
      await Promise.all(
        rows.map(async (r) => {
          const l = ls.get(r.listingId);
          const d = await detailsIn(deps, r);
          return l && d ? { publicId: r.publicId, slug: l.slug, product: l.name, name: d.name, company: d.company, kind: r.kind, status: r.status, followUpOn: r.followUpOn, createdAt: r.createdAt } : null;
        }),
      )
    ).filter((x) => x !== null);
  const today = localDay(deps.now(), zone);
  const have = await items(mine);
  const byDate = (a: DayItem, b: DayItem) => (a.followUpOn ?? '9').localeCompare(b.followUpOn ?? '9');
  const isDue = (x: DayItem) => !!x.followUpOn && x.followUpOn <= today;
  const isFresh = (x: DayItem) => !x.followUpOn && x.status === 'new';
  return {
    today,
    due: have.filter(isDue).sort(byDate),
    fresh: have.filter(isFresh),
    later: have.filter((x) => !isDue(x) && !isFresh(x)).sort(byDate),
    free: await items(free),
    seesFree: all.length > 0,
  };
}
