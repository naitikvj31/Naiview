import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { IssueKind, IssueStatus, ReportNumbers } from './domain';

/** NaiView news: the monthly newsletter (M01) and the transparency report (M03). One PostgreSQL schema per module (section 13). */
export const news = pgSchema('news');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * One issue: a newsletter for a month, or the report for a half-year. Nothing goes out until a second person approves
 * it. Then each outbox run queues the next batch of readers: `sentThrough` is the last account queued, so each person
 * is queued once.
 */
export const issues = news.table(
  'issues',
  {
    id: uuid('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    kind: text('kind').notNull().$type<IssueKind>(),
    /** A newsletter's month, like 2026-12, its words and the page Read more opens. */
    month: text('month'),
    lead: text('lead'),
    items: jsonb('items').$type<string[]>(),
    path: text('path'),
    /** A report's half-year, like 2026-h2. */
    period: text('period'),
    /** A report's counts, frozen when it is approved, so later changes to the data never change a published report. */
    numbers: jsonb('numbers').$type<ReportNumbers>(),
    status: text('status').notNull().$type<IssueStatus>(),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    sentThrough: uuid('sent_through'),
    queued: integer('queued').notNull().default(0),
    /** When the last batch was queued. */
    queuedAt: ts('queued_at'),
    /** Emails that went. Someone who stopped news, or whose account closed, after being queued gets none. */
    sent: integer('sent').notNull().default(0),
  },
  (t) => [
    check('issues_kind_ck', sql`${t.kind} in ('newsletter','report')`),
    check('issues_status_ck', sql`${t.status} in ('waiting','approved','withdrawn')`),
    check('issues_two_people_ck', sql`${t.status} <> 'approved' or (${t.decidedBy} is not null and ${t.decidedBy} <> ${t.createdBy})`),
    check(
      'issues_fields_ck',
      sql`case when ${t.kind} = 'newsletter' then ${t.month} is not null and ${t.lead} is not null and ${t.items} is not null and ${t.path} is not null and ${t.period} is null else ${t.period} is not null and ${t.month} is null end`,
    ),
    check('issues_numbers_ck', sql`${t.kind} <> 'report' or ${t.status} <> 'approved' or ${t.numbers} is not null`),
    // One newsletter a month and one report a half-year; a withdrawn one makes room for another.
    uniqueIndex('issues_month_uq').on(t.month).where(sql`${t.status} <> 'withdrawn'`),
    uniqueIndex('issues_period_uq').on(t.period).where(sql`${t.status} <> 'withdrawn'`),
    index('issues_sending_idx').on(t.createdAt).where(sql`${t.status} = 'approved' and ${t.queuedAt} is null`),
  ],
);

/** Who got which issue, saved just before the email goes, so none goes twice. Kept 30 days, and erased with the account. */
export const sends = news.table(
  'sends',
  {
    issueId: uuid('issue_id')
      .notNull()
      .references(() => issues.id),
    userId: uuid('user_id').notNull(),
    sentAt: ts('sent_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.userId] }), index('sends_user_idx').on(t.userId), index('sends_sent_idx').on(t.sentAt)],
);
