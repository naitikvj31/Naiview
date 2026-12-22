/** Cross-cutting persistence: rate limits, outbox events and the hash-chained audit log. */
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { sha256Hex, uuidv7 } from './crypto';
import type { Db } from './db/client';
import { auditLog, outbox, rateLimits } from './db/tables';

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

/** Deletes counters whose window has ended. They can no longer change any decision. Returns how many went. */
export async function sweepRateLimits(db: Db, now: Date): Promise<number> {
  const ended = new Date(now.getTime() - RATE_WINDOW_MAX_SEC * 1000);
  const gone = await db.delete(rateLimits).where(lt(rateLimits.windowStart, ended)).returning({ one: sql<number>`1` });
  return gone.length;
}

export async function emit(db: Db, topic: string, payload: Record<string, unknown>, now: Date): Promise<void> {
  await db.insert(outbox).values({ id: uuidv7(now.getTime()), topic, payload, createdAt: now });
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
  await db.execute(sql`select pg_advisory_xact_lock(724001)`);
  const last = await db.select({ hash: auditLog.hash }).from(auditLog).orderBy(desc(auditLog.seq)).limit(1);
  const prevHash = last[0]?.hash ?? 'genesis';
  const id = uuidv7(now.getTime());
  const detail = entry.detail ?? {};
  const body = canonicalJson([id, entry.actorId, entry.actorKind, entry.action, entry.target, detail, now.toISOString()]);
  const hash = await sha256Hex(`${prevHash}|${body}`);
  await db.insert(auditLog).values({ id, actorId: entry.actorId, actorKind: entry.actorKind, action: entry.action, target: entry.target, detail, prevHash, hash, at: now });
}

/** The newest entries about one thing, oldest first: a listing's history on the desk. */
export async function auditTrail(db: Db, target: string, actions: string[], limit = 20): Promise<AuditRow[]> {
  const rows = await db.select().from(auditLog).where(and(eq(auditLog.target, target), inArray(auditLog.action, actions))).orderBy(desc(auditLog.seq)).limit(limit);
  return rows.reverse();
}

export type AuditRow = typeof auditLog.$inferSelect;

/** Re-computes the chain. Returns the seq of the first broken row, or null when intact. */
export async function verifyAuditChain(db: Db): Promise<number | null> {
  const rows = await db.select().from(auditLog).orderBy(auditLog.seq);
  let prev = 'genesis';
  for (const r of rows) {
    const body = canonicalJson([r.id, r.actorId, r.actorKind, r.action, r.target, r.detail, r.at.toISOString()]);
    const expect = await sha256Hex(`${prev}|${body}`);
    if (r.prevHash !== prev || r.hash !== expect) return r.seq;
    prev = r.hash;
  }
  return null;
}
