import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const platform = pgSchema('platform');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** An event that failed this many times stops and waits for a person: a dead letter. */
export const MAX_ATTEMPTS = 8;
/** Written out, not a parameter, so PostgreSQL can match the partial indexes below. */
export const ATTEMPTS_LIMIT = sql.raw(String(MAX_ATTEMPTS));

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
    /** Emails that went, or may have, from the handler that failed: a retry sends those again. Null when it hasn't failed. */
    mailSent: integer('mail_sent'),
    /** A worker holds the event until this time, so two workers never run it at once. */
    claimedUntil: ts('claimed_until'),
  },
  (t) => [
    // Apart, so a pile of dead letters never slows delivery, which runs after every write.
    index('outbox_live_idx').on(t.createdAt).where(sql`${t.sentAt} is null and ${t.attempts} < ${ATTEMPTS_LIMIT}`),
    index('outbox_dead_idx').on(t.topic, t.createdAt).where(sql`${t.sentAt} is null and ${t.attempts} >= ${ATTEMPTS_LIMIT}`),
  ],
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
  (t) => [
    index('audit_log_target_idx').on(t.target, t.seq),
    // What an agency did for a client, without reading the whole log.
    index('audit_log_agency_idx').on(sql`(${t.detail}->>'agencyAccess')`, t.seq).where(sql`(${t.detail}->>'agencyAccess') is not null`),
  ],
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

/** Each scheduled job's latest run and latest failure: one row per job. */
export const cronJobs = platform.table('cron_jobs', {
  job: text('job').primaryKey(),
  firstAt: ts('first_at').notNull(),
  startedAt: ts('started_at').notNull(),
  finishedAt: ts('finished_at'),
  ms: integer('ms'),
  note: text('note'),
  okAt: ts('ok_at'),
  failedAt: ts('failed_at'),
  lastError: text('last_error'),
});

/** Every run of the last week. Older ones go in housekeeping. */
export const cronRuns = platform.table(
  'cron_runs',
  {
    id: uuid('id').primaryKey(),
    job: text('job').notNull(),
    startedAt: ts('started_at').notNull(),
    ms: integer('ms').notNull(),
    ok: boolean('ok').notNull(),
    note: text('note').notNull(),
  },
  (t) => [index('cron_runs_job_idx').on(t.job, t.startedAt)],
);

/** Server errors counted by hour and route pattern. No address, account or typed text. */
export const errorHours = platform.table(
  'error_hours',
  {
    hour: ts('hour').notNull(),
    /** "site" or "desk". */
    site: text('site').notNull(),
    route: text('route').notNull(),
    count: integer('count').notNull(),
    lastError: text('last_error').notNull(),
    firstAt: ts('first_at').notNull(),
    lastAt: ts('last_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.hour, t.site, t.route] })],
);

/** The reference on an error page, so the desk can say what went wrong. Only the first few of each route and hour. */
export const errorRefs = platform.table(
  'error_refs',
  {
    ref: text('ref').primaryKey(),
    site: text('site').notNull(),
    route: text('route').notNull(),
    error: text('error').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('error_refs_at_idx').on(t.at)],
);
