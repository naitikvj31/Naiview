/**
 * Support access (Y05). Support can't see a business unless an owner lets them, for one case, one area and up to 72
 * hours. It is view only. Every page support opens is logged for the owners, and every owner is emailed when it starts and ends.
 */
import { and, desc, eq, gt, inArray, lt, lte } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit } from '../../platform/store';
import { currentZone } from '../../platform/zone';
import { emailMoment, sendEmail } from '../../views/email/send';
import { recipientOf, teammates } from '../identity';
import { namesOf } from '../staff';
import { ownerIds, teamFor } from '../vendors';
import { ACCESS, ACCESS_AREA_LABEL, type AccessArea } from './domain';
import { staffReply } from './service';
import { access, accessLog, cases } from './tables';

const HOUR = 3_600_000;
type AccessRow = typeof access.$inferSelect;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const firstWord = (name: string) => name.split(/\s+/)[0] ?? name;
const pagePath = (vendorId: string) => `/business/support-access/${vendorId}`;
const isId = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);

export type LogLine =
  | { kind: 'start'; at: Date; by: string; area: AccessArea; ref: string; endsAt: Date }
  | { kind: 'page'; at: Date; by: string; page: string }
  | { kind: 'end'; at: Date; how: 'owner' | 'time' };

export interface AccessPage {
  vendor: { id: string; name: string };
  isOwner: boolean;
  owners: string[];
  cases: { ref: string; subject: string }[];
  ask: { ref: string; subject: string; area: AccessArea; by: string; at: Date } | null;
  active: { area: AccessArea; ref: string; by: string; endsAt: Date } | null;
  log: LogLine[];
}

/** Access past its end time stops at once, before the hourly sweep gets to it. */
const live = (r: AccessRow, now: Date) => r.status === 'active' && !!r.endsAt && r.endsAt > now;

async function ownerNames(deps: Pick<Deps, 'db' | 'keys'>, ids: string[]): Promise<Map<string, string>> {
  const people = await teammates(deps, ids);
  return new Map(ids.map((id) => [id, people.get(id)?.name ?? 'A former owner']));
}

/** The Support access page, for anyone on the team. Null for everyone else. */
export async function accessPage(deps: Deps, userId: string, vendorId: string): Promise<AccessPage | null> {
  if (!isId(vendorId)) return null;
  const team = await teamFor(deps, vendorId, userId);
  if (!team) return null;
  const now = deps.now();
  const since = new Date(now.getTime() - ACCESS.keepDays * 24 * HOUR);
  const [rows, open, owners] = await Promise.all([
    deps.db.select().from(access).where(and(eq(access.vendorId, vendorId), gt(access.createdAt, since))).orderBy(desc(access.createdAt)).limit(50),
    deps.db
      .select({ ref: cases.ref, subject: cases.subject })
      .from(cases)
      .where(and(eq(cases.vendorId, vendorId), inArray(cases.status, ['open', 'waiting'])))
      .orderBy(desc(cases.createdAt))
      .limit(20),
    ownerIds(deps, vendorId),
  ]);
  const logs = rows.length ? await deps.db.select().from(accessLog).where(inArray(accessLog.accessId, rows.map((r) => r.id))).orderBy(desc(accessLog.at)).limit(200) : [];
  const staff = await namesOf(deps, [...new Set([...rows.flatMap((r) => (r.askedBy ? [r.askedBy] : [])), ...logs.map((l) => l.staffId)])]);
  const people = await ownerNames(deps, [...new Set([...owners, ...rows.flatMap((r) => (r.grantedBy ? [r.grantedBy] : []))])]);
  const staffName = (id: string | null) => firstWord(staff.get(id ?? '') ?? 'NaiView support');
  const active = rows.find((r) => live(r, now));
  const asked = active ? undefined : rows.find((r) => r.status === 'asked' && open.some((c) => c.ref === r.caseRef));
  const log: LogLine[] = [
    ...rows.flatMap((r): LogLine[] => [
      ...(r.startedAt && r.endsAt ? [{ kind: 'start' as const, at: r.startedAt, by: people.get(r.grantedBy ?? '') ?? 'An owner', area: r.area, ref: r.caseRef, endsAt: r.endsAt }] : []),
      ...(r.status === 'ended' && r.endedAt ? [{ kind: 'end' as const, at: r.endedAt, how: r.endedHow ?? 'time' }] : []),
      ...(r.status === 'active' && r.endsAt && r.endsAt <= now ? [{ kind: 'end' as const, at: r.endsAt, how: 'time' as const }] : []),
    ]),
    ...logs.map((l): LogLine => ({ kind: 'page', at: l.at, by: staffName(l.staffId), page: l.page })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  return {
    vendor: { id: team.vendor.id, name: team.vendor.name },
    isOwner: team.me.role === 'owner',
    owners: owners.map((id) => people.get(id) ?? 'An owner'),
    cases: open,
    ask: asked ? { ref: asked.caseRef, subject: open.find((c) => c.ref === asked.caseRef)!.subject, area: asked.area, by: staffName(asked.askedBy), at: asked.askedAt ?? asked.createdAt } : null,
    active: active?.endsAt ? { area: active.area, ref: active.caseRef, by: people.get(active.grantedBy ?? '') ?? 'An owner', endsAt: active.endsAt } : null,
    log,
  };
}

/** Marks access whose time is up as ended, and says so to the owners. */
async function endOverdue(tx: Tx, now: Date, vendorId?: string): Promise<number> {
  const over = and(eq(access.status, 'active'), lte(access.endsAt, now), vendorId ? eq(access.vendorId, vendorId) : undefined);
  const ended = await tx.select().from(access).where(over);
  for (const r of ended) {
    await tx.update(access).set({ status: 'ended', endedAt: r.endsAt, endedHow: 'time' }).where(eq(access.id, r.id));
    await audit(tx, { actorKind: 'system', actorId: null, action: 'support.access_ended', target: r.caseRef, detail: { how: 'time' } }, now);
    await emit(tx, 'support.access_ended', { id: r.id, zone: 'UTC' }, now);
  }
  return ended.length;
}

export type GiveResult = 'given' | 'not_owner' | 'active' | 'no_case';

/** An owner lets support in. The case must be this business's and still open or waiting on them. */
export async function giveAccess(deps: Deps, userId: string, vendorId: string, v: { ref: string; area: AccessArea; hours: number }): Promise<GiveResult> {
  if (!isId(vendorId)) return 'not_owner';
  const team = await teamFor(deps, vendorId, userId);
  if (team?.me.role !== 'owner') return 'not_owner';
  const now = deps.now();
  const [c] = await deps.db.select().from(cases).where(and(eq(cases.ref, v.ref), eq(cases.vendorId, vendorId), inArray(cases.status, ['open', 'waiting']))).limit(1);
  if (!c) return 'no_case';
  try {
    return await deps.db.transaction(async (tx) => {
      await endOverdue(tx, now, vendorId);
      const [on] = await tx.select({ id: access.id }).from(access).where(and(eq(access.vendorId, vendorId), eq(access.status, 'active'))).limit(1);
      if (on) return 'active';
      const grant = { area: v.area, status: 'active' as const, grantedBy: userId, startedAt: now, endsAt: new Date(now.getTime() + v.hours * HOUR) };
      const [asked] = await tx.select({ id: access.id }).from(access).where(and(eq(access.vendorId, vendorId), eq(access.caseRef, c.ref), eq(access.status, 'asked'))).limit(1);
      const id = asked?.id ?? uuidv7(now.getTime());
      if (asked) await tx.update(access).set(grant).where(eq(access.id, id));
      else await tx.insert(access).values({ id, vendorId, caseRef: c.ref, createdAt: now, ...grant });
      await audit(tx, { actorKind: 'user', actorId: userId, action: 'support.access_given', target: c.ref, detail: { area: v.area, hours: v.hours } }, now);
      await emit(tx, 'support.access_started', { id, zone: currentZone() }, now);
      return 'given' as const;
    });
  } catch (e) {
    // Two owners giving access at once: the database keeps one, and the other sees it is on.
    if (String((e as { code?: string }).code ?? e).includes('23505')) return 'active';
    throw e;
  }
}

/** Any owner can end access at once. Support's next page is refused. */
export async function endAccess(deps: Deps, userId: string, vendorId: string): Promise<'ended' | 'none' | 'not_owner'> {
  if (!isId(vendorId)) return 'not_owner';
  const team = await teamFor(deps, vendorId, userId);
  if (team?.me.role !== 'owner') return 'not_owner';
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [r] = await tx.select().from(access).where(and(eq(access.vendorId, vendorId), eq(access.status, 'active'), gt(access.endsAt, now))).limit(1);
    if (!r) return 'none';
    await tx.update(access).set({ status: 'ended', endedAt: now, endedHow: 'owner' }).where(eq(access.id, r.id));
    await audit(tx, { actorKind: 'user', actorId: userId, action: 'support.access_ended', target: r.caseRef, detail: { how: 'owner' } }, now);
    await emit(tx, 'support.access_ended', { id: r.id, by: userId, zone: currentZone() }, now);
    return 'ended';
  });
}

/** Support asks to look: a reply on the case says what and where, and the business's access page shows the ask. */
export async function askAccess(deps: Deps, staffId: string, ref: string, area: AccessArea): Promise<'asked' | 'gone' | 'not_business' | 'closed' | 'active'> {
  const [c] = await deps.db.select().from(cases).where(eq(cases.ref, ref)).limit(1);
  if (!c) return 'gone';
  if (!c.vendorId) return 'not_business';
  if (c.status === 'closed' || c.status === 'solved') return 'closed';
  const now = deps.now();
  const [on] = await deps.db.select().from(access).where(and(eq(access.vendorId, c.vendorId), eq(access.status, 'active'), gt(access.endsAt, now))).limit(1);
  if (on) return 'active';
  const body = [
    `To look into this, we need to see ${ACCESS_AREA_LABEL[area]!.toLowerCase()} in ${c.business}’s NaiView account. An owner can allow it here: ${deps.config.siteUrl}${pagePath(c.vendorId)}`,
    'We can only look, not change anything, and access ends by itself when the time the owner picks is up. Card and bank details, your customers’ contacts and reviewers’ details stay hidden from us.',
  ].join('\n\n');
  const sent = await staffReply(deps, staffId, ref, body, 'waiting');
  if (sent !== 'sent') return sent === 'closed' ? 'closed' : 'gone';
  await deps.db.transaction(async (tx) => {
    await tx.delete(access).where(and(eq(access.vendorId, c.vendorId!), eq(access.caseRef, ref), eq(access.status, 'asked')));
    await tx.insert(access).values({ id: uuidv7(now.getTime()), vendorId: c.vendorId!, caseRef: ref, area, status: 'asked', askedBy: staffId, askedAt: now, createdAt: now });
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'support.access_asked', target: ref, detail: { area } }, now);
  });
  return 'asked';
}

/** What the desk shows on a business's case: access that is on now, or an ask still waiting. */
export async function accessForCase(deps: Deps, ref: string, vendorId: string): Promise<{ active: { id: string; area: AccessArea; endsAt: Date; ref: string } | null; asked: { area: AccessArea; at: Date } | null }> {
  const now = deps.now();
  const rows = await deps.db.select().from(access).where(and(eq(access.vendorId, vendorId), inArray(access.status, ['asked', 'active']))).orderBy(desc(access.createdAt));
  const on = rows.find((r) => live(r, now));
  const asked = rows.find((r) => r.status === 'asked' && r.caseRef === ref);
  return { active: on?.endsAt ? { id: on.id, area: on.area, endsAt: on.endsAt, ref: on.caseRef } : null, asked: asked ? { area: asked.area, at: asked.askedAt ?? asked.createdAt } : null };
}

/** Opens a business for support while access is on, and logs the page. Null once it has ended. */
export async function openAccess(deps: Deps, id: string, staffId: string, page: string): Promise<{ vendorId: string; business: string; area: AccessArea; ref: string; endsAt: Date } | null> {
  if (!isId(id)) return null;
  const now = deps.now();
  const [r] = await deps.db.select().from(access).where(eq(access.id, id)).limit(1);
  if (!r || !live(r, now)) return null;
  const [c] = await deps.db.select({ business: cases.business }).from(cases).where(eq(cases.ref, r.caseRef)).limit(1);
  await deps.db.insert(accessLog).values({ id: uuidv7(now.getTime()), accessId: r.id, staffId, page, at: now });
  return { vendorId: r.vendorId, business: c?.business ?? 'This business', area: r.area, ref: r.caseRef, endsAt: r.endsAt! };
}

async function toOwners(deps: Deps, r: AccessRow, send: (to: { email: string; firstName: string }, business: string) => Promise<void>) {
  const [c] = await deps.db.select({ business: cases.business }).from(cases).where(eq(cases.ref, r.caseRef)).limit(1);
  for (const id of await ownerIds(deps, r.vendorId)) {
    const to = await recipientOf(deps, id);
    if (to) await send(to, c?.business ?? 'your business');
  }
}

export const accessHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'support.access_started': async (deps, p) => {
    const [r] = await deps.db.select().from(access).where(eq(access.id, String(p.id))).limit(1);
    if (!r?.endsAt || !r.grantedBy) return;
    const by = (await ownerNames(deps, [r.grantedBy])).get(r.grantedBy)!;
    const zone = String(p.zone ?? 'UTC');
    await toOwners(deps, r, (to, business) =>
      sendEmail(deps, to.email, 'F15', { firstName: to.firstName, business, by, until: emailMoment(r.endsAt!, zone), caseId: r.caseRef, endPath: pagePath(r.vendorId) }),
    );
  },
  'support.access_ended': async (deps, p) => {
    const [r] = await deps.db.select().from(access).where(eq(access.id, String(p.id))).limit(1);
    if (!r?.endedAt) return;
    const how = r.endedHow === 'owner' && p.by ? `${(await ownerNames(deps, [String(p.by)])).get(String(p.by))} ended it` : 'The time ran out';
    const zone = String(p.zone ?? 'UTC');
    await toOwners(deps, r, (to, business) => sendEmail(deps, to.email, 'F16', { firstName: to.firstName, business, when: emailMoment(r.endedAt!, zone), how, logPath: pagePath(r.vendorId) }));
  },
};

/** Ends access whose time is up, and deletes access records and their page logs after a year. */
export async function sweepAccess(deps: Deps): Promise<{ accessEnded: number; accessDeleted: number }> {
  const now = deps.now();
  const accessEnded = await deps.db.transaction((tx) => endOverdue(tx, now));
  const old = new Date(now.getTime() - ACCESS.keepDays * 24 * HOUR);
  const accessDeleted = (await deps.db.delete(access).where(lt(access.createdAt, old)).returning({ id: access.id })).length;
  return { accessEnded, accessDeleted };
}
