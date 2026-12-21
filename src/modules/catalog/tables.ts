import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgSchema, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
  ],
);

/** Old slugs keep answering with a 301 forever (section 16). */
export const slugHistory = catalog.table('slug_history', {
  oldSlug: text('old_slug').primaryKey(),
  listingId: uuid('listing_id').notNull(),
  changedAt: ts('changed_at').notNull().defaultNow(),
});
