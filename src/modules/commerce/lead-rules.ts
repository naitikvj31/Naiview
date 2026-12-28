/**
 * Lead routing (V02): which teammate a new request goes to. Rules are checked from the top and the first match wins; a
 * group takes turns. With no match, the request stays with the business's owners and admins, as it does without rules.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit } from '../../platform/store';
import { TEAM_SIZES } from '../catalog';
import { lockRequestPerson } from '../vendors';
import { leadRulePeople, leadRules } from './tables';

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

/** Picks the person for a new request and moves the turn on. Runs in the transaction that saves the request. */
export async function routeLead(tx: Db, vendorId: string, facts: LeadFacts): Promise<{ to: string; ruleId: string } | null> {
  for (const r of await rulesOf(tx, vendorId)) {
    if (!matches(r, facts)) continue;
    // Two requests at once take turns too: the second waits here, then reads the turn the first one used.
    const [rule] = await tx.select({ id: leadRules.id }).from(leadRules).where(eq(leadRules.id, r.id)).for('update');
    if (!rule) continue;
    const people = await tx.select().from(leadRulePeople).where(eq(leadRulePeople.ruleId, r.id)).orderBy(asc(leadRulePeople.position));
    for (const p of byTurn(people)) {
      if (!(await lockRequestPerson(tx, vendorId, p.userId))) continue;
      const turn = Math.max(...people.map((x) => x.lastTurn)) + 1;
      await tx.update(leadRulePeople).set({ lastTurn: turn }).where(and(eq(leadRulePeople.ruleId, r.id), eq(leadRulePeople.userId, p.userId)));
      return { to: p.userId, ruleId: r.id };
    }
  }
  return null;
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
