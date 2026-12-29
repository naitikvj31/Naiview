import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgSchema, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { Task } from './agency-domain';

/** Businesses and who may act for them. One PostgreSQL schema per module (section 13). */
export const vendorSchema = pgSchema('vendors');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const vendors = vendorSchema.table('vendors', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  /** The domain this business proved it controls. */
  domain: text('domain').notNull().unique(),
  country: text('country').notNull().default('IN'),
  verifiedAt: ts('verified_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const vendorMembers = vendorSchema.table(
  'vendor_members',
  {
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    role: text('role').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: ts('created_at').notNull().defaultNow(),
    /** While the team asks everyone for a second step (Y04): this person's deadline, set on their first visit after. */
    stepDueAt: ts('step_due_at'),
  },
  (t) => [
    primaryKey({ columns: [t.vendorId, t.userId] }),
    check('vendor_members_role_ck', sql`${t.role} in ('owner','admin','editor','analyst','billing')`),
    check('vendor_members_status_ck', sql`${t.status} in ('active','requested','removed')`),
  ],
);

/**
 * Teammates invited by email (F06): one person, one role, 7 days, used once. Only the token's hash is kept, and the
 * address is encrypted; the row goes 30 days after the invite ends.
 */
export const teamInvites = vendorSchema.table(
  'team_invites',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    emailHash: text('email_hash').notNull(),
    emailEnc: text('email_enc').notNull(),
    firstNameEnc: text('first_name_enc').notNull(),
    role: text('role').notNull(),
    invitedBy: uuid('invited_by').notNull(),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    usedBy: uuid('used_by'),
    cancelledAt: ts('cancelled_at'),
  },
  (t) => [
    check('team_invites_role_ck', sql`${t.role} in ('admin','editor','analyst','billing')`),
    // One open invite per person per business.
    uniqueIndex('team_invites_open_uq').on(t.vendorId, t.emailHash).where(sql`${t.usedAt} is null and ${t.cancelledAt} is null`),
    index('team_invites_vendor_idx').on(t.vendorId, t.createdAt),
  ],
);

/**
 * An owner's offer to make an admin the owner (F11): 7 days, used once, and only by that person. Only the token's hash
 * is kept; the row goes 30 days after the offer ends.
 */
export const teamHandovers = vendorSchema.table(
  'team_handovers',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    fromUser: uuid('from_user').notNull(),
    toUser: uuid('to_user').notNull(),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    cancelledAt: ts('cancelled_at'),
  },
  // One offer at a time per business.
  (t) => [uniqueIndex('team_handovers_open_uq').on(t.vendorId).where(sql`${t.usedAt} is null and ${t.cancelledAt} is null`)],
);

/** Domains a business proved with a DNS record after claiming (Y04). The one it claimed with stays on vendors. */
export const vendorDomains = vendorSchema.table(
  'vendor_domains',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    domain: text('domain').notNull().unique(),
    /** The TXT record's value: naiview-verify= and 20 random hex characters. */
    record: text('record').notNull(),
    state: text('state').notNull().default('waiting'),
    addedBy: uuid('added_by').notNull(),
    addedAt: ts('added_at').notNull(),
    checkedAt: ts('checked_at'),
    provedAt: ts('proved_at'),
    /** A proved domain whose record went missing: when it was first missed. */
    missingSince: ts('missing_since'),
  },
  (t) => [check('vendor_domains_state_ck', sql`${t.state} in ('waiting','proved','not_found')`), index('vendor_domains_vendor_idx').on(t.vendorId)],
);

/** What an owner set for the whole team (Y04). No row: NaiView's usual. */
export const vendorSecurity = vendorSchema.table(
  'vendor_security',
  {
    vendorId: uuid('vendor_id')
      .primaryKey()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    everyoneStep: boolean('everyone_step').notNull().default(false),
    stayDays: smallint('stay_days'),
    idleMinutes: smallint('idle_minutes'),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check('vendor_security_days_ck', sql`${t.stayDays} is null or ${t.stayDays} between 1 and 30`),
    check('vendor_security_idle_ck', sql`${t.idleMinutes} is null or ${t.idleMinutes} between 15 and 240`),
  ],
);

/** Each product's Monday summary (G03), once a week. Kept five weeks, enough to know a week was done. */
export const weeklyDigests = vendorSchema.table(
  'weekly_digests',
  {
    listingId: uuid('listing_id').notNull(),
    weekStart: ts('week_start').notNull(),
  },
  (t) => [primaryKey({ columns: [t.listingId, t.weekStart] })],
);

/**
 * The sanction ladder: a warning (G14), a strike (G15), review collection closed (G17) and a consumer alert (G18).
 * The first two take effect when opened; the other two wait for a second person. `until` is set when it takes effect.
 */
export const sanctions = vendorSchema.table(
  'sanctions',
  {
    id: uuid('id').primaryKey(),
    caseId: text('case_id').notNull().unique(),
    vendorId: uuid('vendor_id').notNull(),
    /** The product the case is about: its page gets the alert, and its name is the one the owners read. */
    listingId: uuid('listing_id').notNull(),
    step: text('step').notNull(),
    /** Ends the sentence “we found that …”, as the business reads it. */
    finding: text('finding').notNull(),
    removed: smallint('removed').notNull().default(0),
    status: text('status').notNull().default('waiting'),
    until: ts('until'),
    openedBy: uuid('opened_by').notNull(),
    openedAt: ts('opened_at').notNull(),
    approvedBy: uuid('approved_by'),
    approvedAt: ts('approved_at'),
    endedAt: ts('ended_at'),
  },
  (t) => [
    index('sanctions_vendor_idx').on(t.vendorId, t.status),
    index('sanctions_due_idx').on(t.status, t.until),
    // One closure per business and one alert per product at a time, waiting or running.
    uniqueIndex('sanctions_one_closed').on(t.vendorId).where(sql`${t.step} = 'closed' and ${t.status} in ('waiting','active')`),
    uniqueIndex('sanctions_one_alert').on(t.listingId).where(sql`${t.step} = 'alert' and ${t.status} in ('waiting','active')`),
    check('sanctions_step_ck', sql`${t.step} in ('warning','strike','closed','alert')`),
    check('sanctions_status_ck', sql`${t.status} in ('waiting','active','ended','sent_back')`),
    check('sanctions_active_ck', sql`${t.status} <> 'active' or ${t.until} is not null`),
    check('sanctions_two_people_ck', sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.openedBy}`),
    // A warning or strike starts at once with one person, so only the other two steps need an approver.
    check('sanctions_approved_ck', sql`${t.step} in ('warning','strike') or ${t.status} in ('waiting','sent_back') or ${t.approvedBy} is not null`),
  ],
);

/**
 * Someone with a work email at a claimed page's domain says the page is theirs (F03-F05). Both sides send documents,
 * and a senior moderator or trust lead decides. The row goes a year after it ends.
 */
export const ownershipDisputes = vendorSchema.table(
  'ownership_disputes',
  {
    id: uuid('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    /** The page it was opened from, so both sides know it by the same name. */
    listingId: uuid('listing_id').notNull(),
    claimantId: uuid('claimant_id').notNull(),
    /** Only the desk reads it. */
    reason: text('reason').notNull(),
    status: text('status').notNull().default('open'),
    createdAt: ts('created_at').notNull(),
    docsDueAt: ts('docs_due_at').notNull(),
    endedAt: ts('ended_at'),
    decidedBy: uuid('decided_by'),
    note: text('note'),
  },
  (t) => [
    check('ownership_disputes_status_ck', sql`${t.status} in ('open','kept','moved','withdrawn')`),
    // A decision can move the whole team, so a business faces one dispute at a time.
    uniqueIndex('ownership_disputes_open_uq').on(t.vendorId).where(sql`${t.status} = 'open'`),
    index('ownership_disputes_claimant_idx').on(t.claimantId),
  ],
);

/** A dispute's documents, each encrypted with its own key, as proof of use is. They go when the dispute ends. */
export const disputeFiles = vendorSchema.table(
  'dispute_files',
  {
    id: uuid('id').primaryKey(),
    disputeId: uuid('dispute_id')
      .notNull()
      .references(() => ownershipDisputes.id, { onDelete: 'cascade' }),
    side: text('side').notNull(),
    uploadedBy: uuid('uploaded_by').notNull(),
    contentType: text('content_type').notNull().$type<'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp'>(),
    size: integer('size').notNull(),
    storeKey: text('store_key').notNull().unique(),
    /** The file's own key, encrypted with ENC_KEY. */
    keyBox: text('key_box').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('dispute_files_side_ck', sql`${t.side} in ('claimant','business')`),
    check('dispute_files_type_ck', sql`${t.contentType} in ('application/pdf','image/png','image/jpeg','image/webp')`),
    index('dispute_files_dispute_idx').on(t.disputeId),
  ],
);

/** An agency that works for listed businesses (C05). A work email at its website's domain proved it. */
export const agencies = vendorSchema.table(
  'agencies',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    /** Stays taken after a removal, so a removed agency can't sign up again. */
    domain: text('domain').notNull().unique(),
    status: text('status').notNull().default('active'),
    createdAt: ts('created_at').notNull(),
    endedAt: ts('ended_at'),
    /** The staff member who removed it, and why, as its clients read it. */
    removedBy: uuid('removed_by'),
    removeReason: text('remove_reason'),
  },
  (t) => [
    check('agencies_status_ck', sql`${t.status} in ('active','closed','removed')`),
    check('agencies_removed_ck', sql`${t.status} <> 'removed' or (${t.removedBy} is not null and ${t.removeReason} is not null)`),
  ],
);

export const agencyMembers = vendorSchema.table(
  'agency_members',
  {
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    role: text('role').notNull(),
    status: text('status').notNull(),
    createdAt: ts('created_at').notNull(),
    leftAt: ts('left_at'),
  },
  (t) => [
    primaryKey({ columns: [t.agencyId, t.userId] }),
    // One agency at a time, so what someone may do never depends on which hat they wear.
    uniqueIndex('agency_members_one_uq').on(t.userId).where(sql`${t.status} in ('active','requested')`),
    check('agency_members_role_ck', sql`${t.role} in ('owner','member')`),
    check('agency_members_status_ck', sql`${t.status} in ('active','requested','removed')`),
  ],
);

/** One agency's request to one business, and the access an owner gave. A new request is a new row. Kept a year after it ends. */
export const agencyAccess = vendorSchema.table(
  'agency_access',
  {
    id: uuid('id').primaryKey(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('waiting'),
    asked: text('asked').array().notNull().$type<Task[]>(),
    /** What the owner allowed; empty until then. */
    tasks: text('tasks').array().notNull().default(sql`'{}'`).$type<Task[]>(),
    reason: text('reason').notNull(),
    askedBy: uuid('asked_by').notNull(),
    askedAt: ts('asked_at').notNull(),
    answerBy: ts('answer_by').notNull(),
    decidedBy: uuid('decided_by'),
    startedAt: ts('started_at'),
    endsAt: ts('ends_at'),
    remindedAt: ts('reminded_at'),
    endedAt: ts('ended_at'),
    endedHow: text('ended_how'),
  },
  (t) => [
    uniqueIndex('agency_access_open_uq').on(t.agencyId, t.vendorId).where(sql`${t.status} in ('waiting','active')`),
    index('agency_access_vendor_idx').on(t.vendorId, t.status),
    index('agency_access_agency_idx').on(t.agencyId, t.status),
    check('agency_access_status_ck', sql`${t.status} in ('waiting','active','declined','expired','withdrawn','ended')`),
    check('agency_access_asked_ck', sql`cardinality(${t.asked}) > 0 and ${t.asked} <@ array['invites','replies','widgets','reports']`),
    check('agency_access_tasks_ck', sql`${t.tasks} <@ array['invites','replies','widgets','reports']`),
    check('agency_access_active_ck', sql`${t.status} <> 'active' or (cardinality(${t.tasks}) > 0 and ${t.decidedBy} is not null and ${t.startedAt} is not null and ${t.endsAt} is not null)`),
    check('agency_access_reason_ck', sql`char_length(${t.reason}) between 20 and 300`),
  ],
);
