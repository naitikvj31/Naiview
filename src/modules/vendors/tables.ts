import { sql } from 'drizzle-orm';
import { check, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
