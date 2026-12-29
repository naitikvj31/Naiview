/** Automations as a business sets them up: the list, the form, on and off, and the run log (T01, T02, T04). */
import { and, asc, count, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit } from '../../platform/store';
import { limitsOf } from '../billing';
import { type ListingRow, listingById } from '../catalog';
import { emailKeyOf } from '../identity';
import { appealAfterRequest, newReviewFacts, requestDecided } from '../reviews';
import { leadSummary } from '../commerce';
import { seasonWins } from '../discovery';
import { afterDispute, type By, sweepConnections } from './connect';
import { brokenRule, nextWeekly } from './domain';
import { type AutomationRow, cancelWaiting, causeHandlers, failureHandlers, specOf, sweepRuns } from './runs';
import { asked, automations, orders, runs, type RunState, type Spec, steps } from './tables';

const mine = (l: ListingRow) => and(eq(automations.listingId, l.id), eq(automations.vendorId, l.vendorId!));

export const automationsOf = (db: Db, l: ListingRow): Promise<AutomationRow[]> => db.select().from(automations).where(mine(l)).orderBy(asc(automations.createdAt), asc(automations.id));

export async function automationById(db: Db, l: ListingRow, id: string): Promise<AutomationRow | undefined> {
  const [a] = await db.select().from(automations).where(and(mine(l), eq(automations.id, id)));
  return a;
}

/** Automations a business has on all its pages: the limit is the business's. */
export async function automationCount(db: Db, vendorId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(automations).where(eq(automations.vendorId, vendorId));
  return row?.n ?? 0;
}

const note = (tx: Db, by: By, action: string, now: Date, detail: Record<string, unknown>) =>
  audit(tx, { actorId: by.userId, actorKind: 'user', action: `automation.${action}`, target: `listing:${by.listing.id}`, detail }, now);

/** What the audit log keeps about a set-up: never the names of the people it emails. */
const about = (s: Spec) => ({ trigger: s.trigger, actions: s.actions.map((a) => a.kind) });

/** When a weekly one runs next, or null for the rest. */
const nextOf = (s: Spec, zone: string, now: Date) => (s.trigger === 'weekly' ? nextWeekly(now, zone, s.setting.weekday ?? 1, s.setting.hour ?? 9) : null);

export type SaveResult = { kind: 'saved'; id: string } | { kind: 'full'; most: number } | { kind: 'broken'; message: string };

/** A new automation starts turned on: the form says so on its button. */
export async function createAutomation(deps: Deps, by: By, zone: string, name: string, spec: Spec): Promise<SaveResult> {
  const broken = brokenRule(spec);
  if (broken) return { kind: 'broken', message: broken };
  const now = deps.now();
  const id = uuidv7(now.getTime());
  const vendorId = by.listing.vendorId!;
  return deps.db.transaction(async (tx) => {
    // Two saves at once would both see room for one more.
    await tx.execute(sql`select pg_advisory_xact_lock(724032, hashtext(${vendorId}))`);
    const { automations: most } = await limitsOf({ ...deps, db: tx }, vendorId);
    if ((await automationCount(tx, vendorId)) >= most) return { kind: 'full', most };
    await tx.insert(automations).values({ id, listingId: by.listing.id, vendorId, name, ...spec, enabled: true, enabledAt: now, zone, nextAt: nextOf(spec, zone, now), createdBy: by.userId, createdAt: now, updatedBy: by.userId, updatedAt: now });
    await note(tx, by, 'created', now, { automationId: id, ...about(spec) });
    return { kind: 'saved', id };
  });
}

/** Saves a change. Runs already started keep the steps they started with. */
export async function changeAutomation(deps: Deps, by: By, zone: string, id: string, name: string, spec: Spec): Promise<SaveResult | null> {
  const broken = brokenRule(spec);
  if (broken) return { kind: 'broken', message: broken };
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [a] = await tx.select().from(automations).where(and(mine(by.listing), eq(automations.id, id))).for('update');
    if (!a) return null;
    await tx
      .update(automations)
      .set({ name, setting: spec.setting, checks: spec.checks, waitHours: spec.waitHours, actions: spec.actions, zone, nextAt: a.enabled ? nextOf({ ...spec, trigger: a.trigger }, zone, now) : null, updatedBy: by.userId, updatedAt: now })
      .where(eq(automations.id, id));
    await note(tx, by, 'changed', now, { automationId: id, ...about(spec) });
    return { kind: 'saved', id };
  });
}

export async function turnAutomation(deps: Deps, by: By, id: string, on: boolean): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [a] = await tx.select().from(automations).where(and(mine(by.listing), eq(automations.id, id))).for('update');
    if (!a) return false;
    if (a.enabled === on) return true;
    const spec = specOf(a);
    if (on && brokenRule(spec)) return false;
    await tx.update(automations).set({ enabled: on, enabledAt: on ? now : null, nextAt: on ? nextOf(spec, a.zone, now) : null, updatedBy: by.userId, updatedAt: now }).where(eq(automations.id, id));
    const cancelled = on ? 0 : await cancelWaiting(tx, id, now);
    await note(tx, by, on ? 'turned_on' : 'turned_off', now, { automationId: id, ...(cancelled ? { cancelled } : {}) });
    return true;
  });
}

/** Its past runs stay in the log until their 90 days are up. */
export async function deleteAutomation(deps: Deps, by: By, id: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const gone = await tx.delete(automations).where(and(mine(by.listing), eq(automations.id, id))).returning({ id: automations.id });
    if (!gone.length) return false;
    const cancelled = await cancelWaiting(tx, id, now);
    await note(tx, by, 'deleted', now, { automationId: id, ...(cancelled ? { cancelled } : {}) });
    return true;
  });
}

// ---- The run log --------------------------------------------------------------------------------------------

export type StepRow = typeof steps.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export interface RunView {
  run: RunRow;
  steps: StepRow[];
  /** The order's number, for the people who send invites. */
  order: string | null;
}

const LOG_PAGE = 25;
const ownRuns = (l: ListingRow) => and(eq(runs.listingId, l.id), eq(runs.vendorId, l.vendorId!));

export interface LogFilter {
  state?: RunState;
  automationId?: string;
  /** The last run of the page before. */
  before?: { at: Date; id: string };
}

export async function runLog(db: Db, l: ListingRow, f: LogFilter): Promise<{ rows: RunRow[]; more: boolean }> {
  const rows = await db
    .select()
    .from(runs)
    .where(
      and(
        ownRuns(l),
        f.state ? eq(runs.state, f.state) : undefined,
        f.automationId ? eq(runs.automationId, f.automationId) : undefined,
        f.before ? or(lt(runs.createdAt, f.before.at), and(eq(runs.createdAt, f.before.at), lt(runs.id, f.before.id))) : undefined,
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(LOG_PAGE + 1);
  return { rows: rows.slice(0, LOG_PAGE), more: rows.length > LOG_PAGE };
}

export async function runById(db: Db, l: ListingRow, id: string): Promise<RunRow | undefined> {
  const [r] = await db.select().from(runs).where(and(ownRuns(l), eq(runs.id, id)));
  return r;
}

export async function runView(deps: Deps, l: ListingRow, id: string, showOrder: boolean): Promise<RunView | null> {
  const run = await runById(deps.db, l, id);
  if (!run) return null;
  const [rows, [order]] = await Promise.all([
    deps.db.select().from(steps).where(eq(steps.runId, id)).orderBy(asc(steps.n)),
    showOrder && run.orderId ? deps.db.select({ ref: orders.refEnc }).from(orders).where(eq(orders.id, run.orderId)) : [],
  ]);
  return { run, steps: rows, order: order ? await deps.keys.decrypt(order.ref) : null };
}

/** The last run of each automation, for the list. */
export async function lastRuns(db: Db, l: ListingRow): Promise<Map<string, RunRow>> {
  const rows = await db.selectDistinctOn([runs.automationId]).from(runs).where(ownRuns(l)).orderBy(runs.automationId, desc(runs.createdAt), desc(runs.id));
  return new Map(rows.map((r) => [r.automationId, r]));
}

// ---- Events from the rest of NaiView ------------------------------------------------------------------------

type Handler = (deps: Deps, p: Record<string, unknown>) => Promise<void>;

export const automationHandlers: Record<string, Handler> = {
  ...failureHandlers,
  'review.published': async (deps, p) => {
    const r = await newReviewFacts(deps.db, String(p.reviewId));
    if (r) await causeHandlers.review(deps, r.listingId, String(p.reviewId), r.stars);
  },
  'report.decided': async (deps, p) => {
    // Only when the business asked: a visitor's report is none of its concern.
    if (p.business !== true) return;
    const d = await requestDecided(deps.db, String(p.reviewId), String(p.outcome));
    if (d) await causeHandlers.decided(deps, d, `${d.reviewId}:${(Array.isArray(p.reportIds) ? p.reportIds : []).map(String).sort()[0] ?? 'request'}`);
  },
  'review.decided': async (deps, p) => {
    const d = await appealAfterRequest(deps.db, String(p.decisionId));
    if (d) await causeHandlers.decided(deps, d, String(p.decisionId));
  },
  'vendor.dispute_decided': (deps, p) => afterDispute(deps, String(p.vendorId)),
  // One comes per person to email, so the run key keeps it to one run.
  'promise.kept': (deps, p) => causeHandlers.promise(deps, String(p.listingId), String(p.needId)),
  'awards.approved': async (deps, p) => {
    for (const w of await seasonWins(deps.db, String(p.seasonId))) await causeHandlers.award(deps, w);
  },
  'lead.created': async (deps, p) => {
    const lead = await leadSummary(deps.db, String(p.leadId));
    if (lead) await causeHandlers.request(deps, lead.listingId, String(p.leadId));
  },
};

// ---- Personal data ------------------------------------------------------------------------------------------

/** For a person's own copy of their data: automations they set up, and orders a business still holds here for them. */
export async function automationsExport(deps: Pick<Deps, 'db'>, userId: string) {
  const emailHash = await emailKeyOf(deps, userId);
  const [set, theirs] = await Promise.all([
    deps.db.select().from(automations).where(or(eq(automations.createdBy, userId), sql`${automations.actions} @> ${JSON.stringify([{ to: [userId] }])}::jsonb`)).orderBy(asc(automations.createdAt)),
    emailHash ? deps.db.select().from(orders).where(eq(orders.emailHash, emailHash)).orderBy(asc(orders.receivedAt)) : [],
  ]);
  const product = async (id: string) => (await listingById(deps.db, id))?.name ?? null;
  return {
    automations: await Promise.all(set.map(async (a) => ({ product: await product(a.listingId), name: a.name, setUpByYou: a.createdBy === userId, emailsYou: a.actions.some((x) => x.to?.includes(userId)), on: a.enabled, createdAt: a.createdAt }))),
    ordersWaitingToAskYou: await Promise.all(theirs.map(async (o) => ({ product: await product(o.listingId), receivedAt: o.receivedAt }))),
  };
}

/** Erases a person: as a customer whose order waits, and as a teammate an automation names. */
export async function forgetFromAutomations(tx: Db, userId: string, emailHash: string, now: Date): Promise<void> {
  await tx.update(orders).set({ customerEnc: null, emailHash: null, wipedAt: now }).where(eq(orders.emailHash, emailHash));
  await tx.delete(asked).where(eq(asked.emailHash, emailHash));
  await tx.update(automations).set({ createdBy: null }).where(eq(automations.createdBy, userId));
  await tx.update(automations).set({ updatedBy: null }).where(eq(automations.updatedBy, userId));
  const without = <T extends { to?: string[] }>(actions: T[]) => actions.map((a) => (a.to ? { ...a, to: a.to.filter((id) => id !== userId) } : a));
  const names = JSON.stringify([{ to: [userId] }]);
  for (const a of await tx.select().from(automations).where(sql`${automations.actions} @> ${names}::jsonb`)) await tx.update(automations).set({ actions: without(a.actions) }).where(eq(automations.id, a.id));
  const named = await tx.select().from(runs).where(sql`${runs.spec} -> 'actions' @> ${names}::jsonb`);
  for (const r of named) await tx.update(runs).set({ spec: { ...r.spec, actions: without(r.spec.actions) } }).where(eq(runs.id, r.id));
  if (named.length) await tx.update(steps).set({ told: sql`${steps.told} - ${userId}::text` }).where(inArray(steps.runId, named.map((r) => r.id)));
}

export async function sweepAutomations(deps: Deps): Promise<Record<string, number>> {
  return { ...(await sweepRuns(deps)), ...(await sweepConnections(deps)) };
}
