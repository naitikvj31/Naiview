import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgSchema, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** The public API (section 17): a business's secret keys, and the answers kept so a repeated request does nothing twice. */
export const apiSchema = pgSchema('api');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const SCOPES = ['listings:read', 'reviews:read', 'leads:read', 'invites:write', 'conversions:write'] as const;
export type Scope = (typeof SCOPES)[number];

/** A secret key, kept only as a hash. It opens this business's own pages and nothing else. */
export const apiKeys = apiSchema.table(
  'keys',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    name: text('name').notNull(),
    scopes: text('scopes').array().notNull().$type<Scope[]>(),
    keyHash: text('key_hash').notNull().unique(),
    /** The key it replaced, while that one still works. */
    prevKeyHash: text('prev_key_hash').unique(),
    prevUntil: ts('prev_until'),
    last4: text('last4').notNull(),
    createdBy: uuid('created_by'),
    createdAt: ts('created_at').notNull(),
    replacedAt: ts('replaced_at'),
    usedAt: ts('used_at'),
  },
  (t) => [
    index('api_keys_vendor_idx').on(t.vendorId),
    check('api_keys_scopes_ck', sql`cardinality(${t.scopes}) > 0 and ${t.scopes} <@ array['listings:read','reviews:read','leads:read','invites:write','conversions:write']::text[]`),
    check('api_keys_prev_ck', sql`(${t.prevKeyHash} is null) = (${t.prevUntil} is null)`),
  ],
);

/**
 * One POST, by its Idempotency-Key. The id is also the id of what the request makes, so finishing a request that was
 * cut off can't make a second one. The body is kept only as a keyed hash. Kept 24 hours.
 */
export const apiRequests = apiSchema.table(
  'requests',
  {
    keyId: uuid('key_id')
      .notNull()
      .references(() => apiKeys.id, { onDelete: 'cascade' }),
    requestHash: text('request_hash').notNull(),
    id: uuid('id').notNull(),
    bodyHash: text('body_hash').notNull(),
    /** Null while the request is being worked on. */
    status: smallint('status'),
    answer: jsonb('answer').$type<Record<string, unknown>>(),
    createdAt: ts('created_at').notNull(),
    claimedAt: ts('claimed_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.keyId, t.requestHash] }), index('api_requests_created_idx').on(t.createdAt)],
);
