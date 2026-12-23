/** Security incidents (X06): opened, worked and closed on the desk. Every change writes the audit log. */
import { asc, count, desc, eq, ne } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { Db } from '../../platform/db/client';
import { audit } from '../../platform/store';
import { contactOf, namesOf } from '../staff';
import { type Breach, BREACH, closeBlock, incidentRef, PARTY_NAME, type Party, type SecurityIncident, type Severity, sevName, type Step } from './incident-domain';
import { incidentSteps, securityIncidents } from './tables';

type Row = typeof securityIncidents.$inferSelect;
const viewOf = ({ createdBy: _, ...r }: Row): SecurityIncident => r;
const breachName = (b: Breach) => BREACH.find(([k]) => k === b)![1];

async function step(tx: Db, incidentId: string, staffId: string, at: Date, now: Date, text: string, detail = ''): Promise<void> {
  await tx.insert(incidentSteps).values({ id: uuidv7(), incidentId, at, step: text, detail, staffId, createdAt: now });
}

const log = (tx: Db, staffId: string, n: number, action: string, now: Date, detail?: Record<string, unknown>) =>
  audit(tx, { actorKind: 'staff', actorId: staffId, action: `security.incident_${action}`, target: incidentRef(n), detail }, now);

/** The opener leads until someone hands it on. A breach known at the start runs its clock from when it was noticed. */
export async function openIncident(deps: Deps, staffId: string, v: { title: string; severity: Severity; noticedAt: Date; summary: string; breach: Breach }): Promise<number> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const id = uuidv7();
    const [row] = await tx
      .insert(securityIncidents)
      .values({ id, title: v.title, summary: v.summary, severity: v.severity, breach: v.breach, noticedAt: v.noticedAt, breachAt: v.breach === 'yes' ? v.noticedAt : null, leadId: staffId, createdBy: staffId, createdAt: now })
      .returning({ number: securityIncidents.number });
    if (v.noticedAt.getTime() < now.getTime()) await step(tx, id, staffId, v.noticedAt, now, 'Noticed');
    await step(tx, id, staffId, now, now, 'Incident opened', sevName(v.severity));
    await log(tx, staffId, row!.number, 'opened', now, { severity: v.severity, breach: v.breach });
    return row!.number;
  });
}

export interface IncidentLine extends SecurityIncident {
  lead: string;
}

/** Open and contained ones by when they were noticed, oldest first, since their clocks end soonest; closed ones newest first. */
export async function incidentList(deps: Deps, show: 'active' | 'closed', limit = 100): Promise<IncidentLine[]> {
  const rows = await deps.db
    .select()
    .from(securityIncidents)
    .where(show === 'active' ? ne(securityIncidents.state, 'closed') : eq(securityIncidents.state, 'closed'))
    .orderBy(show === 'active' ? asc(securityIncidents.noticedAt) : desc(securityIncidents.closedAt))
    .limit(limit);
  const names = await namesOf(deps, [...new Set(rows.map((r) => r.leadId))]);
  return rows.map((r) => ({ ...viewOf(r), lead: names.get(r.leadId) ?? 'Former team member' }));
}

export async function incidentCounts(deps: Deps): Promise<{ active: number; closed: number }> {
  const rows = await deps.db.select({ state: securityIncidents.state, n: count() }).from(securityIncidents).groupBy(securityIncidents.state);
  const n = (f: (s: string) => boolean) => rows.filter((r) => f(r.state)).reduce((a, r) => a + Number(r.n), 0);
  return { active: n((s) => s !== 'closed'), closed: n((s) => s === 'closed') };
}

export interface IncidentFile {
  x: SecurityIncident;
  steps: Step[];
  /** Team members named on the page. */
  names: Map<string, string>;
}

export async function incidentByNumber(deps: Deps, n: number): Promise<IncidentFile | null> {
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const [row] = await deps.db.select().from(securityIncidents).where(eq(securityIncidents.number, n)).limit(1);
  if (!row) return null;
  const steps = await deps.db
    .select({ at: incidentSteps.at, step: incidentSteps.step, detail: incidentSteps.detail })
    .from(incidentSteps)
    .where(eq(incidentSteps.incidentId, row.id))
    .orderBy(asc(incidentSteps.at), asc(incidentSteps.createdAt));
  const ids = [row.leadId, row.commsId, row.scribeId].filter((v): v is string => !!v);
  return { x: viewOf(row), steps, names: await namesOf(deps, ids) };
}

/** Locks the row so two people can't settle the same clock at once. Null when it is gone or closed. */
async function lockOpen(tx: Db, n: number): Promise<Row | null> {
  const [row] = await tx.select().from(securityIncidents).where(eq(securityIncidents.number, n)).limit(1).for('update');
  return row && row.state !== 'closed' ? row : null;
}

export async function addStep(deps: Deps, staffId: string, n: number, v: { at: Date; step: string; detail: string }): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lockOpen(tx, n);
    if (!row) return false;
    await step(tx, row.id, staffId, v.at, now, v.step, v.detail);
    await log(tx, staffId, n, 'step', now);
    return true;
  });
}

/** A breach found now starts the 72-hour clocks now. */
export async function assessIncident(deps: Deps, staffId: string, n: number, v: { severity: Severity; breach: Breach; impact: string }): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lockOpen(tx, n);
    if (!row) return false;
    const breachAt = v.breach === 'yes' ? (row.breachAt ?? now) : row.breachAt;
    await tx.update(securityIncidents).set({ severity: v.severity, breach: v.breach, breachAt, impact: v.impact }).where(eq(securityIncidents.id, row.id));
    if (v.severity !== row.severity) await step(tx, row.id, staffId, now, now, 'Severity changed', `${sevName(row.severity)} to ${sevName(v.severity)}`);
    if (v.breach !== row.breach) await step(tx, row.id, staffId, now, now, 'Personal data breached?', `${breachName(row.breach)} to ${breachName(v.breach)}`);
    await log(tx, staffId, n, 'assessed', now, { severity: v.severity, breach: v.breach });
    return true;
  });
}

export type NoticeResult = 'ok' | 'gone' | 'settled';

export async function recordNotice(deps: Deps, staffId: string, n: number, v: { party: Party; how: 'told' | 'skipped'; at: Date; note: string }): Promise<NoticeResult> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lockOpen(tx, n);
    if (!row) return 'gone';
    if (row.told[v.party]) return 'settled';
    const told = { ...row.told, [v.party]: { how: v.how, at: v.at.toISOString(), note: v.note, by: staffId } };
    await tx.update(securityIncidents).set({ told }).where(eq(securityIncidents.id, row.id));
    await step(tx, row.id, staffId, v.at, now, v.how === 'told' ? `${PARTY_NAME[v.party]} told` : `${PARTY_NAME[v.party]}: not needed`, v.note);
    await log(tx, staffId, n, 'notice', now, { party: v.party, how: v.how, late: v.party === 'certin' && v.how === 'told' ? v.at.getTime() > row.noticedAt.getTime() + 6 * 3_600_000 : undefined });
    return 'ok';
  });
}

export type RolesResult = 'ok' | 'gone' | 'not-staff';

/** Only people active on the team can hold a role. */
export async function setRoles(deps: Deps, staffId: string, n: number, v: { lead: string; comms: string | null; scribe: string | null }): Promise<RolesResult> {
  const ids = [v.lead, v.comms, v.scribe].filter((x): x is string => !!x);
  const people = await Promise.all(ids.map((id) => (/^[0-9a-f-]{36}$/.test(id) ? contactOf(deps, id) : null)));
  if (people.some((p) => !p)) return 'not-staff';
  const name = new Map(ids.map((id, i) => [id, people[i]!.name]));
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lockOpen(tx, n);
    if (!row) return 'gone';
    await tx.update(securityIncidents).set({ leadId: v.lead, commsId: v.comms, scribeId: v.scribe }).where(eq(securityIncidents.id, row.id));
    const who = (id: string | null) => (id ? name.get(id)! : 'Nobody');
    await step(tx, row.id, staffId, now, now, 'Roles set', `Lead: ${who(v.lead)}. Communications: ${who(v.comms)}. Notes: ${who(v.scribe)}.`);
    await log(tx, staffId, n, 'roles', now);
    return 'ok';
  });
}

async function move(deps: Deps, staffId: string, n: number, from: 'open' | 'contained', to: 'open' | 'contained' | 'closed', review?: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lockOpen(tx, n);
    if (!row || row.state !== from) return false;
    if (to === 'closed' && closeBlock(viewOf(row), now)) return false;
    const set =
      to === 'contained' ? { state: to, containedAt: now } : to === 'open' ? { state: to, containedAt: null } : { state: to, closedAt: now, review: review || null };
    await tx.update(securityIncidents).set(set).where(eq(securityIncidents.id, row.id));
    await step(tx, row.id, staffId, now, now, to === 'contained' ? 'Contained' : to === 'open' ? 'Reopened' : 'Closed');
    await log(tx, staffId, n, to === 'open' ? 'reopened' : to, now);
    return true;
  });
}

export const containIncident = (deps: Deps, staffId: string, n: number) => move(deps, staffId, n, 'open', 'contained');
export const reopenIncident = (deps: Deps, staffId: string, n: number) => move(deps, staffId, n, 'contained', 'open');
export const closeIncident = (deps: Deps, staffId: string, n: number, review: string) => move(deps, staffId, n, 'contained', 'closed', review);
