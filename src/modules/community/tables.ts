import { sql } from 'drizzle-orm';
import { check, index, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const community = pgSchema('community');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export type PostKind = 'question' | 'answer';
export type PostStatus = 'live' | 'removed';
export type ReportReason = 'spam' | 'personal' | 'abuse' | 'off_topic' | 'other';
export type RemoveReason = 'spam' | 'personal' | 'abuse' | 'off_topic' | 'conflict';

/** A buyer's question about a product. A removed one keeps its words for the record until its writer's account goes. */
export const questions = community.table(
  'questions',
  {
    id: uuid('id').primaryKey(),
    /** In the address: /products/{slug}/questions/{publicId}. */
    publicId: text('public_id').notNull().unique(),
    listingId: uuid('listing_id').notNull(),
    authorId: uuid('author_id').notNull(),
    /** As the account showed the name when it asked; "Former member" once the account is erased. */
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
    details: text('details').notNull().default(''),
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
    index('questions_listing_idx').on(t.listingId, t.createdAt),
    index('questions_author_idx').on(t.authorId),
  ],
);

/** An answer, one per person per question. `vendorId` is set when its writer answered from the product's business team. */
export const answers = community.table(
  'answers',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    questionId: uuid('question_id').notNull(),
    authorId: uuid('author_id').notNull(),
    authorName: text('author_name').notNull(),
    vendorId: uuid('vendor_id'),
    body: text('body').notNull(),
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
