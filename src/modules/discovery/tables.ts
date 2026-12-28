import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, numeric, pgSchema, primaryKey, real, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { AwardKind, Line } from './awards-domain';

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
  /** Thumbs by feature: yes is thumbs up. */
  features: jsonb('features').notNull().$type<Record<string, NeedCount>>().default({}),
  promoters: integer('promoters').notNull().default(0),
  sources: jsonb('sources').notNull().$type<Record<string, SumCount>>().default({}),
  verifiedCount: integer('verified_count').notNull().default(0),
  lastReviewAt: ts('last_review_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** A product's place on one view of a Trust Map. Scores run 0 to 100. */
export interface MapPoint {
  listingId: string;
  sat: number;
  pres: number;
  /** Reviews counted: published in the 12 months before the build, from this view's company sizes. */
  n: number;
  verifiedPct: number;
  /** The part reviewers rate highest, and its average out of 5. */
  best: { part: string; avg: number } | null;
}

/** A product left off one view, and the rule it misses. */
export interface MapLeftOut {
  listingId: string;
  n: number;
  verifiedPct: number;
  rule: 'few' | 'unverified';
}

export interface MapView {
  points: MapPoint[];
  out: MapLeftOut[];
}

/**
 * Trust Maps (G02, section 9): one per category per quarter, built from the data at that moment and kept as built, so
 * a map changes only at the next quarter or when the research team fixes a data error, with a public note.
 */
export const trustMaps = discovery.table(
  'trust_maps',
  {
    id: uuid('id').primaryKey(),
    categoryId: uuid('category_id').notNull(),
    /** "2026-Q4". */
    period: text('period').notNull(),
    builtAt: ts('built_at').notNull(),
    views: jsonb('views').notNull().$type<Record<string, MapView>>(),
    changes: jsonb('changes').notNull().$type<{ at: string; text: string }[]>().default([]),
  },
  (t) => [uniqueIndex('trust_maps_period_uq').on(t.categoryId, t.period)],
);

/** “Think a position is wrong?”: questions to the research team. The email is encrypted. Kept a year. */
export const mapQuestions = discovery.table(
  'map_questions',
  {
    id: uuid('id').primaryKey(),
    /** Shown as TM-101. */
    number: integer('number').generatedAlwaysAsIdentity({ startWith: 101 }).notNull().unique(),
    categoryId: uuid('category_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    body: text('body').notNull(),
    emailEnc: text('email_enc').notNull(),
    status: text('status').notNull().default('open').$type<'open' | 'done'>(),
    /** What the team found, for the desk. */
    outcome: text('outcome').$type<'fixed' | 'no_change'>(),
    doneBy: uuid('done_by'),
    createdAt: ts('created_at').notNull(),
    doneAt: ts('done_at'),
  },
  (t) => [
    check('map_questions_status_ck', sql`${t.status} in ('open','done')`),
    check('map_questions_outcome_ck', sql`${t.outcome} is null or ${t.outcome} in ('fixed','no_change')`),
    index('map_questions_open_idx').on(t.createdAt).where(sql`${t.status} = 'open'`),
  ],
);

/**
 * One award season (W07). A person builds the draft list, a second person approves it; the list can't change after
 * that. `lines` holds the draft as built, winners and near misses.
 */
export const awardSeasons = discovery.table(
  'award_seasons',
  {
    id: text('id').primaryKey(),
    state: text('state').notNull().$type<'draft' | 'approved'>(),
    lines: jsonb('lines').notNull().$type<Line[]>(),
    checked: integer('checked').notNull(),
    builtBy: uuid('built_by').notNull(),
    builtAt: ts('built_at').notNull(),
    approvedBy: uuid('approved_by'),
    approvedAt: ts('approved_at'),
  },
  (t) => [
    check('award_seasons_state_ck', sql`${t.state} in ('draft','approved')`),
    check('award_seasons_two_people_ck', sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.builtBy}`),
    check('award_seasons_approved_ck', sql`${t.state} <> 'approved' or ${t.approvedBy} is not null`),
  ],
);

/** A product kept out of one season by a person, with the reason, such as an open case. */
export const awardHolds = discovery.table(
  'award_holds',
  {
    seasonId: text('season_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    reason: text('reason').notNull(),
    by: uuid('by').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.seasonId, t.listingId] })],
);

/** A won award, with the code its badge check page opens by. Removed ones stay, so a copied badge says so. */
export const awardWins = discovery.table(
  'award_wins',
  {
    code: text('code').primaryKey(),
    seasonId: text('season_id').notNull(),
    kind: text('kind').notNull().$type<AwardKind>(),
    categoryId: uuid('category_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    value: real('value').notNull(),
    count: integer('count').notNull(),
    announceAt: ts('announce_at').notNull(),
    shownUntil: ts('shown_until').notNull(),
    removedAt: ts('removed_at'),
    removedBy: uuid('removed_by'),
    removedReason: text('removed_reason'),
  },
  (t) => [
    uniqueIndex('award_wins_uq').on(t.seasonId, t.kind, t.categoryId, t.listingId),
    index('award_wins_season_idx').on(t.seasonId, t.categoryId),
    index('award_wins_listing_idx').on(t.listingId, t.removedAt),
  ],
);

/**
 * A 301 added by hand on the SEO console (G05), for a page that moved inside naiview.com. It answers only where the
 * old address would show "page not found", so it never hides a page that works. Both ends are paths on this site.
 */
export const redirects = discovery.table(
  'redirects',
  {
    id: uuid('id').primaryKey(),
    fromPath: text('from_path').notNull().unique(),
    toPath: text('to_path').notNull(),
    addedBy: uuid('added_by').notNull(),
    addedAt: ts('added_at').notNull(),
  },
  (t) => [
    check('redirects_from_ck', sql`left(${t.fromPath}, 1) = '/' and left(${t.fromPath}, 2) <> '//' and ${t.fromPath} <> '/'`),
    check('redirects_to_ck', sql`left(${t.toPath}, 1) = '/' and left(${t.toPath}, 2) <> '//'`),
    index('redirects_to_idx').on(t.toPath),
  ],
);
