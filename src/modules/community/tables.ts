import { sql } from 'drizzle-orm';
import { boolean, check, index, pgSchema, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const community = pgSchema('community');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export type PostKind = 'question' | 'answer';
export type PostStatus = 'live' | 'removed';
export type ReportReason = 'spam' | 'personal' | 'abuse' | 'off_topic' | 'other';
export type RemoveReason = 'spam' | 'personal' | 'abuse' | 'off_topic' | 'conflict';

/** An answer names a few products at most, so it stays an answer and not a list. */
export const MAX_PRODUCTS = 3;

/** A buyer's question about one product, or about a category and maybe one of its needs. A removed one keeps its words for the record until its writer's account goes. */
export const questions = community.table(
  'questions',
  {
    id: uuid('id').primaryKey(),
    /** In the address: /products/{slug}/questions/{publicId}, or /community/{publicId}-{words}. */
    publicId: text('public_id').notNull().unique(),
    listingId: uuid('listing_id'),
    categoryId: uuid('category_id'),
    needId: uuid('need_id'),
    authorId: uuid('author_id').notNull(),
    /** A listed business the asker works for, shown beside the name. Only on category questions. */
    company: text('company'),
    /** Asked without a name: the name kept here is "A member", and only the desk looks up who it was. */
    anonymous: boolean('anonymous').notNull().default(false),
    /** As the account showed the name when it asked; "Former member" once the account is erased. */
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
    details: text('details').notNull().default(''),
    /** A poll's choices, in order. They never change, so a vote always means what it said. Null: no poll. */
    choices: text('choices').array(),
    status: text('status').notNull().default('live').$type<PostStatus>(),
    acceptedAnswerId: uuid('accepted_answer_id'),
    createdAt: ts('created_at').notNull(),
    removedAt: ts('removed_at'),
    removedBy: uuid('removed_by'),
    removedReason: text('removed_reason').$type<RemoveReason>(),
    removedNote: text('removed_note'),
  },
  (t) => [
    check('questions_status_ck', sql`${t.status} in ('live','removed')`),
    check('questions_about_ck', sql`(${t.listingId} is null) <> (${t.categoryId} is null) and (${t.needId} is null or ${t.categoryId} is not null)`),
    check('questions_choices_ck', sql`${t.choices} is null or (${t.categoryId} is not null and cardinality(${t.choices}) between 2 and 5)`),
    check('questions_anonymous_ck', sql`not (${t.anonymous} and ${t.company} is not null)`),
    index('questions_category_idx').on(t.categoryId, t.createdAt),
    index('questions_live_idx').on(t.createdAt).where(sql`${t.status} = 'live'`),
    index('questions_listing_idx').on(t.listingId, t.createdAt),
    index('questions_author_idx').on(t.authorId),
  ],
);

/** An answer, one per person per question. `vendorId` is set when its writer answered for a business with a product there. */
export const answers = community.table(
  'answers',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    questionId: uuid('question_id').notNull(),
    authorId: uuid('author_id').notNull(),
    authorName: text('author_name').notNull(),
    vendorId: uuid('vendor_id'),
    /** On category questions: the listed business the writer works for, always shown. On a product's, the listing names it. */
    company: text('company'),
    anonymous: boolean('anonymous').notNull().default(false),
    body: text('body').notNull(),
    /** Listed products a category answer names, shown as links. */
    products: uuid('products').array().notNull().default(sql`'{}'::uuid[]`),
    status: text('status').notNull().default('live').$type<PostStatus>(),
    createdAt: ts('created_at').notNull(),
    /** The first time the asker marked it as the answer that helped, so C27 goes only once. */
    acceptedAt: ts('accepted_at'),
    removedAt: ts('removed_at'),
    removedBy: uuid('removed_by'),
    removedReason: text('removed_reason').$type<RemoveReason>(),
    removedNote: text('removed_note'),
  },
  (t) => [
    check('answers_status_ck', sql`${t.status} in ('live','removed')`),
    // Nobody answers for a business, or for the company they work for, without saying so.
    check('answers_anonymous_ck', sql`not (${t.anonymous} and (${t.vendorId} is not null or ${t.company} is not null))`),
    check('answers_products_ck', sql`cardinality(${t.products}) <= ${sql.raw(String(MAX_PRODUCTS))}`),
    uniqueIndex('answers_one_each_idx').on(t.questionId, t.authorId),
    index('answers_author_idx').on(t.authorId),
  ],
);

/** A report on a question or an answer, one per person per post. A moderator keeps the post or removes it. */
export const postReports = community.table(
  'reports',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull().$type<PostKind>(),
    postId: uuid('post_id').notNull(),
    reporterId: uuid('reporter_id').notNull(),
    reason: text('reason').notNull().$type<ReportReason>(),
    status: text('status').notNull().default('open').$type<'open' | 'upheld' | 'dismissed'>(),
    createdAt: ts('created_at').notNull(),
    decidedAt: ts('decided_at'),
    decidedBy: uuid('decided_by'),
  },
  (t) => [
    check('reports_kind_ck', sql`${t.kind} in ('question','answer')`),
    check('reports_reason_ck', sql`${t.reason} in ('spam','personal','abuse','off_topic','other')`),
    check('reports_status_ck', sql`${t.status} in ('open','upheld','dismissed')`),
    uniqueIndex('reports_once_idx').on(t.postId, t.reporterId),
    index('reports_open_idx').on(t.createdAt).where(sql`${t.status} = 'open'`),
    index('reports_reporter_idx').on(t.reporterId),
  ],
);

export type FollowKind = 'question' | 'category';

/** A question or a category someone follows. It goes when they stop, when the question does, or with their account. */
export const follows = community.table(
  'follows',
  {
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull().$type<FollowKind>(),
    targetId: uuid('target_id').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.targetId] }), check('follows_kind_ck', sql`${t.kind} in ('question','category')`), index('follows_target_idx').on(t.kind, t.targetId)],
);

/** The last C29 a person was sent: when, which is also how far it told them. Keeps it to one a day. */
export const followMail = community.table('follow_mail', {
  userId: uuid('user_id').primaryKey(),
  sentAt: ts('sent_at').notNull(),
});

/** One vote a person on a question's poll. It can't be changed, and goes with the question or the account. */
export const pollVotes = community.table(
  'poll_votes',
  {
    questionId: uuid('question_id').notNull(),
    userId: uuid('user_id').notNull(),
    /** The choice's place in the question's list, from 0. */
    choice: smallint('choice').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.questionId, t.userId] }), check('poll_votes_choice_ck', sql`${t.choice} between 0 and 4`), index('poll_votes_user_idx').on(t.userId)],
);
