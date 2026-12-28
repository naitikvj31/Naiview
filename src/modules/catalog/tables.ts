import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgSchema, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const catalog = pgSchema('catalog');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const categories = catalog.table('categories', {
  id: uuid('id').primaryKey(),
  parentId: uuid('parent_id'),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  /** Plural noun used in titles: "CRM software", "marketing agencies". */
  listName: text('list_name').notNull(),
  nameHi: text('name_hi'),
  description: text('description').notNull().default(''),
  icon: text('icon').notNull().default('box'),
  sort: smallint('sort').notNull().default(100),
  createdAt: ts('created_at').notNull().defaultNow(),
});

/** What buyers of a category need a product to do. Reviewers say whether it does; buyers rank products by the answers. */
export const needs = catalog.table(
  'needs',
  {
    id: uuid('id').primaryKey(),
    categoryId: uuid('category_id').notNull(),
    slug: text('slug').notNull(),
    /** A short label: "Works with Tally". */
    name: text('name').notNull(),
    /** The same need after "software for …": "teams that use Tally". */
    phrase: text('phrase').notNull(),
    sort: smallint('sort').notNull().default(100),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('needs_category_slug_ux').on(t.categoryId, t.slug),
    check('needs_slug_ck', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    // A badge has room for this many characters.
    check('needs_name_ck', sql`char_length(${t.name}) between 3 and 32`),
  ],
);

/** A business may promise a few needs at a time, so a promise says what the product is best at. */
export const MAX_PROMISES = 3;

export interface PricingPlan {
  name: string;
  /** US cents. null means "Custom quote". */
  priceCents: number | null;
  unit: string;
  bestFor: string;
  trialDays: number | null;
}

export interface ListingAttributes {
  features?: string[];
  integrations?: string[];
  founded?: number;
  headOffice?: string;
  teamSize?: string;
  languages?: string[];
  supportHours?: string;
  city?: string;
}

export interface ListingAlert {
  text: string;
  until: string;
  caseId: string;
}

export const listings = catalog.table(
  'listings',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id'),
    type: text('type').notNull().default('software'),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    tagline: text('tagline').notNull().default(''),
    description: text('description').notNull().default(''),
    companyName: text('company_name').notNull(),
    websiteDomain: text('website_domain').notNull(),
    primaryCategoryId: uuid('primary_category_id').notNull(),
    state: text('state').notNull().default('unclaimed'),
    mergedInto: uuid('merged_into'),
    attributes: jsonb('attributes').notNull().$type<ListingAttributes>().default({}),
    pricing: jsonb('pricing').$type<{ plans: PricingPlan[]; checkedAt: string } | null>(),
    logoColor: text('logo_color').notNull().default('indigo'),
    /** The approved logo's file name, its content hash and kind. Kept here so a list of products needs no other query. */
    logo: text('logo'),
    /** Needs the business promises this product meets. Reviewers' answers decide whether it keeps them. */
    promises: uuid('promises').array().notNull().default(sql`'{}'::uuid[]`),
    /** A consumer alert from a business sanction (G18), shown until `until`. Kept here so the page needs no other query. */
    alert: jsonb('alert').$type<ListingAlert | null>(),
    /** When a business first proved it runs this listing. Replies only count from here (reply rate). */
    claimedAt: ts('claimed_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('listings_category_idx').on(t.primaryCategoryId),
    index('listings_vendor_idx').on(t.vendorId),
    check('listings_state_ck', sql`${t.state} in ('draft','unclaimed','claimed','suspended','discontinued','merged')`),
    check('listings_type_ck', sql`${t.type} in ('software','ai_tool','developer_tool','service','d2c','local')`),
    check('listings_slug_ck', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('listings_logo_ck', sql`${t.logo} ~ '^[0-9a-f]{32}[.](png|jpg|webp)$'`),
    check('listings_promises_ck', sql`cardinality(${t.promises}) <= ${sql.raw(String(MAX_PROMISES))}`),
  ],
);

/**
 * A business asking to add a product NaiView doesn't list yet. The listing waits as a draft until the desk publishes
 * it or turns it down; a turned-down draft is deleted 30 days later.
 */
export const listingRequests = catalog.table(
  'listing_requests',
  {
    listingId: uuid('listing_id').primaryKey(),
    requestedBy: uuid('requested_by').notNull(),
    createdAt: ts('created_at').notNull(),
    declinedAt: ts('declined_at'),
    declineReason: text('decline_reason'),
  },
  (t) => [index('listing_requests_by_idx').on(t.requestedBy), index('listing_requests_created_idx').on(t.createdAt)],
);

/**
 * A business asking to rename a product or move it to another category (G13). The desk approves or refuses, and only
 * one waits per listing. The asker's id goes when their account does; the request stays for the listing's history.
 */
export const listingChanges = catalog.table(
  'listing_changes',
  {
    id: uuid('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    /** The business that asked. If another one runs the listing by the time the desk looks, nothing is applied. */
    vendorId: uuid('vendor_id').notNull(),
    askedBy: uuid('asked_by'),
    what: text('what').notNull().$type<'name' | 'category'>(),
    /** The name, or the category's name, when it was asked: the email says what it changed from. */
    fromText: text('from_text').notNull(),
    toName: text('to_name'),
    toCategoryId: uuid('to_category_id'),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('open').$type<'open' | 'approved' | 'refused'>(),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    /** Why the desk said no, as it reads after "because". */
    answer: text('answer'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('listing_changes_what_ck', sql`${t.what} in ('name','category')`),
    check('listing_changes_status_ck', sql`${t.status} in ('open','approved','refused')`),
    check('listing_changes_to_ck', sql`(${t.what} = 'name' and ${t.toName} is not null) or (${t.what} = 'category' and ${t.toCategoryId} is not null)`),
    uniqueIndex('listing_changes_open_ux').on(t.listingId).where(sql`${t.status} = 'open'`),
    index('listing_changes_listing_idx').on(t.listingId, t.createdAt),
    index('listing_changes_asker_idx').on(t.askedBy),
  ],
);

/**
 * A logo a business sent. It waits for the desk, because a logo can pass for another brand's; then it is live until the
 * business or the desk takes it down. Only a waiting or live one has a file. The others keep the reason for 90 days.
 */
export const listingLogos = catalog.table(
  'listing_logos',
  {
    id: uuid('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    /** The business that sent it. If another one runs the listing by the time the desk looks, it can't go live. */
    vendorId: uuid('vendor_id').notNull(),
    askedBy: uuid('asked_by'),
    status: text('status').notNull().default('waiting').$type<'waiting' | 'live' | 'refused' | 'taken_down'>(),
    /** The address buyers' browsers keep for a year: a changed picture gets another one. */
    file: text('file').notNull(),
    contentType: text('content_type').notNull().$type<'image/png' | 'image/jpeg' | 'image/webp'>(),
    side: smallint('side').notNull(),
    size: integer('size').notNull(),
    storeKey: text('store_key').unique(),
    /** The file's own key, encrypted with ENC_KEY. */
    keyBox: text('key_box'),
    createdAt: ts('created_at').notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    /** Why the desk said no or took it down, as it reads after "because". */
    answer: text('answer'),
  },
  (t) => [
    check('listing_logos_status_ck', sql`${t.status} in ('waiting','live','refused','taken_down')`),
    check('listing_logos_type_ck', sql`${t.contentType} in ('image/png','image/jpeg','image/webp')`),
    // A logo is never live without a person's decision, and a file goes with its key.
    check('listing_logos_decided_ck', sql`(${t.status} = 'waiting') = (${t.decidedBy} is null)`),
    check('listing_logos_file_ck', sql`(${t.status} in ('waiting','live')) = (${t.storeKey} is not null) and (${t.storeKey} is null) = (${t.keyBox} is null)`),
    uniqueIndex('listing_logos_waiting_ux').on(t.listingId).where(sql`${t.status} = 'waiting'`),
    uniqueIndex('listing_logos_live_ux').on(t.listingId).where(sql`${t.status} = 'live'`),
    index('listing_logos_listing_idx').on(t.listingId, t.createdAt),
    index('listing_logos_file_idx').on(t.file).where(sql`${t.status} = 'live'`),
    index('listing_logos_asker_idx').on(t.askedBy),
  ],
);

/** Old slugs keep answering with a 301 forever (section 16). */
export const slugHistory = catalog.table('slug_history', {
  oldSlug: text('old_slug').primaryKey(),
  listingId: uuid('listing_id').notNull(),
  changedAt: ts('changed_at').notNull().defaultNow(),
});

/**
 * A buyer's suggested fix to a listing fact (K06). The business answers within 7 days, or the desk checks the source.
 * The suggester's id is cleared when their account goes; the suggestion stays for the listing's sake.
 */
export const listingFixes = catalog.table(
  'listing_fixes',
  {
    id: uuid('id').primaryKey(),
    /** Shown as F-2W8K. */
    ref: text('ref').notNull().unique(),
    listingId: uuid('listing_id').notNull(),
    userId: uuid('user_id'),
    field: text('field').notNull().$type<'price' | 'features' | 'company' | 'other'>(),
    /** What the page showed when it was suggested. */
    shown: text('shown'),
    suggested: text('suggested').notNull(),
    sourceUrl: text('source_url').notNull(),
    status: text('status').notNull().default('open').$type<'open' | 'fixed' | 'kept' | 'right' | 'changed'>(),
    /** When the desk checks if the business hasn't answered. */
    dueAt: ts('due_at').notNull(),
    answeredBy: uuid('answered_by'),
    answeredAt: ts('answered_at'),
    /** The business's reason when it says the page is right. */
    answer: text('answer'),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    /** NaiView's checked note for the product page, when the buyer was right. */
    note: text('note'),
    noteShown: boolean('note_shown').notNull().default(false),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('listing_fixes_field_ck', sql`${t.field} in ('price','features','company','other')`),
    check('listing_fixes_status_ck', sql`${t.status} in ('open','fixed','kept','right','changed')`),
    index('listing_fixes_listing_idx').on(t.listingId, t.status),
    index('listing_fixes_due_idx').on(t.dueAt).where(sql`${t.status} in ('open','kept')`),
    index('listing_fixes_user_idx').on(t.userId),
  ],
);
