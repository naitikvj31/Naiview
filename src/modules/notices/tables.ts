import { sql } from 'drizzle-orm';
import { check, date, index, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { NoticeKind } from './domain';

/** Advance notice of changes to the terms, the privacy notice and the subprocessors. One PostgreSQL schema per module (section 13). */
export const notices = pgSchema('notices');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * One announced change. Nothing is sent until a second person approves it. Then housekeeping queues one email per
 * person, a batch at a time: `sentThrough` is the last account or follower queued, so each person is queued once.
 */
export const announcements = notices.table(
  'announcements',
  {
    id: uuid('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    kind: text('kind').notNull().$type<NoticeKind>(),
    /** For the terms or the privacy notice: what changes, one line each. Empty for a subprocessor. */
    changes: jsonb('changes').notNull().$type<string[]>(),
    company: text('company'),
    purpose: text('purpose'),
    data: text('data'),
    region: text('region'),
    /** The calendar day the change takes effect, the same day everywhere. */
    effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
    status: text('status').notNull().$type<'waiting' | 'approved' | 'withdrawn'>(),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    sentThrough: uuid('sent_through'),
    sent: integer('sent').notNull().default(0),
    /** When the last batch was queued. */
    sentAt: ts('sent_at'),
  },
  (t) => [
    check('announcements_kind_ck', sql`${t.kind} in ('terms','privacy','subprocessor')`),
    check('announcements_status_ck', sql`${t.status} in ('waiting','approved','withdrawn')`),
    check('announcements_two_people_ck', sql`${t.status} <> 'approved' or (${t.decidedBy} is not null and ${t.decidedBy} <> ${t.createdBy})`),
    index('announcements_sending_idx').on(t.createdAt).where(sql`${t.status} = 'approved' and ${t.sentAt} is null`),
  ],
);

/**
 * People who asked for an email before a new subprocessor starts. The address counts only once its owner opens the
 * link we send it; until then `tokenHash` is the hash of that link, and the row goes after a few days.
 */
export const followers = notices.table(
  'followers',
  {
    id: uuid('id').primaryKey(),
    emailHash: text('email_hash').notNull().unique(),
    emailEnc: text('email_enc').notNull(),
    tokenHash: text('token_hash').unique(),
    createdAt: ts('created_at').notNull(),
    confirmedAt: ts('confirmed_at'),
  },
  (t) => [index('followers_pending_idx').on(t.createdAt).where(sql`${t.confirmedAt} is null`)],
);
