/** Cross-cutting persistence: rate limits, outbox events and the hash-chained audit log. */
import { and, desc, eq, gt, gte, inArray, lt, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { actingNow } from './acting';
import { sha256Hex, uuidv7 } from './crypto';
import type { Db } from './db/client';
import { auditChecks, auditLog, outbox, rateLimits } from './db/tables';

export interface LimitResult {
  ok: boolean;
  count: number;
  retryAfterSec: number;
}

/** The longest window a limit may use. Housekeeping deletes counters older than this, so it is a hard cap. */
const RATE_WINDOW_MAX_SEC = 86_400;

/** Fixed-window counter. Every call counts, including refused ones. */
export async function hitLimit(db: Db, key: string, limit: number, windowSec: number, now: Date): Promise<LimitResult> {
  if (windowSec > RATE_WINDOW_MAX_SEC) throw new Error(`rate limit window ${windowSec}s is longer than ${RATE_WINDOW_MAX_SEC}s`);
  const windowMs = windowSec * 1000;
  const start = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const rows = await db
    .insert(rateLimits)
    .values({ key, windowStart: start, count: 1 })
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } })
    .returning({ count: rateLimits.count });
  const count = rows[0]?.count ?? 1;
  const retryAfterSec = Math.max(1, Math.ceil((start.getTime() + windowMs - now.getTime()) / 1000));
  return { ok: count <= limit, count, retryAfterSec };
}

/** Whether a limit is already used up in this window, without counting this call. */
export async function limitReached(db: Db, key: string, limit: number, windowSec: number, now: Date): Promise<boolean> {
  const windowMs = windowSec * 1000;
  const start = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const [row] = await db.select({ count: rateLimits.count }).from(rateLimits).where(and(eq(rateLimits.key, key), eq(rateLimits.windowStart, start))).limit(1);
  return (row?.count ?? 0) >= limit;
}

/** Seconds left of a pause that began within the last `forSec`, or 0. Unlike a window, a pause runs its full length from when it began. */
export async function pausedFor(db: Db, key: string, forSec: number, now: Date): Promise<number> {
  const [row] = await db.select({ at: rateLimits.windowStart }).from(rateLimits).where(and(eq(rateLimits.key, key), gt(rateLimits.windowStart, new Date(now.getTime() - forSec * 1000)))).orderBy(desc(rateLimits.windowStart)).limit(1);
  return row ? Math.max(1, Math.ceil((row.at.getTime() + forSec * 1000 - now.getTime()) / 1000)) : 0;
}

export async function startPause(db: Db, key: string, now: Date): Promise<void> {
  await db.insert(rateLimits).values({ key, windowStart: now, count: 1 }).onConflictDoNothing();
}

/** Deletes counters whose window has ended. They can no longer change any decision. Returns how many went. */
export async function sweepRateLimits(db: Db, now: Date): Promise<number> {
  const ended = new Date(now.getTime() - RATE_WINDOW_MAX_SEC * 1000);
  const gone = await db.delete(rateLimits).where(lt(rateLimits.windowStart, ended)).returning({ one: sql<number>`1` });
  return gone.length;
}

export async function emit(db: Db, topic: string, payload: Record<string, unknown>, now: Date): Promise<void> {
  await db.insert(outbox).values({ id: uuidv7(now.getTime()), topic, payload, createdAt: now });
}

/** One event per payload, in a single statement: a batch of emails queued at once. */
export async function emitMany(db: Db, topic: string, payloads: Record<string, unknown>[], now: Date): Promise<void> {
  if (payloads.length) await db.insert(outbox).values(payloads.map((payload) => ({ id: uuidv7(now.getTime()), topic, payload, createdAt: now })));
}

/** JSON with object keys sorted at every level, so PostgreSQL's jsonb key order can't change a hash. */
function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

export interface AuditEntry {
  actorId: string | null;
  actorKind: 'user' | 'staff' | 'system';
  action: string;
  target: string;
  detail?: Record<string, unknown>;
}

/**
 * Append to the audit log. Each row stores the hash of the row before it, so any edit or
 * deletion breaks the chain. Call inside a transaction: the advisory lock serialises writers.
 */
export async function audit(db: Db, entry: AuditEntry, now: Date): Promise<void> {
  const acting = actingNow();
  const mine = acting && entry.actorKind === 'user' && entry.actorId === acting.userId ? acting : null;
  // Before the log's own lock, which comes last. Access that ended a moment ago rolls the whole change back.
  if (mine && !(await mine.stillAllowed(db))) throw new HTTPException(403, { message: 'access ended' });
  await db.execute(sql`select pg_advisory_xact_lock(724001)`);
  const last = await db.select({ hash: auditLog.hash }).from(auditLog).orderBy(desc(auditLog.seq)).limit(1);
  const prevHash = last[0]?.hash ?? 'genesis';
  const id = uuidv7(now.getTime());
  const detail = mine ? { ...entry.detail, ...mine.detail } : (entry.detail ?? {});
  const body = canonicalJson([id, entry.actorId, entry.actorKind, entry.action, entry.target, detail, now.toISOString()]);
  const hash = await sha256Hex(`${prevHash}|${body}`);
  await db.insert(auditLog).values({ id, actorId: entry.actorId, actorKind: entry.actorKind, action: entry.action, target: entry.target, detail, prevHash, hash, at: now });
  if (mine) mine.logged = true;
}

/** Everything done under these agency accesses, newest first: the log their client reads. */
export async function auditByAccess(db: Db, accessIds: string[], limit: number): Promise<AuditRow[]> {
  if (!accessIds.length) return [];
  return db.select().from(auditLog).where(inArray(sql`${auditLog.detail}->>'agencyAccess'`, accessIds)).orderBy(desc(auditLog.seq)).limit(limit);
}

/** The newest entries about one thing, oldest first: a listing's history on the desk. `since` leaves out older ones. */
export async function auditTrail(db: Db, target: string, actions: string[], limit = 20, since?: Date): Promise<AuditRow[]> {
  const rows = await db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.target, target), inArray(auditLog.action, actions), since ? gte(auditLog.at, since) : undefined))
    .orderBy(desc(auditLog.seq))
    .limit(limit);
  return rows.reverse();
}

export type AuditRow = typeof auditLog.$inferSelect;

export interface ChainCheck {
  entries: number;
  last: { seq: number; hash: string } | null;
  /** The first entry that doesn't follow from the one before, or the newest entry of the last check if it's gone. */
  brokenAt: number | null;
}

/** Re-computes the chain, 5,000 entries at a time so a long log never sits in memory at once. */
async function checkAuditChain(db: Db): Promise<ChainCheck> {
  const [before] = await db.select().from(auditChecks).where(sql`${auditChecks.brokenSeq} is null`).orderBy(desc(auditChecks.at)).limit(1);
  let prev = 'genesis';
  let after = 0;
  let entries = 0;
  let last: ChainCheck['last'] = null;
  let sawBefore = !before?.lastSeq;
  for (;;) {
    const rows = await db.select().from(auditLog).where(gt(auditLog.seq, after)).orderBy(auditLog.seq).limit(5000);
    for (const r of rows) {
      const body = canonicalJson([r.id, r.actorId, r.actorKind, r.action, r.target, r.detail, r.at.toISOString()]);
      const expect = await sha256Hex(`${prev}|${body}`);
      if (r.prevHash !== prev || r.hash !== expect) return { entries, last, brokenAt: r.seq };
      if (before && r.seq === before.lastSeq) sawBefore = r.hash === before.lastHash;
      prev = r.hash;
      last = { seq: r.seq, hash: r.hash };
      entries++;
    }
    if (rows.length < 5000) break;
    after = rows.at(-1)!.seq;
  }
  return { entries, last, brokenAt: sawBefore ? null : before!.lastSeq };
}

/** Re-computes the chain. Returns the seq of the first broken row, or null when intact. */
export async function verifyAuditChain(db: Db): Promise<number | null> {
  return (await checkAuditChain(db)).brokenAt;
}

/** Checks the chain and keeps the result, for the desk's Audit log page. */
export async function recordAuditCheck(db: Db, by: string | null, now: Date): Promise<ChainCheck> {
  const r = await checkAuditChain(db);
  await db.insert(auditChecks).values({ id: uuidv7(now.getTime()), entries: r.entries, lastSeq: r.last?.seq ?? null, lastHash: r.last?.hash ?? null, brokenSeq: r.brokenAt, by, at: now });
  return r;
}

export const lastAuditCheck = async (db: Db) => (await db.select().from(auditChecks).orderBy(desc(auditChecks.at)).limit(1))[0] ?? null;

/** Housekeeping: one check a day is enough; Check now on the desk runs one any time. */
export async function dailyAuditCheck(db: Db, now: Date): Promise<number> {
  const prev = await lastAuditCheck(db);
  if (prev && now.getTime() - prev.at.getTime() < 23 * 3_600_000) return 0;
  await recordAuditCheck(db, null, now);
  return 1;
}

export type AuditWho = 'all' | 'staff' | 'user' | 'system' | { staffId: string };

/** The log, newest first, a page at a time: `before` is the seq the last page ended on. */
export async function auditPage(db: Db, f: { who: AuditWho; prefixes: string[]; since: Date | null; before: number | null; limit: number }): Promise<AuditRow[]> {
  const where = [
    f.since ? sql`${auditLog.at} >= ${f.since.toISOString()}::timestamptz` : undefined,
    f.before ? lt(auditLog.seq, f.before) : undefined,
    f.who === 'all' ? undefined : typeof f.who === 'string' ? eq(auditLog.actorKind, f.who) : and(eq(auditLog.actorKind, 'staff'), eq(auditLog.actorId, f.who.staffId)),
    f.prefixes.length ? sql`(${sql.join(f.prefixes.map((p) => sql`${auditLog.action} like ${`${p}%`}`), sql` or `)})` : undefined,
  ].filter(Boolean);
  return db.select().from(auditLog).where(and(...where)).orderBy(desc(auditLog.seq)).limit(f.limit);
}

/** Staff who appear in the log, for the person filter. */
export async function auditStaffIds(db: Db): Promise<string[]> {
  const rows = await db.selectDistinct({ id: auditLog.actorId }).from(auditLog).where(and(eq(auditLog.actorKind, 'staff'), sql`${auditLog.actorId} is not null`));
  return rows.map((r) => r.id!).filter(Boolean);
}
