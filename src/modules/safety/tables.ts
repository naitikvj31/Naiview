import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const safety = pgSchema('safety');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * Complaints to the Grievance Officer (India's IT Rules, the DPDP Act): acknowledged at once by email, decided within
 * 15 days. Name and email are encrypted. Deleted a year after the decision; the audit log keeps the case number.
 */
export const grievances = safety.table(
  'grievances',
  {
    id: uuid('id').primaryKey(),
    /** Shown as GR-7K2M9Q. */
    caseId: text('case_id').notNull().unique(),
    topic: text('topic').notNull(),
    link: text('link').notNull().default(''),
    body: text('body').notNull(),
    nameEnc: text('name_enc').notNull(),
    emailEnc: text('email_enc').notNull(),
    status: text('status').notNull().default('open').$type<'open' | 'decided'>(),
    decision: text('decision'),
    decidedBy: uuid('decided_by'),
    createdAt: ts('created_at').notNull(),
    dueAt: ts('due_at').notNull(),
    decidedAt: ts('decided_at'),
  },
  (t) => [
    check('grievances_status_ck', sql`${t.status} in ('open','decided')`),
    check('grievances_topic_ck', sql`${t.topic} in ('content','data','account','other')`),
    index('grievances_open_idx').on(t.dueAt).where(sql`${t.status} = 'open'`),
  ],
);

/** Reports of scams and lookalikes (section 63). The reporter’s email is optional and encrypted. Kept a year. */
export const scamReports = safety.table(
  'scam_reports',
  {
    id: uuid('id').primaryKey(),
    /** Shown as SC-1001. */
    number: integer('number').generatedAlwaysAsIdentity({ startWith: 1001 }).notNull().unique(),
    body: text('body').notNull(),
    asked: jsonb('asked').notNull().$type<string[]>().default([]),
    emailEnc: text('email_enc'),
    status: text('status').notNull().default('open').$type<'open' | 'done'>(),
    doneBy: uuid('done_by'),
    createdAt: ts('created_at').notNull(),
    doneAt: ts('done_at'),
  },
  (t) => [check('scam_reports_status_ck', sql`${t.status} in ('open','done')`), index('scam_reports_open_idx').on(t.createdAt).where(sql`${t.status} = 'open'`)],
);
