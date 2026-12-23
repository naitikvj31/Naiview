import { sql } from 'drizzle-orm';
import { check, index, pgSchema, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const support = pgSchema('support');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * Support cases (H02 to H04). Only a signed-in person opens one, so the address is the account's and never stored here.
 * The business and product names are copied in, so the desk reads a case without asking other modules. Closed cases
 * go two years after closing, and all of a person's cases go when their account is erased.
 */
export const cases = support.table(
  'cases',
  {
    id: uuid('id').primaryKey(),
    /** Shown as C-482130. */
    ref: text('ref').notNull().unique(),
    userId: uuid('user_id').notNull(),
    /** Null when the person wrote as a reviewer. */
    vendorId: uuid('vendor_id'),
    business: text('business'),
    product: text('product'),
    topic: text('topic').notNull(),
    subject: text('subject').notNull(),
    /** Null for a normal case. */
    urgent: text('urgent'),
    status: text('status').notNull().default('open').$type<'open' | 'waiting' | 'solved' | 'closed'>(),
    statusAt: ts('status_at').notNull(),
    /** The team it was passed to, if any. */
    team: text('team'),
    /** Whoever on the desk last replied: J12 and J13 go to them. */
    agentId: uuid('agent_id'),
    /** When our next reply is due. Only open cases have one. */
    dueAt: ts('due_at'),
    firstReplyAt: ts('first_reply_at'),
    managerAt: ts('manager_at'),
    managerWhy: text('manager_why'),
    /** The person's time zone when they wrote, so emails sent later show times as they read them. */
    zone: text('zone').notNull(),
    rating: smallint('rating'),
    ratingText: text('rating_text'),
    ratedAt: ts('rated_at'),
    remindedAt: ts('reminded_at'),
    askedRatingAt: ts('asked_rating_at'),
    warnedAt: ts('warned_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('cases_status_ck', sql`${t.status} in ('open','waiting','solved','closed')`),
    check('cases_topic_ck', sql`${t.topic} in ('widgets','reviews','removal','account','broken','my_review','scam')`),
    check('cases_urgent_ck', sql`${t.urgent} is null or ${t.urgent} in ('takeover','down','widget')`),
    check('cases_team_ck', sql`${t.team} is null or ${t.team} in ('security','billing','trust','engineering','legal')`),
    check('cases_rating_ck', sql`${t.rating} is null or ${t.rating} between 1 and 5`),
    check('cases_due_ck', sql`(${t.status} = 'open') = (${t.dueAt} is not null)`),
    index('cases_user_idx').on(t.userId, t.createdAt),
    index('cases_status_idx').on(t.status, t.statusAt),
    index('cases_open_idx').on(t.dueAt).where(sql`${t.status} = 'open'`),
  ],
);

/** What the person and the desk wrote, oldest first. Gone with the case. */
export const messages = support.table(
  'messages',
  {
    id: uuid('id').primaryKey(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    author: text('author').notNull().$type<'requester' | 'staff' | 'note'>(),
    staffId: uuid('staff_id'),
    body: text('body').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [check('messages_author_ck', sql`${t.author} in ('requester','staff','note')`), index('messages_case_idx').on(t.caseId, t.createdAt)],
);
