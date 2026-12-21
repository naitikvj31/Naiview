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

/** Domains stopped for phishing or malware (section 85). Blocking needs a second person. */
export const blockedDomains = commerce.table('blocked_domains', {
  domain: text('domain').primaryKey(),
  reason: text('reason').notNull(),
  requestedBy: uuid('requested_by'),
  approvedBy: uuid('approved_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
});
