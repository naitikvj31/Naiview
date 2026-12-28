/**
 * Server errors, counted by hour and route pattern, with the reference the person saw (section 81).
 * Nothing here can break the request that failed, and a flood of errors costs a handful of writes a minute.
 */
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { AppConfig } from './config';
import type { Db } from './db/client';
import { errorHours, errorRefs } from './db/tables';
import type { Deps } from './deps';
import { safeError } from './safe-error';

const HOUR = 3_600_000;

export const SERVER_ERRORS = {
  keepDays: 30,
  /** References kept for one route in one hour. */
  refsAnHour: 20,
  /** Writes each running copy of the server may make in a minute, for one route and in all. */
  writesPerRoute: 5,
  writesInAll: 60,
} as const;

interface Budget {
  minute: number;
  used: Map<string, number>;
  all: number;
  /** Errors seen but not written yet. The next write for the route carries them. */
  waiting: Map<string, number>;
}

// Kept per config, which lives as long as the process does: a Worker builds the app again for each request.
const budgets = new WeakMap<AppConfig, Budget>();

export interface ServerErrorInput {
  ref: string;
  site: 'site' | 'desk';
  route: string;
  err: unknown;
}

const hourOf = (d: Date) => new Date(Math.floor(d.getTime() / HOUR) * HOUR);

/** Never rejects. Run it after the response. */
export async function recordServerError(deps: Deps, e: ServerErrorInput): Promise<void> {
  const now = deps.now();
  const minute = Math.floor(now.getTime() / 60_000);
  let b = budgets.get(deps.config);
  if (b?.minute !== minute) {
    b = { minute, used: new Map(), all: 0, waiting: b?.waiting ?? new Map() };
    budgets.set(deps.config, b);
  }
  const key = `${e.site} ${e.route}`;
  const n = (b.waiting.get(key) ?? 0) + 1;
  const used = b.used.get(key) ?? 0;
  if (used >= SERVER_ERRORS.writesPerRoute || b.all >= SERVER_ERRORS.writesInAll) {
    b.waiting.set(key, n);
    return;
  }
  b.used.set(key, used + 1);
  b.all++;
  b.waiting.delete(key);
  const error = safeError(e.err);
  try {
    const [row] = await deps.db
      .insert(errorHours)
      .values({ hour: hourOf(now), site: e.site, route: e.route, count: n, lastError: error, firstAt: now, lastAt: now })
      .onConflictDoUpdate({ target: [errorHours.hour, errorHours.site, errorHours.route], set: { count: sql`${errorHours.count} + ${n}`, lastError: error, lastAt: now } })
      .returning({ count: errorHours.count });
    if ((row?.count ?? 0) - n < SERVER_ERRORS.refsAnHour) await deps.db.insert(errorRefs).values({ ref: e.ref, site: e.site, route: e.route, error, at: now }).onConflictDoNothing();
  } catch (err) {
    // Often the database is what failed. The count waits for the next write.
    b.waiting.set(key, (b.waiting.get(key) ?? 0) + n);
    deps.log('warn', 'server error not recorded', { error: safeError(err) });
  }
}

export interface ErrorGroup {
  site: string;
  route: string;
  count: number;
  lastError: string;
  firstAt: Date;
  lastAt: Date;
}

/** The last 24 hours: one number an hour, oldest first, and the routes that failed most. */
export async function errorsToday(db: Db, now: Date): Promise<{ hours: { at: Date; n: number }[]; total: number; groups: ErrorGroup[] }> {
  const from = new Date(hourOf(now).getTime() - 23 * HOUR);
  const recent = gte(errorHours.hour, from);
  const [byHour, groups] = await Promise.all([
    db.select({ hour: errorHours.hour, n: sql<number>`sum(${errorHours.count})::int` }).from(errorHours).where(recent).groupBy(errorHours.hour),
    db
      .select({
        site: errorHours.site,
        route: errorHours.route,
        count: sql<number>`sum(${errorHours.count})::int`,
        lastError: sql<string>`(array_agg(${errorHours.lastError} order by ${errorHours.hour} desc))[1]`,
        firstAt: sql<Date>`min(${errorHours.firstAt})`.mapWith(errorHours.firstAt),
        lastAt: sql<Date>`max(${errorHours.lastAt})`.mapWith(errorHours.lastAt),
      })
      .from(errorHours)
      .where(recent)
      .groupBy(errorHours.site, errorHours.route)
      .orderBy(desc(sql`sum(${errorHours.count})`), errorHours.route)
      .limit(20),
  ]);
  const counts = new Map(byHour.map((r) => [r.hour.getTime(), r.n]));
  const hours = Array.from({ length: 24 }, (_, i) => new Date(from.getTime() + i * HOUR)).map((at) => ({ at, n: counts.get(at.getTime()) ?? 0 }));
  return { hours, total: hours.reduce((t, h) => t + h.n, 0), groups };
}

/** Errors in this clock hour and the one before, so the count doesn't drop to nothing on the hour. */
export async function errorsLately(db: Db, now: Date): Promise<{ n: number; since: Date }> {
  const since = new Date(hourOf(now).getTime() - HOUR);
  const [row] = await db.select({ n: sql<number>`coalesce(sum(${errorHours.count}), 0)::int` }).from(errorHours).where(gte(errorHours.hour, since));
  return { n: row?.n ?? 0, since };
}

/** What happened behind a reference someone quotes. */
export async function errorByRef(db: Db, ref: string, now: Date) {
  const [row] = await db
    .select()
    .from(errorRefs)
    .where(and(eq(errorRefs.ref, ref), gte(errorRefs.at, new Date(now.getTime() - SERVER_ERRORS.keepDays * 24 * HOUR))))
    .limit(1);
  return row ?? null;
}

export async function sweepServerErrors(db: Db, now: Date): Promise<number> {
  const old = new Date(now.getTime() - SERVER_ERRORS.keepDays * 24 * HOUR);
  const refs = await db.delete(errorRefs).where(lt(errorRefs.at, old)).returning({ one: sql<number>`1` });
  const hours = await db.delete(errorHours).where(lt(errorHours.hour, old)).returning({ one: sql<number>`1` });
  return refs.length + hours.length;
}
