import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgSchema, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** Automations (section 32): what a business set up, what ran, and the two ways in and out for its own systems. */
export const automationSchema = pgSchema('automations');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const TRIGGERS = ['order', 'review', 'waiting', 'decided', 'earned', 'request', 'weekly'] as const;
export type Trigger = (typeof TRIGGERS)[number];

export type ActionKind = 'email' | 'invite' | 'webhook';
export interface Action {
  kind: ActionKind;
  /** Teammates' user ids, for email. */
  to?: string[];
}
export interface Setting {
  /** Reviews with these stars only. Absent: any. */
  stars?: number[];
  /** Days without a reply. */
  days?: number;
  /** 0 is Sunday. */
  weekday?: number;
  hour?: number;
}
/** Facts about the order. Nothing about how the customer feels can be stored here, so nothing can be checked. */
export interface Checks {
  minValue?: number;
  currency?: string;
  product?: string;
  country?: string;
}
export interface Spec {
  trigger: Trigger;
  setting: Setting;
  checks: Checks;
  waitHours: number;
  actions: Action[];
}

export const automations = automationSchema.table(
  'automations',
  {
    id: uuid('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    name: text('name').notNull(),
    trigger: text('trigger').notNull().$type<Trigger>(),
    setting: jsonb('setting').notNull().$type<Setting>(),
    checks: jsonb('checks').notNull().$type<Checks>(),
    waitHours: smallint('wait_hours').notNull(),
    actions: jsonb('actions').notNull().$type<Action[]>(),
    enabled: boolean('enabled').notNull(),
    enabledAt: ts('enabled_at'),
    /** The time zone of whoever saved it: weekly times and the customers' daytime follow it. */
    zone: text('zone').notNull(),
    /** Weekly only: when it runs next. */
    nextAt: ts('next_at'),
    createdBy: uuid('created_by'),
    createdAt: ts('created_at').notNull(),
    updatedBy: uuid('updated_by'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check('automations_trigger_ck', sql`${t.trigger} in ('order','review','waiting','decided','earned','request','weekly')`),
    check('automations_wait_ck', sql`${t.waitHours} between 0 and 720`),
    check('automations_actions_ck', sql`jsonb_array_length(${t.actions}) between 1 and 2`),
    // Only an order has a customer to ask, and only order facts may choose which customers are asked.
    check('automations_invite_ck', sql`${t.trigger} = 'order' or not ${t.actions} @> '[{"kind":"invite"}]'::jsonb`),
    check('automations_checks_ck', sql`${t.trigger} = 'order' or ${t.checks} = '{}'::jsonb`),
    // A choice by stars may tell the team and nobody else: no review gating.
    check('automations_stars_ck', sql`${t.setting} -> 'stars' is null or (${t.trigger} = 'review' and jsonb_array_length(${t.actions}) = 1 and ${t.actions} @> '[{"kind":"email"}]'::jsonb)`),
    index('automations_listing_idx').on(t.listingId, t.createdAt),
    index('automations_vendor_idx').on(t.vendorId),
    index('automations_weekly_idx').on(t.nextAt).where(sql`${t.enabled} and ${t.nextAt} is not null`),
  ],
);

export type RunState = 'waiting' | 'done' | 'failed' | 'skipped';

/** What set a run off, by id only: the words are read again when it runs, so an edited or removed review is never quoted. */
export interface Subject {
  reviewId?: string;
  /** The review's public id, for a decision: the review itself may be gone. */
  ref?: string;
  decision?: 'removal_request' | 'appeal';
  outcome?: string;
  needId?: string;
  seasonId?: string;
  award?: string;
  leadId?: string;
}

/**
 * One time an automation was set off. `run_key` names the cause, so the same review, order or week never sets the same
 * automation off twice. The run keeps the steps as they were when it started. Kept 90 days.
 */
export const runs = automationSchema.table(
  'runs',
  {
    id: uuid('id').primaryKey(),
    automationId: uuid('automation_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    name: text('name').notNull(),
    runKey: text('run_key').notNull(),
    spec: jsonb('spec').notNull().$type<Spec>(),
    zone: text('zone').notNull(),
    subject: jsonb('subject').notNull().$type<Subject>(),
    orderId: uuid('order_id'),
    state: text('state').notNull().$type<RunState>(),
    /** Why it waits, or why it was skipped as a whole. */
    note: text('note'),
    createdAt: ts('created_at').notNull(),
    nextAt: ts('next_at'),
    /** When its first action was due and allowed: it counts in that month's runs. */
    startedAt: ts('started_at'),
    finishedAt: ts('finished_at'),
    claimedUntil: ts('claimed_until'),
  },
  (t) => [
    check('runs_state_ck', sql`${t.state} in ('waiting','done','failed','skipped')`),
    unique('runs_key_uq').on(t.automationId, t.runKey),
    index('runs_due_idx').on(t.nextAt).where(sql`${t.state} = 'waiting'`),
    index('runs_listing_idx').on(t.listingId, t.createdAt),
    index('runs_vendor_started_idx').on(t.vendorId, t.startedAt),
    index('runs_order_idx').on(t.orderId).where(sql`${t.orderId} is not null`),
  ],
);

export const steps = automationSchema.table(
  'steps',
  {
    /** Also the id of the invite it sends and of the webhook event, so a retry is recognised as the same one. */
    id: uuid('id').primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    n: smallint('n').notNull(),
    kind: text('kind').notNull().$type<ActionKind>(),
    state: text('state').notNull().$type<RunState>(),
    tries: smallint('tries').notNull().default(0),
    nextAt: ts('next_at'),
    note: text('note'),
    fix: text('fix'),
    /** The status code a webhook answered with. */
    code: integer('code'),
    /** Teammates already emailed. */
    told: jsonb('told').notNull().default([]).$type<string[]>(),
    doneAt: ts('done_at'),
  },
  (t) => [unique('steps_run_uq').on(t.runId, t.n), check('steps_state_ck', sql`${t.state} in ('waiting','done','failed','skipped')`), check('steps_kind_ck', sql`${t.kind} in ('email','invite','webhook')`)],
);

/** Where a listing's webhooks go. The address can carry a key of its own, so it is encrypted like the secret. */
export const hooks = automationSchema.table(
  'hooks',
  {
    listingId: uuid('listing_id').primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    urlEnc: text('url_enc').notNull(),
    host: text('host').notNull(),
    secretEnc: text('secret_enc').notNull(),
    prevSecretEnc: text('prev_secret_enc'),
    prevUntil: ts('prev_until'),
    pausedAt: ts('paused_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [index('hooks_vendor_idx').on(t.vendorId)],
);

/** The key a business's own system sends orders with. Only its hash is kept. */
export const orderKeys = automationSchema.table(
  'order_keys',
  {
    listingId: uuid('listing_id').primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    prevKeyHash: text('prev_key_hash').unique(),
    prevUntil: ts('prev_until'),
    last4: text('last4').notNull(),
    createdAt: ts('created_at').notNull(),
    usedAt: ts('used_at'),
  },
  (t) => [index('order_keys_vendor_idx').on(t.vendorId)],
);

export interface OrderFacts {
  value?: number;
  currency?: string;
  product?: string;
  country?: string;
}

/**
 * An order a business's system told us about. The customer's name and email go as soon as no run needs them, 60 days
 * at most; the order's number and facts go with the run log, after 90.
 */
export const orders = automationSchema.table(
  'orders',
  {
    id: uuid('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    refHash: text('ref_hash').notNull(),
    refEnc: text('ref_enc').notNull(),
    emailHash: text('email_hash'),
    /** First name and email, as JSON; null once wiped. */
    customerEnc: text('customer_enc'),
    facts: jsonb('facts').notNull().$type<OrderFacts>(),
    receivedAt: ts('received_at').notNull(),
    wipedAt: ts('wiped_at'),
  },
  (t) => [
    uniqueIndex('orders_ref_uq').on(t.listingId, t.refHash),
    index('orders_email_idx').on(t.emailHash).where(sql`${t.emailHash} is not null`),
    index('orders_received_idx').on(t.receivedAt),
  ],
);

/** Who automations asked about which product, as a hash, so nobody is asked about it twice in 90 days. */
export const asked = automationSchema.table(
  'asked',
  {
    listingId: uuid('listing_id').notNull(),
    emailHash: text('email_hash').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('asked_person_idx').on(t.emailHash, t.listingId, t.at), index('asked_at_idx').on(t.at)],
);

/** When a business's owners last heard that an automation failed: at most one such email a day. */
export const alerts = automationSchema.table('alerts', {
  vendorId: uuid('vendor_id').primaryKey(),
  sentAt: ts('sent_at').notNull(),
});
