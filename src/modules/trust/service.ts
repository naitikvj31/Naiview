/** Trust use cases: device links, blocklist checks and storing each scoring run. */
import { and, desc, eq, gt, inArray, ne, or, isNull } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { MODEL_VERSION, type Score, scoreSignals, type Signals } from './domain';
import { blocklist, deviceLinks, riskScores } from './tables';

/** Records that this account used this device; returns when the device was first seen by anyone. */
export async function linkDevice(db: Db, deviceHash: string, userId: string, now: Date): Promise<Date> {
  await db
    .insert(deviceLinks)
    .values({ deviceHash, userId, firstSeen: now, lastSeen: now })
    .onConflictDoUpdate({ target: [deviceLinks.deviceHash, deviceLinks.userId], set: { lastSeen: now } });
  const rows = await db.select({ firstSeen: deviceLinks.firstSeen }).from(deviceLinks).where(eq(deviceLinks.deviceHash, deviceHash));
  return rows.reduce((min, r) => (r.firstSeen < min ? r.firstSeen : min), now);
}

/** Other accounts seen on this device in the last 30 days (section 36). */
export async function otherAccountsOnDevice(db: Db, deviceHash: string, userId: string, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const rows = await db
    .select({ userId: deviceLinks.userId })
    .from(deviceLinks)
    .where(and(eq(deviceLinks.deviceHash, deviceHash), ne(deviceLinks.userId, userId), gt(deviceLinks.lastSeen, since)));
  return rows.map((r) => r.userId);
}

export async function isBlocked(db: Db, hashes: string[], now: Date): Promise<boolean> {
  if (hashes.length === 0) return false;
  const rows = await db
    .select({ v: blocklist.valueHash })
    .from(blocklist)
    .where(and(inArray(blocklist.valueHash, hashes), or(isNull(blocklist.until), gt(blocklist.until, now))))
    .limit(1);
  return rows.length > 0;
}

/** Scores a review and stores the run. Model output never acts alone on bans or payments (section 15). */
export async function scoreReview(deps: Deps, db: Db, reviewId: string, signals: Signals): Promise<Score> {
  const result = scoreSignals(signals, deps.config.trustStage);
  await db.insert(riskScores).values({
    id: uuidv7(deps.now().getTime()),
    reviewId,
    score: result.score,
    modelVersion: MODEL_VERSION,
    reasonCodes: result.reasons,
    decision: result.decision,
    at: deps.now(),
  });
  return result;
}

/** The points behind a review's newest score, highest first. */
export async function scoreReasons(db: Db, reviewId: string): Promise<{ code: string; points: number }[]> {
  const [row] = await db.select({ reasons: riskScores.reasonCodes }).from(riskScores).where(eq(riskScores.reviewId, reviewId)).orderBy(desc(riskScores.at)).limit(1);
  return (row?.reasons ?? []).toSorted((a, b) => b.points - a.points);
}

/** Erasing an account: its device links go, so the device no longer points to anyone (section 59). */
export async function forgetUser(db: Db, userId: string): Promise<void> {
  await db.delete(deviceLinks).where(eq(deviceLinks.userId, userId));
}

/** Scoring runs of reviews that are being deleted. */
export async function forgetScores(db: Db, reviewIds: string[]): Promise<void> {
  if (reviewIds.length) await db.delete(riskScores).where(inArray(riskScores.reviewId, reviewIds));
}
