import { sql } from 'drizzle-orm';
import { boolean, check, index, jsonb, pgSchema, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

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

/** What approving a ring case did. */
export interface RingResult {
  locked: number;
  rejected: number;
  removed: number;
  /** Reviews with an appeal waiting: the appeal decides them. */
  left: number;
  /** Until when the helped business's review invites are paused, as an ISO date, when the case asked for it. */
  pausedUntil?: string;
}

/**
 * Acting on a review ring (O04): someone asks to lock a cluster's accounts, take down its reviews, or both, and a trust
 * lead other than them approves before anything changes. The case keeps the accounts and reviews the asker saw.
 */
export const ringCases = trust.table(
  'ring_cases',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull().$type<'network' | 'device'>(),
    hash: text('hash').notNull(),
    lockAccounts: boolean('lock_accounts').notNull(),
    takeDown: boolean('take_down').notNull(),
    /** Pause review invites for the business of this product, the one the ring helped (G16). */
    pauseFor: uuid('pause_for'),
    note: text('note').notNull(),
    userIds: jsonb('user_ids').notNull().$type<string[]>(),
    reviewIds: jsonb('review_ids').notNull().$type<string[]>(),
    state: text('state').notNull().default('waiting').$type<'waiting' | 'approved' | 'sent_back'>(),
    askedBy: uuid('asked_by').notNull(),
    askedAt: ts('asked_at').notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    result: jsonb('result').$type<RingResult>(),
  },
  (t) => [
    check('ring_cases_kind_ck', sql`${t.kind} in ('network','device')`),
    check('ring_cases_state_ck', sql`${t.state} in ('waiting','approved','sent_back')`),
    check('ring_cases_act_ck', sql`${t.lockAccounts} or ${t.takeDown} or ${t.pauseFor} is not null`),
    check('ring_cases_decided_ck', sql`(${t.state} = 'waiting') = (${t.decidedBy} is null)`),
    // Kept by the database too, so no screen can let the asker approve their own.
    check('ring_cases_two_people_ck', sql`${t.state} <> 'approved' or ${t.decidedBy} <> ${t.askedBy}`),
    uniqueIndex('ring_cases_one_waiting_uq').on(t.kind, t.hash).where(sql`${t.state} = 'waiting'`),
    index('ring_cases_cluster_idx').on(t.kind, t.hash, t.askedAt),
  ],
);
