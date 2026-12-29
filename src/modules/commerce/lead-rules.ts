/**
 * Lead routing (V02): which teammate a new request goes to. Rules are checked from the top and the first match wins; a
 * group takes turns. A request nobody answers can pass to the next person of its rule. With no match, the request stays with the business's owners and admins, as it does without rules.
 */
import { and, asc, count, eq, gte, inArray, isNotNull, lte, notExists } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit } from '../../platform/store';
import { TEAM_SIZES } from '../catalog';
import { lockRequestPerson, requestTeams } from '../vendors';
import { dayStart, isZone, localDay } from '../../platform/zone';
import { openMinutesAfter, readWeek, type WeekForm } from './demo-rules';
import { DEMO } from './domain';
import { lockHosts } from './demo-store';
import { demoHosts, demos, leadHours, leadRulePeople, leadRules, leads } from './tables';

export const RULES = { max: 20, peopleMax: 10, changesPerDay: 100 } as const;

/** What a rule looks at. An empty string means the buyer didn't say. */
export interface LeadFacts {
  size: string;
  language: string;
  listingId: string;
}
interface Conditions {
  size: string | null;
  language: string | null;
  listingId: string | null;
}
export interface LeadRule extends Conditions {
  id: string;
  /** In the order they were added, with each person's last turn. */
  people: { userId: string; lastTurn: number }[];
}

const matches = (r: Conditions, f: LeadFacts): boolean => (!r.size || r.size === f.size) && (!r.language || r.language === f.language) && (!r.listingId || r.listingId === f.listingId);

/** Whether everything `later` matches is already taken by `earlier`, so `later` is never used. */
export const covers = (earlier: Conditions, later: Conditions): boolean =>
  (!earlier.size || earlier.size === later.size) && (!earlier.language || earlier.language === later.language) && (!earlier.listingId || earlier.listingId === later.listingId);

/** Whose turn it is: the longest since their last one, then the order they were added in. */
const byTurn = <T extends { lastTurn: number }>(people: T[]): T[] => [...people].sort((a, b) => a.lastTurn - b.lastTurn);

export async function rulesOf(db: Db, vendorId: string): Promise<LeadRule[]> {
  const rules = await db.select().from(leadRules).where(eq(leadRules.vendorId, vendorId)).orderBy(asc(leadRules.position), asc(leadRules.id));
  if (!rules.length) return [];
  const people = await db.select().from(leadRulePeople).where(inArray(leadRulePeople.ruleId, rules.map((r) => r.id))).orderBy(asc(leadRulePeople.position));
  return rules.map((r) => ({ id: r.id, size: r.size, language: r.language, listingId: r.listingId, people: people.filter((p) => p.ruleId === r.id).map((p) => ({ userId: p.userId, lastTurn: p.lastTurn })) }));
}

/** Who a request with these facts would go to now, without using up anyone's turn. `active` are the people who can take one. */
export function whoGets(rules: LeadRule[], facts: LeadFacts, active: ReadonlySet<string>): { rule: number; userId: string } | null {
  for (const [i, r] of rules.entries()) {
    const next = matches(r, facts) ? byTurn(r.people).find((p) => active.has(p.userId)) : undefined;
    if (next) return { rule: i + 1, userId: next.userId };
  }
  return null;
}

export type LeadHoursRow = typeof leadHours.$inferSelect;

/** For My day: the working hours of each business this person answers requests for. */
export async function hoursOfTeams(deps: Pick<Deps, 'db'>, userId: string): Promise<LeadHoursRow[]> {
  const teams = await requestTeams(deps, userId);
  return teams.length ? deps.db.select().from(leadHours).where(inArray(leadHours.vendorId, teams.map((t) => t.vendorId))).orderBy(asc(leadHours.vendorId)) : [];
}

export async function leadHoursOf(db: Db, vendorId: string): Promise<LeadHoursRow | null> {
  return (await db.select().from(leadHours).where(eq(leadHours.vendorId, vendorId)))[0] ?? null;
}

/** People who already have as many of today's requests as they may get. Demos have their own limit. */
export async function fullToday(db: Db, vendorId: string, zone: string, now: Date): Promise<Set<string>> {
  const caps = await db.select().from(demoHosts).where(and(eq(demoHosts.vendorId, vendorId), isNotNull(demoHosts.requestsADay)));
  if (!caps.length) return new Set();
  const got = await db
    .select({ id: leads.assignedTo, n: count() })
    .from(leads)
    .where(and(eq(leads.vendorId, vendorId), inArray(leads.assignedTo, caps.map((p) => p.userId)), gte(leads.createdAt, new Date(dayStart(zone, localDay(now, zone)))), notExists(db.select({ id: demos.id }).from(demos).where(eq(demos.leadId, leads.id)))))
    .groupBy(leads.assignedTo);
  const n = new Map(got.map((g) => [g.id, g.n]));
  return new Set(caps.filter((p) => (n.get(p.userId) ?? 0) >= p.requestsADay!).map((p) => p.userId));
}

/** The next person on a rule who can take it, by turn. The rule is locked, so two requests at once take turns too. */
async function nextOn(tx: Db, vendorId: string, ruleId: string, may: (userId: string) => boolean): Promise<{ to: string; others: number } | null> {
  const [rule] = await tx.select({ id: leadRules.id }).from(leadRules).where(eq(leadRules.id, ruleId)).for('update');
  if (!rule) return null;
  const people = await tx.select().from(leadRulePeople).where(eq(leadRulePeople.ruleId, ruleId)).orderBy(asc(leadRulePeople.position));
  for (const p of byTurn(people)) {
    if (!may(p.userId) || !(await lockRequestPerson(tx, vendorId, p.userId))) continue;
    const turn = Math.max(...people.map((x) => x.lastTurn)) + 1;
    await tx.update(leadRulePeople).set({ lastTurn: turn }).where(and(eq(leadRulePeople.ruleId, ruleId), eq(leadRulePeople.userId, p.userId)));
    return { to: p.userId, others: people.length - 1 };
  }
  return null;
}

/**
 * Picks the person for a new request, or for a demo among the hosts who are free then, and moves the turn on. Runs in
 * the transaction that saves it, with the business's hosts locked.
 */
export async function routeLead(tx: Db, vendorId: string, facts: LeadFacts, may: (userId: string) => boolean): Promise<{ to: string; ruleId: string; others: number } | null> {
  for (const r of await rulesOf(tx, vendorId)) {
    const next = matches(r, facts) ? await nextOn(tx, vendorId, r.id, may) : null;
    if (next) return { ...next, ruleId: r.id };
  }
  return null;
}

/** When this person loses a request they don't answer: 15 of the business's working minutes from now. Null when it doesn't pass on. */
export const passTime = (h: LeadHoursRow | null, others: number, now: Date): Date | null => (h?.passOn && others > 0 ? openMinutesAfter(h.week, h.zone, now, DEMO.requestsAnswerIn) : null);

/** Requests whose 15 minutes are over go to the next person of the same rule who hasn't had them; after the last one, to nobody, so owners and admins see them as free. */
export async function passLeads(deps: Pick<Deps, 'db' | 'now'>, tell: (tx: Db, leadId: string, to: string) => Promise<void>): Promise<number> {
  const now = deps.now();
  const due = await deps.db.select({ id: leads.id, vendorId: leads.vendorId }).from(leads).where(lte(leads.passAt, now)).orderBy(asc(leads.passAt)).limit(100);
  let passed = 0;
  for (const { id, vendorId } of due) {
    await deps.db.transaction(async (tx) => {
      await lockHosts(tx, vendorId);
      const [row] = await tx.select().from(leads).where(and(eq(leads.id, id), lte(leads.passAt, now))).for('update');
      if (!row) return;
      const had = [...row.passedBy, ...(row.assignedTo ? [row.assignedTo] : [])];
      const h = await leadHoursOf(tx, vendorId);
      // Answered, taken back or wiped since, or the business turned passing on off: it stays where it is.
      const still = row.status === 'new' && !!row.detailsEnc && !!row.assignedTo && !!h?.passOn;
      const full = still ? await fullToday(tx, vendorId, h.zone, now) : new Set<string>();
      const next = still && row.passRule ? await nextOn(tx, vendorId, row.passRule, (p) => !had.includes(p) && !full.has(p)) : null;
      if (!still) {
        await tx.update(leads).set({ passAt: null }).where(eq(leads.id, id));
        return;
      }
      await tx.update(leads).set({ assignedTo: next?.to ?? null, passAt: next ? passTime(h, next.others, now) : null, passedBy: next ? had : [], updatedAt: now }).where(eq(leads.id, id));
      if (next) await tell(tx, id, next.to);
      await audit(tx, { actorId: null, actorKind: 'system', action: 'lead.passed_on', target: `listing:${row.listingId}`, detail: { lead: row.publicId, from: row.assignedTo, to: next?.to ?? null } }, now);
      passed++;
    });
  }
  return passed;
}

export interface LeadHoursForm {
  zone: string;
  week: WeekForm;
  passOn: boolean;
}

export async function saveLeadHours(deps: Pick<Deps, 'db' | 'now'>, by: string, vendorId: string, f: LeadHoursForm): Promise<FieldError[]> {
  const { week, errors } = readWeek(f.week);
  if (!isZone(f.zone)) errors.push({ field: 'zone', message: 'Choose a time zone from the list.' });
  if (errors.length) return errors;
  const now = deps.now();
  const values = { zone: f.zone, week, passOn: f.passOn, updatedBy: by, updatedAt: now };
  await deps.db.transaction(async (tx) => {
    await tx.insert(leadHours).values({ vendorId, ...values }).onConflictDoUpdate({ target: leadHours.vendorId, set: values });
    await audit(tx, { actorId: by, actorKind: 'user', action: 'lead_hours.saved', target: `vendor:${vendorId}`, detail: { zone: f.zone, week, passOn: f.passOn } }, now);
  });
  return [];
}

export interface CapForm {
  userId: string;
  demos: string;
  requests: string;
}

const whole = (v: string, min: number, max: number): number | null => (/^\d{1,3}$/.test(v.trim()) && Number(v) >= min && Number(v) <= max ? Number(v) : null);

/** The most demos and requests each person gets in a day. Someone who left meanwhile is skipped. */
export async function saveCaps(deps: Pick<Deps, 'db' | 'now'>, by: string, vendorId: string, forms: CapForm[]): Promise<FieldError[]> {
  const errors: FieldError[] = [];
  const caps = forms.map((f) => {
    const demosADay = whole(f.demos, 0, DEMO.demosADayMax);
    const requestsADay = f.requests.trim() ? whole(f.requests, 1, DEMO.requestsADayMax) : null;
    if (demosADay === null) errors.push({ field: `demos-${f.userId}`, message: `Demos a day: a number from 0 to ${DEMO.demosADayMax}.` });
    if (f.requests.trim() && requestsADay === null) errors.push({ field: `requests-${f.userId}`, message: `Requests a day: a number from 1 to ${DEMO.requestsADayMax}, or empty for no limit.` });
    return { userId: f.userId, demosADay: demosADay ?? 0, requestsADay };
  });
  if (errors.length) return errors;
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await lockHosts(tx, vendorId);
    for (const { userId, ...cap } of caps) {
      if (!(await lockRequestPerson(tx, vendorId, userId))) continue;
      await tx.insert(demoHosts).values({ vendorId, userId, ...cap, updatedAt: now }).onConflictDoUpdate({ target: [demoHosts.vendorId, demoHosts.userId], set: { ...cap, updatedAt: now } });
    }
    await audit(tx, { actorId: by, actorKind: 'user', action: 'lead_caps.saved', target: `vendor:${vendorId}`, detail: { caps } }, now);
  });
  return [];
}

export interface RuleForm {
  size: string;
  language: string;
  product: string;
  who: string[];
}
/** What a business can choose from: its products, the languages on their pages, and the people who answer requests. */
export interface RuleChoices {
  products: { id: string; name: string }[];
  languages: string[];
  people: { id: string; name: string }[];
}

export function checkRule(f: RuleForm, c: RuleChoices): FieldError[] {
  const errors: FieldError[] = [];
  if (f.size && !(TEAM_SIZES as readonly string[]).includes(f.size)) errors.push({ field: 'size', message: 'Choose a company size from the list.' });
  if (f.language && !c.languages.includes(f.language)) errors.push({ field: 'language', message: 'Choose a language from the list.' });
  if (f.product && !c.products.some((p) => p.id === f.product)) errors.push({ field: 'product', message: 'Choose one of your products.' });
  if (!f.who.length || !f.who.every((id) => c.people.some((p) => p.id === id))) errors.push({ field: 'who', message: 'Choose at least one person from your team.' });
  else if (f.who.length > RULES.peopleMax) errors.push({ field: 'who', message: `Choose up to ${RULES.peopleMax} people.` });
  return errors;
}

/** Every rule of the business, locked in order, so two people changing them take turns. */
const lockRules = (tx: Db, vendorId: string) => tx.select({ id: leadRules.id }).from(leadRules).where(eq(leadRules.vendorId, vendorId)).orderBy(asc(leadRules.position), asc(leadRules.id)).for('update');

const renumber = async (tx: Db, ids: string[]) => {
  for (const [i, id] of ids.entries()) await tx.update(leadRules).set({ position: i }).where(eq(leadRules.id, id));
};

/** Adds a rule at the bottom. False when the business has as many as it may, or someone chosen just left. */
export async function addRule(deps: Pick<Deps, 'db' | 'now'>, by: string, vendorId: string, f: RuleForm): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const n = (await lockRules(tx, vendorId)).length;
    if (n >= RULES.max) return false;
    const who = [...new Set(f.who)];
    for (const id of who) if (!(await lockRequestPerson(tx, vendorId, id))) return false;
    const id = uuidv7(now.getTime());
    await tx.insert(leadRules).values({ id, vendorId, position: n, size: f.size || null, language: f.language || null, listingId: f.product || null, createdAt: now });
    await tx.insert(leadRulePeople).values(who.map((userId, position) => ({ ruleId: id, userId, position })));
    await audit(tx, { actorId: by, actorKind: 'user', action: 'lead_rule.added', target: `vendor:${vendorId}`, detail: { rule: id, size: f.size, language: f.language, listingId: f.product, who } }, now);
    return true;
  });
}

/** Changes a rule where it stands. People who stay on it keep their turn; new ones come first. */
export async function editRule(deps: Pick<Deps, 'db' | 'now'>, by: string, vendorId: string, id: string, f: RuleForm): Promise<'ok' | 'gone' | 'left'> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    if (!(await lockRules(tx, vendorId)).some((r) => r.id === id)) return 'gone';
    const who = [...new Set(f.who)];
    for (const p of who) if (!(await lockRequestPerson(tx, vendorId, p))) return 'left';
    const turns = new Map((await tx.select().from(leadRulePeople).where(eq(leadRulePeople.ruleId, id))).map((p) => [p.userId, p.lastTurn]));
    await tx.update(leadRules).set({ size: f.size || null, language: f.language || null, listingId: f.product || null }).where(eq(leadRules.id, id));
    await tx.delete(leadRulePeople).where(eq(leadRulePeople.ruleId, id));
    await tx.insert(leadRulePeople).values(who.map((userId, position) => ({ ruleId: id, userId, position, lastTurn: turns.get(userId) ?? 0 })));
    await audit(tx, { actorId: by, actorKind: 'user', action: 'lead_rule.changed', target: `vendor:${vendorId}`, detail: { rule: id, size: f.size, language: f.language, listingId: f.product, who } }, now);
    return 'ok';
  });
}

/** One place up, or gone. False when it isn't this business's rule. */
export async function changeRule(deps: Pick<Deps, 'db' | 'now'>, by: string, vendorId: string, id: string, what: 'up' | 'remove'): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const ids = (await lockRules(tx, vendorId)).map((r) => r.id);
    const at = ids.indexOf(id);
    if (at < 0) return false;
    ids.splice(at, 1);
    if (what === 'up') ids.splice(Math.max(0, at - 1), 0, id);
    else await tx.delete(leadRules).where(eq(leadRules.id, id));
    await renumber(tx, ids);
    await audit(tx, { actorId: by, actorKind: 'user', action: what === 'up' ? 'lead_rule.moved_up' : 'lead_rule.removed', target: `vendor:${vendorId}`, detail: { rule: id } }, now);
    return true;
  });
}
