/** Company security (Y04, section 61): extra domains proved by DNS, a second step for everyone, and session limits. */
import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { randomBytes, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit, hitLimit } from '../../platform/store';
import { hostBelongsTo } from '../../platform/text';
import { emailMoment, sendEmail } from '../../views/email/send';
import { recipientOf, setSessionRules, teammates, twoStepUsers } from '../identity';
import * as repo from './repo';
import { checkNewDomain, RECORD_PREFIX, SECURITY, type SecurityValues, securityChanges, strictest } from './security-rules';
import { vendorDomains, vendorMembers, vendorSecurity, vendors } from './tables';
import type { Team } from './team';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type DomainState = 'claimed' | 'waiting' | 'proved' | 'not_found';

export interface DomainLine {
  /** Null for the domain the business claimed with, which can't be removed here. */
  id: string | null;
  domain: string;
  state: DomainState;
  record: string | null;
  since: Date;
}

export interface SecurityView {
  domains: DomainLine[];
  values: SecurityValues;
  people: number;
  withStep: number;
}

const USUAL: SecurityValues = { everyoneStep: false, days: null, idle: null };

async function securityOf(db: Db, vendorId: string): Promise<SecurityValues> {
  const [s] = await db.select().from(vendorSecurity).where(eq(vendorSecurity.vendorId, vendorId)).limit(1);
  return s ? { everyoneStep: s.everyoneStep, days: s.stayDays, idle: s.idleMinutes } : USUAL;
}

async function activeIds(db: Db, vendorId: string): Promise<string[]> {
  const rows = await db.select({ id: vendorMembers.userId }).from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.status, 'active')));
  return rows.map((r) => r.id);
}

export async function securityView(deps: Pick<Deps, 'db'>, t: Team): Promise<SecurityView> {
  const [rows, values, ids] = await Promise.all([
    deps.db.select().from(vendorDomains).where(eq(vendorDomains.vendorId, t.vendor.id)).orderBy(vendorDomains.addedAt),
    securityOf(deps.db, t.vendor.id),
    activeIds(deps.db, t.vendor.id),
  ]);
  const withStep = await twoStepUsers(deps.db, ids);
  return {
    domains: [
      { id: null, domain: t.vendor.domain, state: 'claimed', record: null, since: t.vendor.verifiedAt ?? t.vendor.createdAt },
      ...rows.map((d) => ({ id: d.id, domain: d.domain, state: d.state as DomainState, record: d.record, since: d.provedAt ?? d.addedAt })),
    ],
    values,
    people: ids.length,
    withStep: withStep.size,
  };
}

/** The domains whose people belong to this business: the one it claimed with, and those proved since. */
export async function domainsOf(db: Db, vendor: { id: string; domain: string }): Promise<string[]> {
  const rows = await db.select({ d: vendorDomains.domain }).from(vendorDomains).where(and(eq(vendorDomains.vendorId, vendor.id), eq(vendorDomains.state, 'proved')));
  return [vendor.domain, ...rows.map((r) => r.d)];
}

/** Whether an email domain is one this business proved after claiming. */
export async function provedFor(db: Db, vendorId: string, emailDomain: string): Promise<boolean> {
  const rows = await db.select({ d: vendorDomains.domain }).from(vendorDomains).where(and(eq(vendorDomains.vendorId, vendorId), eq(vendorDomains.state, 'proved')));
  return rows.some((r) => hostBelongsTo(emailDomain, r.d));
}

const newRecord = () => RECORD_PREFIX + [...randomBytes(10)].map((b) => b.toString(16).padStart(2, '0')).join('');

export type AddDomainResult = { kind: 'ok'; domain: string; record: string } | { kind: 'invalid'; error: string };

export async function addDomain(deps: Deps, t: Team, input: string): Promise<AddDomainResult> {
  const d = input.trim().toLowerCase().replace(/\.$/, '');
  const [mine, others, extra] = await Promise.all([
    deps.db.select({ id: vendorDomains.id }).from(vendorDomains).where(and(eq(vendorDomains.vendorId, t.vendor.id), eq(vendorDomains.domain, d))).limit(1),
    Promise.all([
      deps.db.select({ id: vendorDomains.id }).from(vendorDomains).where(eq(vendorDomains.domain, d)).limit(1),
      deps.db.select({ id: vendors.id }).from(vendors).where(eq(vendors.domain, d)).limit(1),
    ]),
    deps.db.select({ n: sql<number>`count(*)::int` }).from(vendorDomains).where(eq(vendorDomains.vendorId, t.vendor.id)),
  ]);
  const taken = mine.length || d === t.vendor.domain ? 'ours' : others[0].length || others[1].length ? 'other' : null;
  const checked = checkNewDomain(input, taken);
  if (!checked.ok) return { kind: 'invalid', error: checked.error };
  if ((extra[0]?.n ?? 0) >= SECURITY.extraDomains) return { kind: 'invalid', error: `A business can add ${SECURITY.extraDomains} domains. Remove one first.` };
  const now = deps.now();
  const record = newRecord();
  await deps.db.transaction(async (tx) => {
    await tx.insert(vendorDomains).values({ id: uuidv7(now.getTime()), vendorId: t.vendor.id, domain: checked.domain, record, state: 'waiting', addedBy: t.me.id, addedAt: now });
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: 'vendor.domain_added', target: `vendor:${t.vendor.id}`, detail: { domain: checked.domain } }, now);
    await emit(tx, 'vendor.security_changed', { vendorId: t.vendor.id, by: t.me.id, changes: [`${checked.domain} added as a company domain, waiting for its DNS record`] }, now);
  });
  return { kind: 'ok', domain: checked.domain, record };
}

export async function removeDomain(deps: Deps, t: Team, id: string): Promise<string | null> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [gone] = await tx.delete(vendorDomains).where(and(eq(vendorDomains.id, id), eq(vendorDomains.vendorId, t.vendor.id))).returning({ domain: vendorDomains.domain });
    if (!gone) return null;
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: 'vendor.domain_removed', target: `vendor:${t.vendor.id}`, detail: { domain: gone.domain } }, now);
    await emit(tx, 'vendor.security_changed', { vendorId: t.vendor.id, by: t.me.id, changes: [`${gone.domain} removed from the company domains`] }, now);
    return gone.domain;
  });
}

type DomainRow = typeof vendorDomains.$inferSelect;

/** Looks the record up once and keeps the answer. A failed lookup changes nothing. */
async function lookUp(deps: Pick<Deps, 'db' | 'dns' | 'now'>, d: DomainRow): Promise<string | null> {
  const now = deps.now();
  const found = deps.dns ? await deps.dns.txt(d.domain) : null;
  if (found === null) return null;
  const there = found.some((r) => r.trim() === d.record);
  if (there) {
    await deps.db.update(vendorDomains).set({ state: 'proved', checkedAt: now, provedAt: d.state === 'proved' ? d.provedAt : now, missingSince: null }).where(eq(vendorDomains.id, d.id));
    return 'proved';
  }
  if (d.state === 'proved') {
    const since = d.missingSince ?? now;
    const lost = now.getTime() - since.getTime() >= SECURITY.proveHours * HOUR;
    await deps.db.update(vendorDomains).set({ checkedAt: now, missingSince: since, state: lost ? 'not_found' : 'proved' }).where(eq(vendorDomains.id, d.id));
    if (lost) await emit(deps.db, 'vendor.domain_not_found', { domainId: d.id }, now);
    return lost ? 'not_found' : 'proved';
  }
  const late = now.getTime() - d.addedAt.getTime() >= SECURITY.proveHours * HOUR;
  await deps.db.update(vendorDomains).set({ checkedAt: now, state: late ? 'not_found' : d.state }).where(eq(vendorDomains.id, d.id));
  if (late && d.state === 'waiting') await emit(deps.db, 'vendor.domain_not_found', { domainId: d.id }, now);
  return late ? 'not_found' : d.state;
}

export type CheckNow = { kind: 'done'; state: string; failed: boolean } | { kind: 'limited'; retryAfterSec: number };

/** "Check now": the owner doesn't wait for the hour. A domain not found gets another 72 hours from here. */
export async function checkDomainNow(deps: Deps, t: Team, id: string): Promise<CheckNow | null> {
  const [d] = await deps.db.select().from(vendorDomains).where(and(eq(vendorDomains.id, id), eq(vendorDomains.vendorId, t.vendor.id))).limit(1);
  if (!d) return null;
  const limit = await hitLimit(deps.db, `domain-check:${t.vendor.id}`, SECURITY.checksPerHour, 3600, deps.now());
  if (!limit.ok) return { kind: 'limited', retryAfterSec: limit.retryAfterSec };
  if (d.state === 'not_found') {
    await deps.db.update(vendorDomains).set({ state: 'waiting', addedAt: deps.now(), missingSince: null }).where(eq(vendorDomains.id, d.id));
    d.state = 'waiting';
    d.addedAt = deps.now();
  }
  const state = await lookUp(deps, d);
  return { kind: 'done', state: state ?? d.state, failed: state === null };
}

/** Hourly: waiting domains are looked up, and proved ones once a day. */
export async function checkDomains(deps: Pick<Deps, 'db' | 'dns' | 'now'>): Promise<{ domainChecks: number }> {
  if (!deps.dns) return { domainChecks: 0 };
  const now = deps.now();
  const due = await deps.db
    .select()
    .from(vendorDomains)
    .where(
      or(
        and(eq(vendorDomains.state, 'waiting'), or(isNull(vendorDomains.checkedAt), lte(vendorDomains.checkedAt, new Date(now.getTime() - 50 * 60_000)))),
        and(eq(vendorDomains.state, 'proved'), or(isNull(vendorDomains.checkedAt), lte(vendorDomains.checkedAt, new Date(now.getTime() - (SECURITY.recheckHours * HOUR - 10 * 60_000))))),
        and(eq(vendorDomains.state, 'proved'), sql`${vendorDomains.missingSince} is not null`, lte(vendorDomains.checkedAt, new Date(now.getTime() - 50 * 60_000))),
      ),
    )
    .limit(100);
  for (const d of due) await lookUp(deps, d);
  return { domainChecks: due.length };
}

export async function saveSecurity(deps: Deps, t: Team, next: SecurityValues): Promise<string[]> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const before = await securityOf(tx, t.vendor.id);
    const changes = securityChanges(before, next);
    if (!changes.length) return changes;
    await tx
      .insert(vendorSecurity)
      .values({ vendorId: t.vendor.id, everyoneStep: next.everyoneStep, stayDays: next.days, idleMinutes: next.idle, updatedBy: t.me.id, updatedAt: now })
      .onConflictDoUpdate({ target: vendorSecurity.vendorId, set: { everyoneStep: next.everyoneStep, stayDays: next.days, idleMinutes: next.idle, updatedBy: t.me.id, updatedAt: now } });
    // Each teammate's 7 days start on their next visit after the rule goes on.
    if (before.everyoneStep !== next.everyoneStep) await tx.update(vendorMembers).set({ stepDueAt: null }).where(eq(vendorMembers.vendorId, t.vendor.id));
    if (before.days !== next.days || before.idle !== next.idle) await syncSessionRules(tx, await activeIds(tx, t.vendor.id));
    await audit(tx, { actorId: t.me.id, actorKind: 'user', action: 'vendor.security_changed', target: `vendor:${t.vendor.id}`, detail: { ...next } }, now);
    await emit(tx, 'vendor.security_changed', { vendorId: t.vendor.id, by: t.me.id, changes }, now);
    return changes;
  });
}

/** A person's session limits are the strictest of the teams they are active on. Call after any change to who is on a team. */
export async function syncSessionRules(db: Db, userIds: string[]): Promise<void> {
  if (!userIds.length) return;
  const rows = await db
    .select({ userId: vendorMembers.userId, days: vendorSecurity.stayDays, idle: vendorSecurity.idleMinutes })
    .from(vendorMembers)
    .leftJoin(vendorSecurity, eq(vendorSecurity.vendorId, vendorMembers.vendorId))
    .where(and(inArray(vendorMembers.userId, userIds), eq(vendorMembers.status, 'active')));
  await setSessionRules(
    db,
    userIds.map((id) => ({ userId: id, ...strictest(rows.filter((r) => r.userId === id)) })),
  );
}

export interface StepDue {
  vendorId: string;
  name: string;
  due: Date;
}

/**
 * Teams that ask everyone for a second step, for a person who hasn't turned it on. Their 7 days start on this visit,
 * the first after the rule went on.
 */
export async function companyStepDue(db: Db, userId: string, now: Date): Promise<StepDue[]> {
  const rows = await db
    .select({ vendorId: vendorMembers.vendorId, name: vendors.name, due: vendorMembers.stepDueAt })
    .from(vendorMembers)
    .innerJoin(vendorSecurity, eq(vendorSecurity.vendorId, vendorMembers.vendorId))
    .innerJoin(vendors, eq(vendors.id, vendorMembers.vendorId))
    .where(and(eq(vendorMembers.userId, userId), eq(vendorMembers.status, 'active'), eq(vendorSecurity.everyoneStep, true)));
  if (!rows.length) return [];
  const due = new Date(now.getTime() + SECURITY.stepGraceDays * DAY);
  const fresh = rows.filter((r) => !r.due).map((r) => r.vendorId);
  if (fresh.length) await db.update(vendorMembers).set({ stepDueAt: due }).where(and(eq(vendorMembers.userId, userId), inArray(vendorMembers.vendorId, fresh), isNull(vendorMembers.stepDueAt)));
  return rows.map((r) => ({ vendorId: r.vendorId, name: r.name, due: r.due ?? due }));
}

// ---- Emails ---------------------------------------------------------------------------------------------------

const nameOf = async (deps: Deps, id: string) => (await teammates(deps, [id])).get(id)?.name ?? (await recipientOf(deps, id))?.firstName ?? 'Someone on your team';

export const securityEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // F14 to every owner, the one who made the change too: a second owner sees it, and so does anyone using a stolen session.
  'vendor.security_changed': async (deps, p) => {
    const vendor = await repo.vendorById(deps.db, String(p.vendorId));
    if (!vendor) return;
    const changes = Array.isArray(p.changes) ? p.changes.map(String) : [];
    const by = await nameOf(deps, String(p.by));
    for (const id of await repo.activeOwners(deps.db, vendor.id)) {
      const to = await recipientOf(deps, id);
      if (to) await sendEmail(deps, to.email, 'F14', { firstName: to.firstName, business: vendor.name, by, when: emailMoment(deps.now()), change: changes.join('; ') });
    }
  },
  // F13 to the owners, while the domain is still on the business and still not found.
  'vendor.domain_not_found': async (deps, p) => {
    const [d] = await deps.db.select().from(vendorDomains).where(eq(vendorDomains.id, String(p.domainId))).limit(1);
    const vendor = d ? await repo.vendorById(deps.db, d.vendorId) : undefined;
    if (!d || !vendor || d.state !== 'not_found') return;
    for (const id of await repo.activeOwners(deps.db, vendor.id)) {
      const to = await recipientOf(deps, id);
      if (to) await sendEmail(deps, to.email, 'F13', { firstName: to.firstName, business: vendor.name, domain: d.domain, record: d.record });
    }
  },
};
