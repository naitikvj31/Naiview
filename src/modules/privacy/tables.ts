import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgSchema, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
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
    /** A nominee the desk sent this copy to, instead of the account's owner. */
    toUserId: uuid('to_user_id'),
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

/**
 * Account recoveries (J09): someone who passed the email step but lost every second step. One open at a time per
 * account. `answer` is what the activity question expects; `tokenHash` lets the asking browser come back to it.
 */
export const recoveries = privacy.table(
  'recoveries',
  {
    id: uuid('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    userId: uuid('user_id').notNull(),
    lost: text('lost').notNull().$type<'second_step' | 'taken'>(),
    state: text('state').notNull().$type<'asking' | 'person' | 'waiting' | 'stopped' | 'declined' | 'done'>(),
    owner: boolean('owner').notNull().default(false),
    choices: jsonb('choices').notNull().$type<{ id: string; label: string }[]>(),
    answer: text('answer').notNull(),
    wrong: smallint('wrong').notNull().default(0),
    tokenHash: text('token_hash').notNull(),
    device: text('device').notNull(),
    country: text('country'),
    caseRef: text('case_ref'),
    createdAt: ts('created_at').notNull(),
    dueAt: ts('due_at'),
    endedAt: ts('ended_at'),
    endedBy: text('ended_by'),
  },
  (t) => [
    uniqueIndex('recoveries_open_uq').on(t.userId).where(sql`${t.state} in ('asking','person','waiting')`),
    index('recoveries_due_idx').on(t.dueAt).where(sql`${t.state} = 'waiting'`),
    index('recoveries_token_idx').on(t.tokenHash),
    check('recoveries_lost_ck', sql`${t.lost} in ('second_step','taken')`),
    check('recoveries_state_ck', sql`${t.state} in ('asking','person','waiting','stopped','declined','done')`),
    check('recoveries_wrong_ck', sql`${t.wrong} between 0 and 2`),
  ],
);

/** Privacy requests (B09, B10), sent from the privacy page and answered on the desk. Deleted a year after the answer. */
export const privacyAsks = privacy.table(
  'asks',
  {
    id: uuid('id').primaryKey(),
    /** Like PR-5H2C: what the person and the desk call it. */
    ref: text('ref').notNull(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    body: text('body').notNull(),
    status: text('status').notNull().$type<'open' | 'answered'>().default('open'),
    /** A nominee's request: the account it is about, and the proof they sent, sealed until the answer deletes it. */
    aboutUserId: uuid('about_user_id'),
    proofKey: text('proof_key'),
    proofBox: text('proof_box'),
    proofType: text('proof_type'),
    proofSize: integer('proof_size'),
    proofAt: ts('proof_at'),
    answer: text('answer'),
    answeredBy: uuid('answered_by'),
    createdAt: ts('created_at').notNull(),
    dueAt: ts('due_at').notNull(),
    answeredAt: ts('answered_at'),
  },
  (t) => [
    uniqueIndex('privacy_asks_ref_uq').on(t.ref),
    index('privacy_asks_user_idx').on(t.userId, t.createdAt),
    index('privacy_asks_open_idx').on(t.dueAt).where(sql`${t.status} = 'open'`),
    check('privacy_asks_status_ck', sql`${t.status} in ('open','answered')`),
  ],
);

/**
 * Nominees (B07, B08). One current nominee per account. An ended row keeps only its dates, for 31 days, so the
 * "3 in 30 days" rule can count it; the name and email go the moment it ends.
 */
export const nominees = privacy.table(
  'nominees',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    name: text('name'),
    emailEnc: text('email_enc'),
    emailHash: text('email_hash'),
    namedAt: ts('named_at').notNull(),
    endedAt: ts('ended_at'),
  },
  (t) => [
    uniqueIndex('nominees_current_uq').on(t.userId).where(sql`${t.endedAt} is null`),
    index('nominees_email_idx').on(t.emailHash).where(sql`${t.endedAt} is null`),
    index('nominees_user_idx').on(t.userId, t.namedAt),
  ],
);
