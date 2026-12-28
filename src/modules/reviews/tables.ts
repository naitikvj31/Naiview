import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, numeric, pgSchema, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { ReviewForm, ReviewPart } from './domain';
import type { ChangeKind, ExtraAnswer, QuestionKind, QuestionState } from './question-rules';

export const reviewsSchema = pgSchema('reviews');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const REVIEW_STATUSES = [
  'draft', 'submitted', 'screening', 'needs_info', 'in_review',
  'published', 'rejected', 'flagged', 'removed', 'withdrawn',
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** File types a proof can be, told from the file's first bytes, never from its name. */
export type ProofType = 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';
/** What a moderator saw in a proof file. */
export type ProofAnswer = 'invoice' | 'screenshot' | 'no';

/** Part ratings: 1..5, or 0 for "Didn't use it" (never counted as zero in averages). */
export interface PartRatings {
  ease_of_use: number;
  support: number;
  value: number;
  features: number;
  setup: number;
}

export const reviews = reviewsSchema.table(
  'reviews',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    listingId: uuid('listing_id').notNull(),
    authorId: uuid('author_id').notNull(),
    status: text('status').notNull().$type<ReviewStatus>(),
    source: text('source').notNull().default('organic'),
    rating: smallint('rating').notNull(),
    parts: jsonb('parts').notNull().$type<PartRatings>(),
    /** Does it do the job? By need id: true when it works, false when it doesn't. Needs the reviewer never had are left out. */
    needAnswers: jsonb('need_answers').notNull().$type<Record<string, boolean>>().default({}),
    /** Thumbs on the product's features, by the feature's words when rated: true is up. Up to 5 (section 48). */
    featureThumbs: jsonb('feature_thumbs').notNull().$type<Record<string, boolean>>().default({}),
    /** Answers to the question bank's extra questions, each with the words it answered (section 55). */
    extraAnswers: jsonb('extra_answers').notNull().$type<ExtraAnswer[]>().default([]),
    recommendScore: smallint('recommend_score').notNull(),
    title: text('title').notNull(),
    likesText: text('likes_text').notNull(),
    dislikesText: text('dislikes_text').notNull(),
    problemText: text('problem_text').notNull(),
    language: text('language').notNull().default('en-IN'),
    relationship: text('relationship').notNull(),
    usageDuration: text('usage_duration').notNull(),
    usageFrequency: text('usage_frequency').notNull(),
    reviewerRole: text('reviewer_role').notNull(),
    companySizeBand: text('company_size_band'),
    industry: text('industry'),
    outsideReward: text('outside_reward').notNull().default('no'),
    verificationLevel: smallint('verification_level').notNull().default(0),
    proofMethod: text('proof_method'),
    displayName: text('display_name').notNull(),
    trustWeight: numeric('trust_weight', { precision: 3, scale: 2, mode: 'number' }).notNull().default(1),
    riskScore: smallint('risk_score'),
    reasonCodes: jsonb('reason_codes').notNull().$type<string[]>().default([]),
    formSeconds: integer('form_seconds'),
    ipPrefixHash: text('ip_prefix_hash'),
    deviceHash: text('device_hash'),
    /** Counted helpful votes, Yes and No (section 49). They order “Most helpful”, never the rating. */
    helpfulCount: integer('helpful_count').notNull().default(0),
    notHelpfulCount: integer('not_helpful_count').notNull().default(0),
    /** Shown in a removed review's place: "A review was removed here on … because …". Set only while it is removed. */
    publicNote: text('public_note'),
    /** A country where a government order hides it (Y07), as a two-letter code. Visitors elsewhere still see it. */
    withheldIn: text('withheld_in'),
    publishedAt: ts('published_at'),
    editedAt: ts('edited_at'),
    /** The company that asked for the live edit, shown as “Updated after … asked” (section 53). Null otherwise. */
    editAskedBy: text('edit_asked_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('reviews_status_ck', sql`${t.status} in ('draft','submitted','screening','needs_info','in_review','published','rejected','flagged','removed','withdrawn')`),
    check('reviews_source_ck', sql`${t.source} in ('organic','invited','incentivized')`),
    check('reviews_rating_ck', sql`${t.rating} between 1 and 5`),
    check('reviews_recommend_ck', sql`${t.recommendScore} between 0 and 10`),
    check('reviews_level_ck', sql`${t.verificationLevel} between 0 and 3`),
    check('reviews_withheld_ck', sql`${t.withheldIn} ~ '^[A-Z]{2}$'`),
    // Exactly the public rule (repo LIVE): with any other predicate the planner leaves this index for a slower one.
    index('reviews_listing_published_idx').on(t.listingId, t.publishedAt).where(sql`${t.status} = 'published'`),
    index('reviews_author_idx').on(t.authorId, t.createdAt),
    // The few reviews that answered an extra question, for the question bank's counts.
    index('reviews_extra_idx').on(t.id).where(sql`${t.extraAnswers} <> '[]'::jsonb`),
    index('reviews_network_idx').on(t.ipPrefixHash, t.createdAt),
    // The public notes left where reviews were removed: a handful per listing at most.
    index('reviews_removed_idx').on(t.listingId, t.updatedAt).where(sql`${t.status} = 'removed'`),
    uniqueIndex('reviews_one_per_author_uq').on(t.listingId, t.authorId).where(sql`${t.status} <> 'withdrawn'`),
  ],
);

/** Every status move, forever (section 8). */
export const reviewStatusHistory = reviewsSchema.table(
  'review_status_history',
  {
    id: uuid('id').primaryKey(),
    reviewId: uuid('review_id').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    actorId: uuid('actor_id'),
    actorKind: text('actor_kind').notNull(),
    reasonCode: text('reason_code'),
    at: ts('at').notNull(),
  },
  (t) => [index('review_status_history_review_idx').on(t.reviewId, t.at)],
);

/** A business's public reply to a review: one per review, editable (section 11). */
export const vendorReplies = reviewsSchema.table(
  'vendor_replies',
  {
    id: uuid('id').primaryKey(),
    reviewId: uuid('review_id').notNull().unique(),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    /** Name shown with the reply, e.g. "Patang Labs". */
    vendorName: text('vendor_name').notNull(),
    body: text('body').notNull(),
    status: text('status').notNull().$type<'published' | 'removed'>(),
    createdAt: ts('created_at').notNull(),
    editedAt: ts('edited_at'),
  },
  (t) => [index('vendor_replies_listing_idx').on(t.listingId, t.createdAt)],
);

/** Every version of every reply, kept forever, so an edit can always be traced. */
export const vendorReplyVersions = reviewsSchema.table(
  'vendor_reply_versions',
  {
    id: uuid('id').primaryKey(),
    replyId: uuid('reply_id').notNull(),
    body: text('body').notNull(),
    authorId: uuid('author_id').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('vendor_reply_versions_reply_idx').on(t.replyId, t.at)],
);

export const REPORT_REASONS = [
  // Anyone signed in (section 49, K04).
  'fake', 'conflict', 'personal_data', 'abuse', 'wrong_product', 'other',
  // The reviewed business (section 26, removal requests).
  'not_customer', 'duplicate', 'extortion',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/**
 * A report on a published review, for the Trust desk's reports queue (section 26). One per person per review.
 * Filing one never hides the review. Only a person can, and only while privacy or safety is at risk.
 * A business's report is a removal request: its reviewer is told and has 7 days to answer before a senior decides.
 */
export const reviewReports = reviewsSchema.table(
  'review_reports',
  {
    id: uuid('id').primaryKey(),
    reviewId: uuid('review_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    reporterId: uuid('reporter_id').notNull(),
    /** Who filed it: a member of the public, or the business the review is about. */
    reporterKind: text('reporter_kind').notNull().$type<'member' | 'vendor'>(),
    reason: text('reason').notNull().$type<ReportReason>(),
    details: text('details').notNull(),
    /** Personal data, threats and extortion are decided within 24 hours; everything else within 5 working days. */
    priority: text('priority').notNull().$type<'urgent' | 'standard'>(),
    status: text('status').notNull().$type<'open' | 'upheld' | 'dismissed'>(),
    dueAt: ts('due_at').notNull(),
    /** Removal requests only: until when the reviewer may answer. */
    respondBy: ts('respond_by'),
    /** The reviewer's note, if they answered a removal request. */
    answer: text('answer'),
    answeredAt: ts('answered_at'),
    createdAt: ts('created_at').notNull(),
    decidedAt: ts('decided_at'),
    decidedBy: uuid('decided_by'),
    /** Why it was decided so, in words the person who reported it reads. */
    note: text('note').notNull().default(''),
  },
  (t) => [
    uniqueIndex('review_reports_one_each').on(t.reviewId, t.reporterId),
    index('review_reports_queue_idx').on(t.status, t.dueAt),
    check('review_reports_reason_ck', sql`${t.reason} in (${sql.raw(REPORT_REASONS.map((r) => `'${r}'`).join(','))})`),
    check('review_reports_kind_ck', sql`${t.reporterKind} in ('member','vendor')`),
    check('review_reports_priority_ck', sql`${t.priority} in ('urgent','standard')`),
    check('review_reports_status_ck', sql`${t.status} in ('open','upheld','dismissed')`),
  ],
);

/**
 * A file that shows the reviewer uses the product. It lives only until a moderator decides: the row goes in the same
 * transaction as the decision, and with it the only key to the encrypted file.
 */
export const reviewProofs = reviewsSchema.table(
  'review_proofs',
  {
    id: uuid('id').primaryKey(),
    authorId: uuid('author_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    /** Null while the review is still being written. */
    reviewId: uuid('review_id'),
    contentType: text('content_type').notNull().$type<ProofType>(),
    size: integer('size').notNull(),
    storeKey: text('store_key').notNull().unique(),
    /** The file's own key, encrypted with ENC_KEY. */
    keyBox: text('key_box').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('review_proofs_one_draft_uq').on(t.authorId, t.listingId).where(sql`${t.reviewId} is null`),
    uniqueIndex('review_proofs_one_per_review_uq').on(t.reviewId),
    index('review_proofs_created_idx').on(t.createdAt),
    check('review_proofs_type_ck', sql`${t.contentType} in ('application/pdf','image/png','image/jpeg','image/webp')`),
  ],
);

/** Reviews waiting for a person. A row is added when a review is sent and removed when it is decided. */
export const reviewQueue = reviewsSchema.table(
  'review_queue',
  {
    reviewId: uuid('review_id').primaryKey(),
    kind: text('kind').notNull().$type<'new' | 'appeal' | 'edit'>(),
    /** Only senior moderators and the trust lead see it. */
    senior: boolean('senior').notNull().default(false),
    dueAt: ts('due_at').notNull(),
    createdAt: ts('created_at').notNull(),
    claimedBy: uuid('claimed_by'),
    claimedUntil: ts('claimed_until'),
    /** An appeal never goes to the person who made the first decision. */
    notFor: uuid('not_for'),
    /** What a moderator asked a senior. */
    question: text('question'),
    askedBy: uuid('asked_by'),
  },
  (t) => [index('review_queue_due_idx').on(t.dueAt, t.reviewId), check('review_queue_kind_ck', sql`${t.kind} in ('new','appeal','edit')`)],
);

export const EDIT_STATUSES = ['checking', 'in_review', 'published', 'rejected', 'replaced'] as const;
export type EditStatus = (typeof EDIT_STATUSES)[number];
export const EDIT_REASONS = ['mistake', 'changed', 'fixed', 'asked'] as const;
export type EditReason = (typeof EDIT_REASONS)[number];

/** What a live review said before an edit: the version the edit was made from. */
export interface ReviewWords {
  rating: number;
  likes: string;
  dislikes: string;
}

/**
 * Every edit to a published review (section 53). The live review changes only when an edit passes; until then this row
 * holds it. Seen by the writer and moderators only, and erased with the writer's account.
 */
export const reviewEdits = reviewsSchema.table(
  'review_edits',
  {
    id: uuid('id').primaryKey(),
    reviewId: uuid('review_id').notNull(),
    authorId: uuid('author_id').notNull(),
    status: text('status').notNull().$type<EditStatus>(),
    reason: text('reason').notNull().$type<EditReason>(),
    rating: smallint('rating').notNull(),
    likesText: text('likes_text').notNull(),
    dislikesText: text('dislikes_text').notNull(),
    before: jsonb('before').notNull().$type<ReviewWords>(),
    riskScore: smallint('risk_score'),
    reasonCodes: jsonb('reason_codes').notNull().$type<string[]>().default([]),
    /** Why a person looks first, if one must: 'stars_after_reply', or 'part_down' while a copyright notice keeps a part of the review down. */
    personFirst: text('person_first'),
    decidedBy: uuid('decided_by'),
    createdAt: ts('created_at').notNull(),
    decidedAt: ts('decided_at'),
  },
  (t) => [
    index('review_edits_review_idx').on(t.reviewId, t.createdAt),
    index('review_edits_author_idx').on(t.authorId),
    check('review_edits_status_ck', sql`${t.status} in ('checking','in_review','published','rejected','replaced')`),
    check('review_edits_reason_ck', sql`${t.reason} in ('mistake','changed','fixed','asked')`),
    check('review_edits_rating_ck', sql`${t.rating} between 1 and 5`),
  ],
);

/** `remove` takes down a published review after a report; the others decide a review before it goes live. */
export const DECISIONS = ['publish', 'fix', 'reject', 'remove'] as const;
export type DecisionAction = (typeof DECISIONS)[number];

/** Every decision a person made about a review, kept so it can be explained and appealed. */
export const reviewDecisions = reviewsSchema.table(
  'review_decisions',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    reviewId: uuid('review_id').notNull(),
    appealId: uuid('appeal_id'),
    action: text('action').notNull().$type<DecisionAction>(),
    reason: text('reason'),
    /** Sent to the reviewer. */
    note: text('note').notNull().default(''),
    /** Seen only by staff. */
    teamNote: text('team_note').notNull().default(''),
    /** What the proof file showed; null when there was no file. */
    proof: text('proof').$type<ProofAnswer>(),
    decidedBy: uuid('decided_by').notNull(),
    decidedAt: ts('decided_at').notNull(),
    /** Until when the reviewer can answer. Null once they have, or when nothing was asked. */
    replyBy: ts('reply_by'),
    /** When the reminder before replyBy was sent (C04), so it goes once. */
    remindedAt: ts('reminded_at'),
  },
  (t) => [
    index('review_decisions_review_idx').on(t.reviewId, t.decidedAt),
    index('review_decisions_staff_idx').on(t.decidedBy, t.decidedAt),
    index('review_decisions_reply_by_idx').on(t.replyBy).where(sql`${t.replyBy} is not null`),
    // A half-year's decisions, for its transparency report.
    index('review_decisions_decided_idx').on(t.decidedAt),
    check('review_decisions_action_ck', sql`${t.action} in ('publish','fix','reject','remove')`),
    check('review_decisions_proof_ck', sql`${t.proof} in ('invoice','screenshot','no')`),
  ],
);

/** One appeal per review. */
export const reviewAppeals = reviewsSchema.table(
  'review_appeals',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    reviewId: uuid('review_id').notNull().unique(),
    decisionId: uuid('decision_id').notNull(),
    body: text('body').notNull(),
    dueAt: ts('due_at').notNull(),
    createdAt: ts('created_at').notNull(),
    outcome: text('outcome').$type<'accepted' | 'upheld'>(),
  },
  (t) => [check('review_appeals_outcome_ck', sql`${t.outcome} in ('accepted','upheld')`)],
);

/** A listing whose removal requests are paused: more than 5 were turned down in 30 days (G07). */
export const requestPauses = reviewsSchema.table('request_pauses', {
  listingId: uuid('listing_id').primaryKey(),
  until: ts('until').notNull(),
  createdAt: ts('created_at').notNull(),
});

/**
 * One helpful vote per person per review (section 49). A vote that comes with others from one network or device, or
 * from the business's own team network, is kept but not counted. The network and device hashes go after 30 days.
 */
export const helpfulVotes = reviewsSchema.table(
  'helpful_votes',
  {
    reviewId: uuid('review_id').notNull(),
    voterId: uuid('voter_id').notNull(),
    helpful: boolean('helpful').notNull(),
    counted: boolean('counted').notNull(),
    networkHash: text('network_hash'),
    deviceHash: text('device_hash'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.reviewId, t.voterId] }),
    index('helpful_votes_voter_idx').on(t.voterId),
    index('helpful_votes_aging_idx').on(t.updatedAt).where(sql`${t.networkHash} is not null or ${t.deviceHash} is not null`),
  ],
);

export const REVIEWER_BADGES = ['first_review', 'trusted', 'category_expert', 'helpful_voice'] as const;
export type ReviewerBadge = (typeof REVIEWER_BADGES)[number];

/**
 * Reviewer badges (section 49, R01, B07), earned by rule from live reviews and never sold. Checked every month: a badge
 * whose rule no longer holds goes. Erased with the reviewer's account.
 */
export const reviewerBadges = reviewsSchema.table(
  'reviewer_badges',
  {
    userId: uuid('user_id').notNull(),
    badge: text('badge').notNull().$type<ReviewerBadge>(),
    /** The category, for Category expert; '' for the others. */
    scope: text('scope').notNull().default(''),
    level: smallint('level').notNull().default(1),
    earnedAt: ts('earned_at').notNull(),
    checkedAt: ts('checked_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.badge, t.scope] }),
    index('reviewer_badges_checked_idx').on(t.checkedAt),
    check('reviewer_badges_badge_ck', sql`${t.badge} in ('first_review','trusted','category_expert','helpful_voice')`),
  ],
);

/**
 * Someone the form stopped because they'd used the product under a month (C10). One per person and product, kept
 * until the reminder goes, the review is written, or the account is erased.
 */
export const writeReminders = reviewsSchema.table(
  'write_reminders',
  {
    userId: uuid('user_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    stoppedAt: ts('stopped_at').notNull(),
    dueAt: ts('due_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.listingId] }), index('write_reminders_due_idx').on(t.dueAt)],
);

/** Reviews saved to finish later (C11): the form as it was, kept 30 days after the last save, with one reminder after 3. */
export const reviewDrafts = reviewsSchema.table(
  'drafts',
  {
    authorId: uuid('author_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    form: jsonb('form').notNull().$type<ReviewForm>(),
    /** Seconds spent on the form so far, so a finished draft isn't read as typed too fast. */
    seconds: integer('seconds').notNull().default(0),
    invite: uuid('invite'),
    savedAt: ts('saved_at').notNull(),
    remindedAt: ts('reminded_at'),
  },
  (t) => [primaryKey({ columns: [t.authorId, t.listingId] }), index('review_drafts_due_idx').on(t.savedAt).where(sql`${t.remindedAt} is null`)],
);

/**
 * Parts of reviews now down after a copyright notice. Deleting the review and writing it again must not bring the words
 * back unseen, so the row outlives the review. It goes when the part goes back up, with the writer's account, or after 3 years.
 */
export const copyrightParts = reviewsSchema.table(
  'copyright_parts',
  {
    reviewId: uuid('review_id').notNull(),
    part: text('part').notNull().$type<ReviewPart>(),
    authorId: uuid('author_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    downAt: ts('down_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.reviewId, t.part] }),
    index('copyright_parts_author_idx').on(t.authorId, t.listingId),
    check('copyright_parts_part_ck', sql`${t.part} in ('title','likes','dislikes','problem')`),
  ],
);

/** Every change asked for in the question bank (section 55), with who asked, why, and who decided. Kept as the bank's history. */
export const questionChanges = reviewsSchema.table(
  'question_changes',
  {
    id: uuid('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    what: text('what').notNull().$type<ChangeKind>(),
    /** The question it is about; null when it adds one. */
    questionId: uuid('question_id'),
    /** Null: asked in every category. */
    categoryId: uuid('category_id'),
    kind: text('kind').notNull().$type<QuestionKind>(),
    /** The question's words once the change is in. */
    text: text('text').notNull(),
    /** Its new place among its category's questions, when that changes. */
    place: smallint('place'),
    reason: text('reason').notNull(),
    status: text('status').notNull().$type<'waiting' | 'approved' | 'closed'>(),
    askedBy: uuid('asked_by').notNull(),
    askedAt: ts('asked_at').notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
  },
  (t) => [
    check('question_changes_what_ck', sql`${t.what} in ('add','change','on','off') and (${t.what} = 'add') = (${t.questionId} is null)`),
    check('question_changes_kind_ck', sql`${t.kind} in ('stars','thumbs')`),
    check('question_changes_text_ck', sql`char_length(${t.text}) between 3 and 40`),
    check('question_changes_status_ck', sql`${t.status} in ('waiting','approved','closed')`),
    check('question_changes_two_people_ck', sql`${t.status} <> 'approved' or (${t.decidedBy} is not null and ${t.decidedBy} <> ${t.askedBy})`),
    uniqueIndex('question_changes_one_waiting_uq').on(t.questionId).where(sql`${t.status} = 'waiting'`),
  ],
);

/**
 * The review form's extra questions. A row's words never change: a new wording is a new row of the same family, and the
 * old one is 'replaced'. Rows are never deleted.
 */
export const formQuestions = reviewsSchema.table(
  'form_questions',
  {
    id: uuid('id').primaryKey(),
    /** The first version's id, shared by every wording since. */
    family: uuid('family').notNull(),
    version: smallint('version').notNull(),
    categoryId: uuid('category_id'),
    kind: text('kind').notNull().$type<QuestionKind>(),
    text: text('text').notNull(),
    state: text('state').notNull().$type<QuestionState>(),
    sort: smallint('sort').notNull(),
    /** The approved change that brought it in: no question exists without one. */
    changeId: uuid('change_id')
      .notNull()
      .references(() => questionChanges.id),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('form_questions_kind_ck', sql`${t.kind} in ('stars','thumbs')`),
    check('form_questions_state_ck', sql`${t.state} in ('live','off','replaced')`),
    check('form_questions_text_ck', sql`char_length(${t.text}) between 3 and 40`),
    uniqueIndex('form_questions_one_current_uq').on(t.family).where(sql`${t.state} <> 'replaced'`),
  ],
);
