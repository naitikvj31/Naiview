import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import type { Breach, IncidentState, Party, Severity, Told } from './incident-domain';
import type { LegalDecision, LegalKind, LegalStatus } from './legal-domain';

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
    /** When K14 told the Grievance Officer it is due soon. Once per grievance. */
    remindedAt: ts('reminded_at'),
  },
  (t) => [
    check('grievances_status_ck', sql`${t.status} in ('open','decided')`),
    check('grievances_topic_ck', sql`${t.topic} in ('content','data','account','other')`),
    index('grievances_open_idx').on(t.dueAt).where(sql`${t.status} = 'open'`),
  ],
);

/**
 * Security problems reported from the trust center (J10). The reporter’s email is optional and encrypted; it goes 30
 * days after the report closes, and the report a year after.
 */
export const securityReports = safety.table(
  'security_reports',
  {
    id: uuid('id').primaryKey(),
    /** Shown as SEC-0001. */
    number: integer('number').generatedAlwaysAsIdentity({ startWith: 1 }).notNull().unique(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    /** The page or URL they named. Shown to staff as text, never as a link. */
    place: text('place'),
    emailEnc: text('email_enc'),
    status: text('status').notNull().default('open').$type<'open' | 'closed'>(),
    note: text('note'),
    closedBy: uuid('closed_by'),
    createdAt: ts('created_at').notNull(),
    dueAt: ts('due_at').notNull(),
    closedAt: ts('closed_at'),
  },
  (t) => [check('security_reports_status_ck', sql`${t.status} in ('open','closed')`), index('security_reports_open_idx').on(t.createdAt).where(sql`${t.status} = 'open'`)],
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

/**
 * Security incidents (X06): what happened, who does what, and the clocks it starts. Only what the team writes, no
 * member data. Deleted 3 years after closing.
 */
export const securityIncidents = safety.table(
  'security_incidents',
  {
    id: uuid('id').primaryKey(),
    /** Shown as INC-0042. */
    number: integer('number').generatedAlwaysAsIdentity({ startWith: 1 }).notNull().unique(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    impact: text('impact').notNull().default(''),
    severity: text('severity').notNull().$type<Severity>(),
    state: text('state').notNull().default('open').$type<IncidentState>(),
    breach: text('breach').notNull().$type<Breach>(),
    noticedAt: ts('noticed_at').notNull(),
    /** When a personal data breach was found: the 72-hour clocks start here. */
    breachAt: ts('breach_at'),
    told: jsonb('told').notNull().$type<Partial<Record<Party, Told>>>().default({}),
    leadId: uuid('lead_id').notNull(),
    commsId: uuid('comms_id'),
    scribeId: uuid('scribe_id'),
    containedAt: ts('contained_at'),
    closedAt: ts('closed_at'),
    review: text('review'),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('security_incidents_severity_ck', sql`${t.severity} in ('sev1','sev2','sev3','sev4')`),
    check('security_incidents_state_ck', sql`${t.state} in ('open','contained','closed')`),
    check('security_incidents_breach_ck', sql`${t.breach} in ('unknown','no','yes')`),
    index('security_incidents_closed_idx').on(t.closedAt).where(sql`${t.state} = 'closed'`),
  ],
);

/** The incident's timeline, in the order things happened. */
export const incidentSteps = safety.table(
  'incident_steps',
  {
    id: uuid('id').primaryKey(),
    incidentId: uuid('incident_id')
      .notNull()
      .references(() => securityIncidents.id, { onDelete: 'cascade' }),
    at: ts('at').notNull(),
    step: text('step').notNull(),
    detail: text('detail').notNull().default(''),
    staffId: uuid('staff_id').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('incident_steps_incident_idx').on(t.incidentId, t.at)],
);

/**
 * Legal requests (Y07): court orders, government notices and police requests, with their deadlines. What the team
 * wrote and the review numbers named, no member data. Deleted 3 years after the answer.
 */
export const legalRequests = safety.table(
  'legal_requests',
  {
    id: uuid('id').primaryKey(),
    /** Shown as LR-007. */
    number: integer('number').generatedAlwaysAsIdentity({ startWith: 1 }).notNull().unique(),
    kind: text('kind').notNull().$type<LegalKind>(),
    sender: text('sender').notNull(),
    about: text('about').notNull(),
    ask: text('ask').notNull(),
    /** Public ids of the reviews it names. */
    reviewIds: jsonb('review_ids').notNull().$type<string[]>().default([]),
    receivedAt: ts('received_at').notNull(),
    dueAt: ts('due_at').notNull(),
    status: text('status').notNull().default('open').$type<LegalStatus>(),
    decision: text('decision').$type<LegalDecision>(),
    numberChecked: boolean('number_checked').notNull().default(false),
    tell: boolean('tell').notNull().default(true),
    /** The part of the order that says not to tell the reviewer. */
    gag: text('gag').notNull().default(''),
    note: text('note').notNull().default(''),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    approvedBy: uuid('approved_by'),
    answeredAt: ts('answered_at'),
    /** Reviews taken down when it was approved. */
    removed: integer('removed').notNull().default(0),
    /** Lifting an India-only hide when the order ends: asked by one person, approved by another. */
    liftNote: text('lift_note').notNull().default(''),
    liftAskedBy: uuid('lift_asked_by'),
    liftAskedAt: ts('lift_asked_at'),
    liftedBy: uuid('lifted_by'),
    liftedAt: ts('lifted_at'),
    /** Reviews shown in India again. */
    lifted: integer('lifted').notNull().default(0),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('legal_requests_kind_ck', sql`${t.kind} in ('court','gov','police','privacy','intimate','business')`),
    check('legal_requests_status_ck', sql`${t.status} in ('open','waiting','answered')`),
    check('legal_requests_decision_ck', sql`${t.decision} in ('remove','hide_in','keep','more','share')`),
    check('legal_requests_second_ck', sql`${t.approvedBy} is null or (${t.decidedBy} is not null and ${t.approvedBy} <> ${t.decidedBy})`),
    check('legal_requests_approved_ck', sql`${t.status} <> 'answered' or coalesce(${t.decision} in ('keep','more'), false) or ${t.approvedBy} is not null`),
    check('legal_requests_lift_ck', sql`${t.liftedBy} is null or (${t.liftAskedBy} is not null and ${t.liftedBy} <> ${t.liftAskedBy})`),
    check('legal_requests_lifted_ck', sql`${t.liftedAt} is null or ${t.liftedBy} is not null`),
    index('legal_requests_open_idx').on(t.dueAt).where(sql`${t.status} <> 'answered'`),
    index('legal_requests_received_idx').on(t.receivedAt),
  ],
);
