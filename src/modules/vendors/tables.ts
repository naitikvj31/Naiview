import { sql } from 'drizzle-orm';
import { check, index, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** Businesses and who may act for them. One PostgreSQL schema per module (section 13). */
export const vendorSchema = pgSchema('vendors');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const vendors = vendorSchema.table('vendors', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  /** The domain this business proved it controls. */
  domain: text('domain').notNull().unique(),
  country: text('country').notNull().default('IN'),
  verifiedAt: ts('verified_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const vendorMembers = vendorSchema.table(
  'vendor_members',
  {
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    role: text('role').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.vendorId, t.userId] }),
    check('vendor_members_role_ck', sql`${t.role} in ('owner','admin','editor','analyst','billing')`),
    check('vendor_members_status_ck', sql`${t.status} in ('active','requested','removed')`),
  ],
);

/**
 * Teammates invited by email (F06): one person, one role, 7 days, used once. Only the token's hash is kept, and the
 * address is encrypted; the row goes 30 days after the invite ends.
 */
export const teamInvites = vendorSchema.table(
  'team_invites',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    emailHash: text('email_hash').notNull(),
    emailEnc: text('email_enc').notNull(),
    firstNameEnc: text('first_name_enc').notNull(),
    role: text('role').notNull(),
    invitedBy: uuid('invited_by').notNull(),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    usedBy: uuid('used_by'),
    cancelledAt: ts('cancelled_at'),
  },
  (t) => [
    check('team_invites_role_ck', sql`${t.role} in ('admin','editor','analyst','billing')`),
    // One open invite per person per business.
    uniqueIndex('team_invites_open_uq').on(t.vendorId, t.emailHash).where(sql`${t.usedAt} is null and ${t.cancelledAt} is null`),
    index('team_invites_vendor_idx').on(t.vendorId, t.createdAt),
  ],
);
