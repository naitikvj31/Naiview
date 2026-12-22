import { sql } from 'drizzle-orm';
import { boolean, check, index, jsonb, pgSchema, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const invites = pgSchema('invites');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const LINK_STATUSES = ['open', 'used', 'cancelled', 'ended'] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];

/**
 * One-time review links (section 17). The code itself is never stored: only its hash, and the hash of the one before
 * it, so the newest two emails both work after a resend. The customer's email and name are encrypted, and both go
 * 30 days after the link ends; the counts stay.
 */
export const reviewLinks = invites.table(
  'review_links',
  {
    id: uuid('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    batchId: uuid('batch_id'),
    createdBy: uuid('created_by').notNull(),
    codeHash: text('code_hash').notNull().unique(),
    prevCodeHash: text('prev_code_hash').unique(),
    emailHash: text('email_hash'),
    emailEnc: text('email_enc'),
    firstNameEnc: text('first_name_enc'),
    /** "Send me a test": goes to the business user, can't start a review, and doesn't count. */
    test: boolean('test').notNull().default(false),
    status: text('status').notNull().default('open').$type<LinkStatus>(),
    resends: smallint('resends').notNull().default(0),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    /** When the customer pressed Start my review. A link preview or mail scanner opening the page doesn't count. */
    openedAt: ts('opened_at'),
    remindedAt: ts('reminded_at'),
    /** The sender's time zone: the reminder goes in daytime there, where the customer most likely is too. */
    zone: text('zone').notNull().default('UTC'),
    usedAt: ts('used_at'),
    usedReviewId: uuid('used_review_id'),
    cancelledBy: text('cancelled_by'),
    closedAt: ts('closed_at'),
    scrubbedAt: ts('scrubbed_at'),
  },
  (t) => [
    check('review_links_status_ck', sql`${t.status} in ('open','used','cancelled','ended')`),
    check('review_links_cancelled_by_ck', sql`${t.cancelledBy} is null or ${t.cancelledBy} in ('business','customer')`),
    // One open invite per person per product.
    uniqueIndex('review_links_one_open_uq').on(t.listingId, t.emailHash).where(sql`${t.status} = 'open' and not ${t.test}`),
    index('review_links_listing_idx').on(t.listingId, t.createdAt),
    index('review_links_vendor_idx').on(t.vendorId, t.createdAt),
    index('review_links_open_idx').on(t.expiresAt).where(sql`${t.status} = 'open'`),
    index('review_links_email_open_idx').on(t.emailHash).where(sql`${t.status} = 'open'`),
  ],
);

/** A file checked and waiting to be sent. The rows are encrypted and kept for an hour at most. */
export const inviteBatches = invites.table(
  'batches',
  {
    id: uuid('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    fileName: text('file_name').notNull(),
    rowsEnc: text('rows_enc'),
    counts: jsonb('counts').notNull().$type<Record<string, number>>(),
    status: text('status').notNull().default('draft'),
    createdAt: ts('created_at').notNull(),
    sentAt: ts('sent_at'),
  },
  (t) => [check('invite_batches_status_ck', sql`${t.status} in ('draft','sent')`), index('invite_batches_created_idx').on(t.createdAt)],
);

/** Every invite email sent, by person, for the "2 in 30 days from all businesses" rule. Kept 31 days. */
export const inviteSends = invites.table(
  'sends',
  {
    emailHash: text('email_hash').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('invite_sends_email_idx').on(t.emailHash, t.at)],
);

/** People who asked for no review invites from any business. Only the hash of the email is kept. */
export const inviteStops = invites.table('stops', {
  emailHash: text('email_hash').primaryKey(),
  at: ts('at').notNull(),
});
