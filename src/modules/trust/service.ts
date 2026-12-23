/** Trust use cases: device links, blocklist checks and storing each scoring run. */
import { and, desc, eq, gt, gte, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { MODEL_VERSION, type Score, scoreSignals, type Signals } from './domain';
import { sweepClusterNotes } from './clusters';
import { blocklist, deviceLinks, riskScores, teamNetworks } from './tables';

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

const TEAM_NETWORK_DAYS = 30;
const DAY = 86_400_000;

/** This network was used by these businesses' teams. Written at most once an hour per network. */
export async function noteTeamNetwork(db: Db, vendorIds: string[], networkHash: string, now: Date): Promise<void> {
  if (!vendorIds.length) return;
  await db
    .insert(teamNetworks)
    .values(vendorIds.map((vendorId) => ({ vendorId, networkHash, lastSeen: now })))
    .onConflictDoUpdate({ target: [teamNetworks.vendorId, teamNetworks.networkHash], set: { lastSeen: now }, setWhere: lt(teamNetworks.lastSeen, new Date(now.getTime() - 3_600_000)) });
}

/** The businesses whose teams used this network in the last 30 days. */
export async function teamsOnNetwork(db: Db, networkHash: string, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - TEAM_NETWORK_DAYS * DAY);
  const rows = await db.select({ vendorId: teamNetworks.vendorId }).from(teamNetworks).where(and(eq(teamNetworks.networkHash, networkHash), gt(teamNetworks.lastSeen, since)));
  return rows.map((r) => r.vendorId);
}

/** Hourly: team networks go 30 days after they were last used, and cluster notes after 60 days. */
export async function sweepTrust(deps: Pick<Deps, 'db' | 'now'>): Promise<{ teamNetworks: number; clusterNotes: number }> {
  const since = new Date(deps.now().getTime() - TEAM_NETWORK_DAYS * DAY);
  const gone = await deps.db.delete(teamNetworks).where(lt(teamNetworks.lastSeen, since)).returning({ v: teamNetworks.vendorId });
  return { teamNetworks: gone.length, clusterNotes: await sweepClusterNotes(deps.db, deps.now()) };
}

/** What the rules did since a time (O02): reviews scored, each decision, and which reviews each rule hit. */
export interface RulePulse {
  scored: number;
  decisions: Record<string, number>;
  /** Review ids per rule code; a review scored twice (an edit) counts once. */
  hits: Map<string, Set<string>>;
}

export async function rulePulse(db: Db, since: Date): Promise<RulePulse> {
  const rows = await db.select({ reviewId: riskScores.reviewId, reasons: riskScores.reasonCodes, decision: riskScores.decision, at: riskScores.at }).from(riskScores).where(gte(riskScores.at, since)).orderBy(riskScores.at);
  const last = new Map<string, string>();
  const hits = new Map<string, Set<string>>();
  for (const r of rows) {
    last.set(r.reviewId, r.decision);
    for (const { code } of r.reasons) hits.set(code, (hits.get(code) ?? new Set()).add(r.reviewId));
  }
  const decisions: Record<string, number> = {};
  for (const d of last.values()) decisions[d] = (decisions[d] ?? 0) + 1;
  return { scored: last.size, decisions, hits };
}
