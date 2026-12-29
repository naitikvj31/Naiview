import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, jsonb, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { StaffRole } from './domain';

/** NaiView's own team. Kept apart from member accounts: staff can never write reviews or own a listing (section 6). */
export const staff = pgSchema('staff');

/** Whoever sells to businesses never decides reviews or reads support cases. domain.ts says the same as rolesClash. */
const NO_CLASH = sql.raw(`not ((roles @> '["sales"]' or roles @> '["sales_manager"]') and (roles @> '["moderator"]' or roles @> '["senior_moderator"]' or roles @> '["trust_lead"]' or roles @> '["support"]'))`);

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const staffMembers = staff.table(
  'members',
  {
    id: uuid('id').primaryKey(),
    /** HMAC of the lower-cased Google Workspace email. */
    emailHash: text('email_hash').notNull().unique(),
    emailEnc: text('email_enc').notNull(),
    name: text('name').notNull(),
    roles: jsonb('roles').notNull().$type<StaffRole[]>(),
    state: text('state').notNull().$type<'invited' | 'active' | 'suspended' | 'left'>(),
    invitedBy: uuid('invited_by'),
    /** The IANA zone their emails write dates in, learned from their browser. Cleared when they leave. */
    timeZone: text('time_zone'),
    createdAt: ts('created_at').notNull(),
    activatedAt: ts('activated_at'),
  },
  (t) => [check('staff_members_state_ck', sql`${t.state} in ('invited','active','suspended','left')`), check('staff_members_sales_apart_ck', NO_CLASH)],
);

/** One-time onboarding links. Stored only as a keyed hash; the link itself is shown once. */
export const staffInvites = staff.table('invites', {
  id: uuid('id').primaryKey(),
  memberId: uuid('member_id')
    .notNull()
    .references(() => staffMembers.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: ts('created_at').notNull(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
});

export const staffPasskeys = staff.table(
  'passkeys',
  {
    id: uuid('id').primaryKey(),
    memberId: uuid('member_id')
      .notNull()
      .references(() => staffMembers.id, { onDelete: 'cascade' }),
    /** base64url credential id, as the browser reports it. */
    credentialId: text('credential_id').notNull().unique(),
    /** base64url COSE public key. A public key: safe to store as is. */
    publicKey: text('public_key').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: jsonb('transports').notNull().$type<string[]>().default([]),
    backedUp: boolean('backed_up').notNull().default(false),
    label: text('label').notNull(),
    createdAt: ts('created_at').notNull(),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [index('staff_passkeys_member_idx').on(t.memberId)],
);

/** WebAuthn challenges: single use, 5 minutes. */
export const staffChallenges = staff.table('challenges', {
  id: uuid('id').primaryKey(),
  memberId: uuid('member_id')
    .notNull()
    .references(() => staffMembers.id, { onDelete: 'cascade' }),
  purpose: text('purpose').notNull().$type<'register' | 'signin'>(),
  challenge: text('challenge').notNull(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
});

export const staffSessions = staff.table(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    memberId: uuid('member_id')
      .notNull()
      .references(() => staffMembers.id, { onDelete: 'cascade' }),
    /** Picked after the passkey, one per session (screen A01 step 3). Null until then. */
    role: text('role').$type<StaffRole>(),
    createdAt: ts('created_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    ipPrefixHash: text('ip_prefix_hash'),
    userAgent: text('user_agent'),
  },
  (t) => [index('staff_sessions_member_idx').on(t.memberId)],
);

/** Each quarter an admin confirms that each person still needs their roles (O05). One row per person and quarter. */
export const staffAccessReviews = staff.table(
  'access_reviews',
  {
    id: uuid('id').primaryKey(),
    memberId: uuid('member_id')
      .notNull()
      .references(() => staffMembers.id, { onDelete: 'cascade' }),
    /** Like 2026-Q4, in UTC. */
    quarter: text('quarter').notNull(),
    /** The roles confirmed. Changing them afterwards needs a new confirmation. */
    roles: jsonb('roles').notNull().$type<StaffRole[]>(),
    reviewedBy: uuid('reviewed_by').notNull(),
    reviewedAt: ts('reviewed_at').notNull(),
  },
  (t) => [uniqueIndex('staff_access_reviews_member_quarter_uq').on(t.memberId, t.quarter), check('staff_access_reviews_sales_apart_ck', NO_CLASH)],
);

/** Quarters whose access review the admins were emailed about (K05), so each quarter is asked once. */
export const staffReviewNotices = staff.table('review_notices', {
  quarter: text('quarter').primaryKey(),
  sentAt: ts('sent_at').notNull(),
});

/**
 * Where in the audit log this person last looked at My work (Z09), and the look before it. "Since you last looked"
 * counts what others did after the earlier mark, so a refresh soon after doesn't empty it.
 */
export const staffWorkLooks = staff.table('work_looks', {
  memberId: uuid('member_id')
    .primaryKey()
    .references(() => staffMembers.id, { onDelete: 'cascade' }),
  seenSeq: bigint('seen_seq', { mode: 'number' }).notNull(),
  seenAt: ts('seen_at').notNull(),
  prevSeq: bigint('prev_seq', { mode: 'number' }),
  prevAt: ts('prev_at'),
});
