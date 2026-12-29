import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgSchema, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { Consent, Cycle, DeclineReason, HoldReason, LostReason, ProposalStatus, SalesPlan, Source, Stage } from './domain';

/** NaiView's own sales desk (N01 to N03). Nothing here is read by reviews, ranking, moderation or badges. */
export const sales = pgSchema('sales');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** A business we may sell a plan to. Its products are found by its website, so no listing holds anything about sales. */
export const salesLeads = sales.table(
  'leads',
  {
    id: uuid('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    company: text('company').notNull(),
    domain: text('domain').notNull(),
    stage: text('stage').notNull().$type<Stage>(),
    lostReason: text('lost_reason').$type<LostReason>(),
    ownerId: uuid('owner_id').notNull(),
    /** US cents a month. */
    valueCents: integer('value_cents').notNull(),
    next: text('next'),
    nextOn: date('next_on', { mode: 'string' }),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    /** The last thing anyone did here: contacts are deleted by it. */
    lastActivityAt: ts('last_activity_at').notNull(),
    closedAt: ts('closed_at'),
  },
  (t) => [
    check('sales_leads_stage_ck', sql`${t.stage} in ('new','contacted','demo_booked','proposal_sent','won','lost')`),
    check('sales_leads_lost_ck', sql`(${t.stage} = 'lost') = (${t.lostReason} is not null)`),
    check('sales_leads_closed_ck', sql`(${t.stage} in ('won','lost')) = (${t.closedAt} is not null)`),
    check('sales_leads_value_ck', sql`${t.valueCents} >= 0`),
    check('sales_leads_next_ck', sql`(${t.next} is null) = (${t.nextOn} is null)`),
    // Two sellers never work the same business at once.
    uniqueIndex('sales_leads_open_domain_uq').on(t.domain).where(sql`${t.stage} not in ('won','lost')`),
    index('sales_leads_activity_idx').on(t.lastActivityAt),
    index('sales_leads_closed_idx').on(t.closedAt),
  ],
);

/** A person at the business. Personal data: encrypted, held for a stated reason, and deleted by the rule in domain.ts (KEEP). */
export const salesContacts = sales.table(
  'contacts',
  {
    id: uuid('id').primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => salesLeads.id, { onDelete: 'cascade' }),
    nameEnc: text('name_enc').notNull(),
    jobEnc: text('job_enc'),
    emailEnc: text('email_enc'),
    /** The same keyed hash accounts use, so an account's copy and deletion reach it. */
    emailHash: text('email_hash'),
    phoneEnc: text('phone_enc'),
    phoneHash: text('phone_hash'),
    source: text('source').notNull().$type<Source>(),
    reason: text('reason').notNull().$type<HoldReason>(),
    /** How they agreed to hear from us on each channel. Null: they haven't. */
    emailConsent: text('email_consent').$type<Consent>(),
    phoneConsent: text('phone_consent').$type<Consent>(),
    consentAt: ts('consent_at'),
    addedBy: uuid('added_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('sales_contacts_address_ck', sql`${t.emailHash} is not null or ${t.phoneHash} is not null`),
    check('sales_contacts_pairs_ck', sql`(${t.emailEnc} is null) = (${t.emailHash} is null) and (${t.phoneEnc} is null) = (${t.phoneHash} is null)`),
    check(
      'sales_contacts_consent_ck',
      sql`(${t.emailConsent} is null or ${t.emailHash} is not null) and (${t.phoneConsent} is null or ${t.phoneHash} is not null) and (${t.consentAt} is not null) = (${t.emailConsent} is not null or ${t.phoneConsent} is not null)`,
    ),
    uniqueIndex('sales_contacts_lead_email_uq').on(t.leadId, t.emailHash),
    index('sales_contacts_email_idx').on(t.emailHash),
    index('sales_contacts_phone_idx').on(t.phoneHash),
  ],
);

/** What a seller wrote. Encrypted, as it may name people; the trust lead can read every one. */
export const salesNotes = sales.table(
  'notes',
  {
    id: uuid('id').primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => salesLeads.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').notNull(),
    bodyEnc: text('body_enc').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('sales_notes_lead_idx').on(t.leadId, t.createdAt), index('sales_notes_created_idx').on(t.createdAt)],
);

/** An offer to one business. Its price is fixed when it is asked for, and never changes after: a new offer is a new row. */
export const salesProposals = sales.table(
  'proposals',
  {
    id: uuid('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => salesLeads.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => salesContacts.id, { onDelete: 'set null' }),
    plan: text('plan').notNull().$type<SalesPlan>(),
    cycle: text('cycle').notNull().$type<Cycle>(),
    products: smallint('products').notNull(),
    discount: smallint('discount').notNull(),
    listCents: integer('list_cents').notNull(),
    priceCents: integer('price_cents').notNull(),
    status: text('status').notNull().$type<ProposalStatus>(),
    askedBy: uuid('asked_by').notNull(),
    askedAt: ts('asked_at').notNull(),
    managerBy: uuid('manager_by'),
    adminBy: uuid('admin_by'),
    refusedBy: uuid('refused_by'),
    sentBy: uuid('sent_by'),
    sentAt: ts('sent_at'),
    expiresAt: ts('expires_at'),
    answeredAt: ts('answered_at'),
    declineReason: text('decline_reason').$type<DeclineReason>(),
  },
  (t) => [
    check('sales_proposals_status_ck', sql`${t.status} in ('waiting','ready','sent','accepted','declined','refused','withdrawn','expired')`),
    check('sales_proposals_offer_ck', sql`${t.cycle} in ('monthly','yearly') and ${t.products} > 0 and ${t.priceCents} between 0 and ${t.listCents}`),
    check('sales_proposals_discount_ck', sql`${t.discount} between 0 and 30`),
    // Nobody approves their own discount, and the two approvals come from two people.
    check(
      'sales_proposals_people_ck',
      sql`(${t.managerBy} is null or ${t.managerBy} <> ${t.askedBy}) and (${t.adminBy} is null or ${t.adminBy} <> ${t.askedBy}) and (${t.adminBy} is null or ${t.managerBy} is null or ${t.adminBy} <> ${t.managerBy})`,
    ),
    check(
      'sales_proposals_approved_ck',
      sql`(${t.status} not in ('ready','sent','accepted','declined','expired') and ${t.sentAt} is null) or ((${t.discount} <= 10 or ${t.managerBy} is not null) and (${t.discount} <= 20 or ${t.adminBy} is not null))`,
    ),
    check('sales_proposals_sent_ck', sql`(${t.sentAt} is null) = (${t.expiresAt} is null) and (${t.status} not in ('sent','accepted','declined','expired') or ${t.sentAt} is not null)`),
    // One offer at a time, so a business never holds two prices.
    uniqueIndex('sales_proposals_open_uq').on(t.leadId).where(sql`${t.status} in ('waiting','ready','sent')`),
    index('sales_proposals_lead_idx').on(t.leadId),
    index('sales_proposals_contact_idx').on(t.contactId),
  ],
);

/** New monthly revenue a manager aims for, one row a month like 2026-12. */
export const salesTargets = sales.table('targets', {
  month: text('month').primaryKey(),
  cents: integer('cents').notNull(),
  setBy: uuid('set_by').notNull(),
  setAt: ts('set_at').notNull(),
});

/** Addresses we must not write to or call. Only keyed hashes, kept for good: deleting one would let sales start again. */
export const salesDoNotContact = sales.table('do_not_contact', {
  hash: text('hash').primaryKey(),
  /** Null when the person asked for it themselves. */
  addedBy: uuid('added_by'),
  createdAt: ts('created_at').notNull(),
});
