/** A half-year's moderation, counted for its transparency report (M03). Counts only, never a review or a person. */
import { and, count, desc, gte, lt } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { reviewDecisions } from './tables';

export interface DecisionTally {
  /** Reviews a person decided in the period. */
  checked: number;
  /** Of those, the ones refused or taken down. */
  removed: number;
  /** Removed reviews by reason code, most first. */
  reasons: [string, number][];
}

export async function decisionTally(db: Db, from: Date, to: Date): Promise<DecisionTally> {
  // Each review once, by its last decision in the period: one refused and then published on appeal wasn't removed.
  const last = db
    .selectDistinctOn([reviewDecisions.reviewId], { action: reviewDecisions.action, reason: reviewDecisions.reason })
    .from(reviewDecisions)
    .where(and(gte(reviewDecisions.decidedAt, from), lt(reviewDecisions.decidedAt, to)))
    .orderBy(reviewDecisions.reviewId, desc(reviewDecisions.decidedAt))
    .as('last');
  const rows = await db.select({ action: last.action, reason: last.reason, n: count() }).from(last).groupBy(last.action, last.reason);
  let checked = 0;
  const reasons = new Map<string, number>();
  for (const r of rows) {
    checked += r.n;
    if (r.action === 'reject' || r.action === 'remove') reasons.set(r.reason ?? 'other', (reasons.get(r.reason ?? 'other') ?? 0) + r.n);
  }
  const sorted = [...reasons].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { checked, removed: sorted.reduce((a, [, n]) => a + n, 0), reasons: sorted };
}
