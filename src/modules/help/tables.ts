import { sql } from 'drizzle-orm';
import { boolean, check, index, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const help = pgSchema('help');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** "Was this helpful?" answers. No account or address is kept; comments go after 90 days, the counts stay. */
export const helpFeedback = help.table(
  'feedback',
  {
    id: uuid('id').primaryKey(),
    article: text('article').notNull(),
    helpful: boolean('helpful').notNull(),
    reason: text('reason'),
    comment: text('comment'),
    read: boolean('read').notNull().default(false),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('help_feedback_reason_ck', sql`${t.reason} is null or ${t.reason} in ('unclear','unsolved','outdated','other')`),
    index('help_feedback_article_idx').on(t.article, t.createdAt),
    index('help_feedback_unread_idx').on(t.createdAt).where(sql`not ${t.helpful} and not ${t.read}`),
  ],
);
