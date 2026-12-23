import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgSchema, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const trust = pgSchema('trust');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** One row per scoring run (section 13). */
export const riskScores = trust.table(
  'risk_scores',
  {
    id: uuid('id').primaryKey(),
    reviewId: uuid('review_id').notNull(),
    score: smallint('score').notNull(),
    modelVersion: text('model_version').notNull(),
    reasonCodes: jsonb('reason_codes').notNull().$type<{ code: string; points: number }[]>(),
    decision: text('decision').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('risk_scores_review_idx').on(t.reviewId)],
);

/** Which accounts used which device cookie (hashed). Feeds cluster checks (section 36). */
export const deviceLinks = trust.table(
  'device_links',
  {
    deviceHash: text('device_hash').notNull(),
    userId: uuid('user_id').notNull(),
    firstSeen: ts('first_seen').notNull(),
    lastSeen: ts('last_seen').notNull(),
  },
  (t) => [primaryKey({ columns: [t.deviceHash, t.userId] }), index('device_links_user_idx').on(t.userId)],
);

/** Hashed identifiers that may not post (section 13). */
export const blocklist = trust.table('blocklist', {
  valueHash: text('value_hash').primaryKey(),
  kind: text('kind').notNull(),
  reason: text('reason').notNull(),
  until: ts('until'),
});

/**
 * Networks a business's team opened its business pages from (the hashed /24 or /48), kept 30 days. A review of the
 * business's own product from one of them, or a low one of a rival's, gets a person's look (section 36).
 */
export const teamNetworks = trust.table(
  'team_networks',
  {
    vendorId: uuid('vendor_id').notNull(),
    networkHash: text('network_hash').notNull(),
    lastSeen: ts('last_seen').notNull(),
  },
  (t) => [primaryKey({ columns: [t.vendorId, t.networkHash] }), index('team_networks_network_idx').on(t.networkHash)],
);

/**
 * A shared network or device the Trust desk looked at and found ordinary, like an office or a college (F02). Reviews
 * from it after the note open the cluster again. Notes go after 60 days, longer than the 30 days a cluster looks back.
 */
export const clusterNotes = trust.table(
  'cluster_notes',
  {
    kind: text('kind').notNull().$type<'network' | 'device'>(),
    hash: text('hash').notNull(),
    reason: text('reason').notNull(),
    note: text('note').notNull(),
    staffId: uuid('staff_id').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.hash] }),
    check('cluster_notes_kind_ck', sql`${t.kind} in ('network','device')`),
    check('cluster_notes_reason_ck', sql`${t.reason} in ('office','college','mobile','household','other')`),
  ],
);
