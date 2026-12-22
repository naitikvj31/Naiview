import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { ExportPart } from './domain';

/** A person's own data, as they asked for it (section 59). One PostgreSQL schema per module (section 13). */
export const privacy = pgSchema('privacy');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * Copies of a person's data. The ZIP file is encrypted with a key of its own, kept in `keyBox`; the file goes when the
 * link ends, and the row stays 31 days so the "twice in 30 days" rule can count it.
 */
export const dataExports = privacy.table(
  'data_exports',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    parts: jsonb('parts').notNull().$type<ExportPart[]>(),
    status: text('status').notNull().$type<'preparing' | 'ready' | 'expired'>(),
    storeKey: text('store_key'),
    keyBox: text('key_box'),
    size: integer('size'),
    createdAt: ts('created_at').notNull(),
    readyAt: ts('ready_at'),
    expiresAt: ts('expires_at'),
  },
  (t) => [
    index('data_exports_user_idx').on(t.userId, t.createdAt),
    index('data_exports_ready_idx').on(t.expiresAt).where(sql`${t.status} = 'ready'`),
    check('data_exports_status_ck', sql`${t.status} in ('preparing','ready','expired')`),
  ],
);
