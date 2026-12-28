import { sql } from 'drizzle-orm';
import { boolean, check, index, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const commerce = pgSchema('commerce');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const LINK_PURPOSES = ['visit_website', 'pricing', 'free_trial', 'book_demo', 'contact_sales'] as const;
export type LinkPurpose = (typeof LINK_PURPOSES)[number];

/** Links out of NaiView (section 84). The URL is never in the /go/ address: only the id is. */
export const outboundLinks = commerce.table(
  'outbound_links',
  {
    id: text('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    purpose: text('purpose').notNull().$type<LinkPurpose>(),
    country: text('country').notNull().default('ALL'),
    url: text('url').notNull(),
    campaign: text('campaign'),
    sponsored: boolean('sponsored').notNull().default(false),
    status: text('status').notNull().default('active'),
    createdBy: uuid('created_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('outbound_links_status_ck', sql`${t.status} in ('active','paused','stopped')`),
    check('outbound_links_purpose_ck', sql`${t.purpose} in ('visit_website','pricing','free_trial','book_demo','contact_sales')`),
    uniqueIndex('outbound_links_one_per_purpose_uq').on(t.listingId, t.purpose, t.country).where(sql`${t.status} <> 'stopped'`),
  ],
);

export const clicks = commerce.table(
  'clicks',
  {
    id: uuid('id').primaryKey(),
    clickId: text('click_id').unique(),
    linkId: text('link_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    fromPage: text('from_page').notNull(),
    counted: boolean('counted').notNull(),
    notCountedReason: text('not_counted_reason'),
    tracked: boolean('tracked').notNull(),
    deviceClass: text('device_class').notNull(),
    country: text('country'),
    visitorHash: text('visitor_hash'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('clicks_link_time_idx').on(t.linkId, t.createdAt), index('clicks_listing_time_idx').on(t.listingId, t.createdAt)],
);

/** Domains stopped for phishing or malware (section 85). Every row stops links at once, so it needs both people from the start. */
export const blockedDomains = commerce.table(
  'blocked_domains',
  {
    domain: text('domain').primaryKey(),
    reason: text('reason').notNull(),
    requestedBy: uuid('requested_by'),
    approvedBy: uuid('approved_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [check('blocked_domains_two_people_ck', sql`${t.requestedBy} is not null and ${t.approvedBy} is not null and ${t.approvedBy} <> ${t.requestedBy}`)],
);

export const LEAD_KINDS = ['demo', 'pricing'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];
export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost', 'withdrawn'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * A buyer asking a business for a demo or a pricing call (B04, section 84). The buyer's details are encrypted and
 * shared only with the business's owners and admins. Withdrawing, deleting the account, or a year passing wipes them.
 */
export const leads = commerce.table(
  'leads',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    buyerId: uuid('buyer_id'),
    kind: text('kind').notNull().$type<LeadKind>(),
    /** Name, email, company, phone and message, as JSON; null once wiped. */
    detailsEnc: text('details_enc'),
    status: text('status').notNull().$type<LeadStatus>().default('new'),
    statusBy: uuid('status_by'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    wipedAt: ts('wiped_at'),
  },
  (t) => [
    check('leads_kind_ck', sql`${t.kind} in ('demo','pricing')`),
    check('leads_status_ck', sql`${t.status} in ('new','contacted','qualified','won','lost','withdrawn')`),
    index('leads_vendor_time_idx').on(t.vendorId, t.createdAt),
    index('leads_buyer_idx').on(t.buyerId, t.listingId),
    index('leads_wipe_idx').on(t.createdAt).where(sql`${t.detailsEnc} is not null`),
  ],
);

/** Listings whose business turned requests off. */
export const leadPauses = commerce.table('lead_pauses', {
  listingId: uuid('listing_id').primaryKey(),
  pausedBy: uuid('paused_by').notNull(),
  createdAt: ts('created_at').notNull(),
});
