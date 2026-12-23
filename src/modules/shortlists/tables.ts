import { sql } from 'drizzle-orm';
import { check, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const shortlists = pgSchema('shortlists');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** A member's shortlist: products they saved, each with a private note. Sellers never see it. */
export const shortlistItems = shortlists.table(
  'items',
  {
    userId: uuid('user_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    note: text('note').notNull().default(''),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.listingId] }), check('shortlist_items_note_ck', sql`char_length(${t.note}) <= 200`)],
);

/** Products a member said they don't use, so Suggestions for you stops showing them. */
export const suggestionHides = shortlists.table(
  'suggestion_hides',
  {
    userId: uuid('user_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.listingId] })],
);
