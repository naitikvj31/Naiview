import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const safety = pgSchema('safety');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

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
