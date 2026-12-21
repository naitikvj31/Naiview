import { integer, jsonb, numeric, pgSchema, timestamp, uuid } from 'drizzle-orm/pg-core';

export const discovery = pgSchema('discovery');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export interface SumCount {
  sum: number;
  count: number;
}

/** Reviewers' answers to one need. */
export interface NeedCount {
  yes: number;
  total: number;
}

/** Read model: nothing is computed on page view (section 13). */
export const listingStats = discovery.table('listing_stats', {
  listingId: uuid('listing_id').primaryKey(),
  reviewCount: integer('review_count').notNull().default(0),
  ratingSum: integer('rating_sum').notNull().default(0),
  /** Bayesian adjusted score used for ranking (section 8). */
  adjusted: numeric('adjusted', { precision: 5, scale: 3, mode: 'number' }).notNull().default(0),
  weightedSum: numeric('weighted_sum', { precision: 12, scale: 3, mode: 'number' }).notNull().default(0),
  weightTotal: numeric('weight_total', { precision: 12, scale: 3, mode: 'number' }).notNull().default(0),
  starCounts: jsonb('star_counts').notNull().$type<[number, number, number, number, number]>().default([0, 0, 0, 0, 0]),
  parts: jsonb('parts').notNull().$type<Record<string, SumCount>>().default({}),
  /** Answers by need id. */
  needs: jsonb('needs').notNull().$type<Record<string, NeedCount>>().default({}),
  promoters: integer('promoters').notNull().default(0),
  sources: jsonb('sources').notNull().$type<Record<string, SumCount>>().default({}),
  verifiedCount: integer('verified_count').notNull().default(0),
  lastReviewAt: ts('last_review_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
