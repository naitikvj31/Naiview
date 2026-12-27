import { sql } from 'drizzle-orm';
import { bigint, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const platform = pgSchema('platform');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** A change and its event are written in the same transaction (outbox pattern, section 12). */
export const outbox = platform.table(
  'outbox',
  {
    id: uuid('id').primaryKey(),
    topic: text('topic').notNull(),
    payload: jsonb('payload').notNull().$type<Record<string, unknown>>(),
    createdAt: ts('created_at').notNull().defaultNow(),
    sentAt: ts('sent_at'),
    /** Failed handler runs; after MAX_ATTEMPTS the event waits for a person (dead letter). */
    attempts: integer('attempts').notNull().default(0),
    /** Handlers that finished before one failed. A retry starts after them, so their emails don't go twice. */
    handled: integer('handled').notNull().default(0),
    lastError: text('last_error'),
    /** A worker holds the event until this time, so two workers never run it at once. */
    claimedUntil: ts('claimed_until'),
  },
  (t) => [index('outbox_unsent_idx').on(t.createdAt).where(sql`${t.sentAt} is null`)],
);

/** Append-only, hash-chained audit log (section 15). */
export const auditLog = platform.table(
  'audit_log',
  {
    seq: bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    id: uuid('id').notNull().unique(),
    actorId: uuid('actor_id'),
    actorKind: text('actor_kind').notNull(),
    action: text('action').notNull(),
    target: text('target').notNull(),
    detail: jsonb('detail').notNull().$type<Record<string, unknown>>(),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
    at: ts('at').notNull(),
  },
  // One thing's history (a listing's, on the desk) without reading the whole log.
  (t) => [index('audit_log_target_idx').on(t.target, t.seq)],
);

/**
 * Each check of the audit chain: how many entries were intact, the newest one checked, and where it broke if it did.
 * The next check also confirms the newest entry seen here is still there, so cutting off the end of the log shows.
 */
export const auditChecks = platform.table('audit_checks', {
  id: uuid('id').primaryKey(),
  entries: integer('entries').notNull(),
  lastSeq: bigint('last_seq', { mode: 'number' }),
  lastHash: text('last_hash'),
  brokenSeq: bigint('broken_seq', { mode: 'number' }),
  /** A staff member's id when someone pressed Check now; null for the daily check. */
  by: uuid('by'),
  at: ts('at').notNull(),
});

/** Fixed-window counters for rate limits. Keys are keyed hashes, never raw emails or IPs. */
export const rateLimits = platform.table(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: ts('window_start').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
