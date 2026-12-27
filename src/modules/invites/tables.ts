import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgSchema, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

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
    /** The business's own message when the link was made. Null: NaiView's invite. A later edit doesn't change it. */
    messageId: uuid('message_id'),
    /** When the one reminder is due if the link is still unopened. Null: no reminder. */
    remindAt: ts('remind_at'),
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

/**
 * A business's own invite email for one product (K07). Saving adds a row, so each link keeps the words it was sent
 * with. Business words, no customer data.
 */
export const inviteMessages = invites.table(
  'messages',
  {
    id: uuid('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    signOff: text('sign_off').notNull(),
    /** Days after the link is sent. Null: no reminder. */
    remindDays: smallint('remind_days'),
  },
  (t) => [
    check('invite_messages_remind_ck', sql`${t.remindDays} is null or ${t.remindDays} between 1 and 28`),
    index('invite_messages_listing_idx').on(t.listingId, t.createdAt),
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

export const SHARE_STATUSES = ['live', 'paused', 'ended'] as const;
export type ShareStatus = (typeof SHARE_STATUSES)[number];

/**
 * Review links and QR codes anyone who used the product can open (section 37). The code is printed on counters and
 * invoices, so it is stored as it is; its last four characters are a signature, so it can't be guessed or edited.
 * Nothing here says who opened a link.
 */
export const shareLinks = invites.table(
  'share_links',
  {
    id: uuid('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    /** Seen by the business's team only. */
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    code: text('code').notNull().unique(),
    status: text('status').notNull().default('live').$type<ShareStatus>(),
    pausedBy: text('paused_by'),
    pausedAt: ts('paused_at'),
    maxReviews: integer('max_reviews'),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    endedAt: ts('ended_at'),
    /** The last burst, for the Trust desk, until someone there marks it checked. */
    burstAt: ts('burst_at'),
    burstOpens: integer('burst_opens'),
    checkedAt: ts('checked_at'),
    checkedBy: uuid('checked_by'),
  },
  (t) => [
    check('share_links_kind_ck', sql`${t.kind} in ('open','qr','event','rep')`),
    check('share_links_status_ck', sql`${t.status} in ('live','paused','ended')`),
    check('share_links_paused_by_ck', sql`${t.pausedBy} is null or ${t.pausedBy} in ('burst','business')`),
    check('share_links_max_ck', sql`${t.maxReviews} is null or ${t.maxReviews} between 1 and 10000`),
    index('share_links_listing_idx').on(t.listingId, t.createdAt),
    index('share_links_open_idx').on(t.expiresAt).where(sql`${t.status} <> 'ended'`),
    index('share_links_burst_idx').on(t.burstAt).where(sql`${t.burstAt} is not null`),
  ],
);

/** Opens and starts per link per day (UTC). Counts only. */
export const shareLinkDays = invites.table(
  'share_link_days',
  {
    linkId: uuid('link_id').notNull(),
    day: text('day').notNull(),
    opens: integer('opens').notNull().default(0),
    started: integer('started').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.linkId, t.day] })],
);

/** Reviews written through a review link. The review itself says “Invited by the business”. */
export const shareLinkReviews = invites.table(
  'share_link_reviews',
  {
    reviewId: uuid('review_id').primaryKey(),
    linkId: uuid('link_id').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('share_link_reviews_link_idx').on(t.linkId, t.at)],
);

/**
 * A business whose review invites are paused, because a review ring helped one of its products (O04, G16). New invites,
 * resends and reminders wait until then; links already sent still open, and review links and QR codes keep working.
 */
export const invitePauses = invites.table('pauses', {
  vendorId: uuid('vendor_id').primaryKey(),
  /** The product the ring helped: its company name is the one the owners read. */
  listingId: uuid('listing_id').notNull(),
  until: ts('until').notNull(),
  caseId: text('case_id').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: ts('created_at').notNull(),
});

/** The month's invite emails a business was sent about its plan: G25 at 80%, G26 at 100%. Once each a month. */
export const usageNotices = invites.table(
  'usage_notices',
  {
    vendorId: uuid('vendor_id').notNull(),
    /** Like 2026-12, in UTC, as the month's count is. */
    month: text('month').notNull(),
    level: smallint('level').notNull(),
    sentAt: ts('sent_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.vendorId, t.month, t.level] }), check('usage_notices_level_ck', sql`${t.level} in (80, 100)`)],
);
