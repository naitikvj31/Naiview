/** NaiView status: what the team posts, and what the page and the feed read. */
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import { EDGE_TAG } from '../../platform/http/context';
import { audit } from '../../platform/store';
import { type Impact, type Incident, type IncidentState, type Level, levelOf, type Part, partsNow, phaseOf, STATUS, worstLevel } from './domain';
import { incidents, incidentUpdates } from './tables';

const DAY = 86_400_000;

export interface Update {
  id: string;
  incidentId: string;
  /** An incident's state, or for maintenance "planned", "done" or "cancelled". */
  state: string;
  body: string;
  at: Date;
}

export interface StatusData {
  items: Incident[];
  updates: Map<string, Update[]>;
}

/** Short and stable, for the audit log and the desk. */
export const incidentRef = (id: string): string => `ST-${id.replace(/-/g, '').slice(-6).toUpperCase()}`;

const toIncident = (r: typeof incidents.$inferSelect): Incident => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  impact: r.impact,
  parts: r.parts,
  state: r.state,
  startsAt: r.startsAt,
  endsAt: r.endsAt,
  doneAt: r.doneAt,
  review: r.review,
  createdAt: r.createdAt,
});

/** Everything that touches the last 90 days, plus maintenance still to come. */
export async function loadStatus(deps: Deps): Promise<StatusData> {
  const from = new Date(deps.now().getTime() - (STATUS.days + 1) * DAY);
  const rows = await deps.db
    .select()
    .from(incidents)
    .where(or(gte(incidents.startsAt, from), isNull(incidents.endsAt), gte(incidents.endsAt, from)))
    .orderBy(desc(incidents.startsAt));
  const items = rows.map(toIncident);
  const updates = new Map<string, Update[]>();
  if (items.length) {
    const ups = await deps.db
      .select()
      .from(incidentUpdates)
      .where(inArray(incidentUpdates.incidentId, items.map((x) => x.id)))
      .orderBy(desc(incidentUpdates.at), desc(incidentUpdates.id));
    for (const u of ups) {
      const list = updates.get(u.incidentId) ?? [];
      list.push({ id: u.id, incidentId: u.incidentId, state: u.state, body: u.body, at: u.at });
      updates.set(u.incidentId, list);
    }
  }
  return { items, updates };
}

export async function incidentById(deps: Deps, id: string): Promise<{ item: Incident; updates: Update[] } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await deps.db.select().from(incidents).where(eq(incidents.id, id)).limit(1);
  if (!row) return null;
  const ups = await deps.db.select().from(incidentUpdates).where(eq(incidentUpdates.incidentId, id)).orderBy(desc(incidentUpdates.at), desc(incidentUpdates.id));
  return { item: toIncident(row), updates: ups.map((u) => ({ id: u.id, incidentId: u.incidentId, state: u.state, body: u.body, at: u.at })) };
}

/** For the help center: the worst thing happening now, if anything. */
export async function statusNow(deps: Deps): Promise<{ level: Level; title: string | null }> {
  const now = deps.now();
  const rows = await deps.db
    .select()
    .from(incidents)
    .where(
      or(
        and(eq(incidents.kind, 'incident'), sql`${incidents.state} <> 'resolved'`),
        and(eq(incidents.kind, 'maintenance'), lt(incidents.startsAt, now), isNull(incidents.doneAt), gte(incidents.endsAt, now)),
      ),
    );
  const live = rows.map(toIncident).filter((x) => (x.kind === 'incident' ? x.startsAt <= now : phaseOf(x, now) === 'now'));
  const worst = worstLevel(Object.values(partsNow(live, now)));
  const top = live.filter((x) => levelOf(x) === worst);
  return { level: worst, title: top.length === 1 ? top[0]!.title : null };
}

const purge = (deps: Deps) => deps.edge.purge([EDGE_TAG.status]);

export async function postIncident(deps: Deps, staffId: string, v: { title: string; parts: Part[]; impact: Impact; startsAt: Date; body: string }): Promise<string> {
  const now = deps.now();
  const id = uuidv7();
  await deps.db.transaction(async (tx) => {
    await tx.insert(incidents).values({ id, kind: 'incident', title: v.title, impact: v.impact, parts: v.parts, state: 'investigating', startsAt: v.startsAt, createdBy: staffId, createdAt: now });
    await tx.insert(incidentUpdates).values({ id: uuidv7(), incidentId: id, state: 'investigating', body: v.body, staffId, at: now });
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'status.incident_posted', target: incidentRef(id), detail: { impact: v.impact, parts: v.parts } }, now);
  });
  await purge(deps);
  return id;
}

export async function planMaintenance(deps: Deps, staffId: string, v: { title: string; parts: Part[]; startsAt: Date; endsAt: Date; body: string }): Promise<string> {
  const now = deps.now();
  const id = uuidv7();
  await deps.db.transaction(async (tx) => {
    await tx.insert(incidents).values({ id, kind: 'maintenance', title: v.title, parts: v.parts, startsAt: v.startsAt, endsAt: v.endsAt, createdBy: staffId, createdAt: now });
    await tx.insert(incidentUpdates).values({ id: uuidv7(), incidentId: id, state: 'planned', body: v.body, staffId, at: now });
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'status.maintenance_planned', target: incidentRef(id), detail: { parts: v.parts } }, now);
  });
  await purge(deps);
  return id;
}

/** False when it is already fixed or isn't an incident. */
export async function postUpdate(deps: Deps, staffId: string, id: string, v: { state: IncidentState; impact: Impact; body: string }): Promise<boolean> {
  const now = deps.now();
  const ok = await deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(incidents)
      .set({ state: v.state, impact: v.impact, endsAt: v.state === 'resolved' ? now : null })
      .where(and(eq(incidents.id, id), eq(incidents.kind, 'incident'), sql`${incidents.state} <> 'resolved'`))
      .returning({ id: incidents.id });
    if (!rows.length) return false;
    await tx.insert(incidentUpdates).values({ id: uuidv7(), incidentId: id, state: v.state, body: v.body, staffId, at: now });
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: v.state === 'resolved' ? 'status.incident_fixed' : 'status.incident_update', target: incidentRef(id), detail: { state: v.state, impact: v.impact } }, now);
    return true;
  });
  if (ok) await purge(deps);
  return ok;
}

/**
 * Maintenance that hasn't started is taken off the page; the audit log keeps that it was planned. Maintenance under way
 * is marked done, with a last update.
 */
export async function closeMaintenance(deps: Deps, staffId: string, id: string, body: string): Promise<'cancelled' | 'done' | null> {
  const now = deps.now();
  const out = await deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(incidents).where(and(eq(incidents.id, id), eq(incidents.kind, 'maintenance'))).for('update').limit(1);
    if (!row) return null;
    const phase = phaseOf(toIncident(row), now);
    if (phase === 'done') return null;
    if (phase === 'coming') await tx.delete(incidents).where(eq(incidents.id, id));
    else {
      await tx.update(incidents).set({ doneAt: now }).where(eq(incidents.id, id));
      await tx.insert(incidentUpdates).values({ id: uuidv7(), incidentId: id, state: 'done', body, staffId, at: now });
    }
    const state = phase === 'coming' ? 'cancelled' : 'done';
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: `status.maintenance_${state}`, target: incidentRef(id), detail: { title: row.title } }, now);
    return state;
  });
  if (out) await purge(deps);
  return out;
}

/** The written review, once it's fixed. It can be corrected later; the audit log keeps each change. */
export async function writeReview(deps: Deps, staffId: string, id: string, review: string): Promise<boolean> {
  const now = deps.now();
  const ok = await deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(incidents)
      .set({ review })
      .where(and(eq(incidents.id, id), eq(incidents.kind, 'incident'), eq(incidents.state, 'resolved')))
      .returning({ id: incidents.id });
    if (!rows.length) return false;
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'status.review_written', target: incidentRef(id) }, now);
    return true;
  });
  if (ok) await purge(deps);
  return ok;
}

/** For the feed: the newest updates first. */
export async function recentUpdates(deps: Deps, limit = 50): Promise<(Update & { title: string; kind: Incident['kind'] })[]> {
  const from = new Date(deps.now().getTime() - STATUS.days * DAY);
  const rows = await deps.db
    .select({ u: incidentUpdates, title: incidents.title, kind: incidents.kind })
    .from(incidentUpdates)
    .innerJoin(incidents, eq(incidents.id, incidentUpdates.incidentId))
    .where(gte(incidentUpdates.at, from))
    .orderBy(desc(incidentUpdates.at), asc(incidentUpdates.id))
    .limit(limit);
  return rows.map((r) => ({ id: r.u.id, incidentId: r.u.incidentId, state: r.u.state, body: r.u.body, at: r.u.at, title: r.title, kind: r.kind }));
}

/** Incidents go 400 days after they end: the page shows 90. */
export async function sweepStatus(deps: Deps): Promise<{ incidents: number }> {
  const before = new Date(deps.now().getTime() - STATUS.keepDays * DAY);
  const gone = await deps.db
    .delete(incidents)
    .where(or(and(eq(incidents.kind, 'incident'), lt(incidents.endsAt, before)), and(eq(incidents.kind, 'maintenance'), lt(sql`coalesce(${incidents.doneAt}, ${incidents.endsAt})`, before))))
    .returning({ id: incidents.id });
  return { incidents: gone.length };
}
