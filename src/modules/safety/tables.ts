import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import type { Breach, IncidentState, Party, Severity, Told } from './incident-domain';
import type { CopyPart, EvidenceType, LegalDecision, LegalKind, LegalStatus } from './legal-domain';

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
 * Legal requests (Y07): court orders, government notices, police requests and copyright notices, with their deadlines.
 * What the team wrote and the review numbers named; what reviewers and claimants sent lives in the tables below.
 * Deleted 3 years after the case ends.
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
    /** A business's claim, summed up for the writers of the reviews it names (L02), and who asked them. */
    claim: text('claim').notNull().default(''),
    claimAskedBy: uuid('claim_asked_by'),
    claimAskedAt: ts('claim_asked_at'),
    /** When nothing more is expected. A counter-notice opens a copyright case again until it is settled. */
    endedAt: ts('ended_at'),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('legal_requests_kind_ck', sql`${t.kind} in ('court','gov','police','privacy','intimate','business','copyright')`),
    check('legal_requests_status_ck', sql`${t.status} in ('open','waiting','answered')`),
    check('legal_requests_decision_ck', sql`${t.decision} in ('remove','hide_in','keep','more','share')`),
    check('legal_requests_second_ck', sql`${t.approvedBy} is null or (${t.decidedBy} is not null and ${t.approvedBy} <> ${t.decidedBy})`),
    check('legal_requests_approved_ck', sql`${t.status} <> 'answered' or coalesce(${t.decision} in ('keep','more'), false) or ${t.approvedBy} is not null`),
    check('legal_requests_lift_ck', sql`${t.liftedBy} is null or (${t.liftAskedBy} is not null and ${t.liftedBy} <> ${t.liftAskedBy})`),
    check('legal_requests_lifted_ck', sql`${t.liftedAt} is null or ${t.liftedBy} is not null`),
    index('legal_requests_active_idx').on(t.dueAt).where(sql`${t.endedAt} is null`),
    index('legal_requests_received_idx').on(t.receivedAt),
  ],
);

/**
 * Each named review's writer answering a business's claim that it is false (L02), within 7 days. Only the legal desk
 * reads the answers. The evidence file is sealed with its own key, kept in the row, and deleted when the request is answered.
 */
export const legalAnswers = safety.table(
  'legal_answers',
  {
    id: uuid('id').primaryKey(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => legalRequests.id, { onDelete: 'cascade' }),
    /** Public id of the review. */
    reviewId: text('review_id').notNull(),
    dueAt: ts('due_at').notNull(),
    body: text('body'),
    answeredAt: ts('answered_at'),
    fileKey: text('file_key'),
    fileBox: text('file_box'),
    fileType: text('file_type').$type<EvidenceType>(),
    fileSize: integer('file_size'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('legal_answers_one_uq').on(t.requestId, t.reviewId),
    index('legal_answers_review_idx').on(t.reviewId, t.createdAt),
    check('legal_answers_type_ck', sql`${t.fileType} in ('application/pdf','image/png','image/jpeg')`),
  ],
);

/**
 * A copyright notice (L03, L04): the one part of one review that a claimant says copies their material. Approved, the
 * part reads “Removed after a copyright notice.” and the original stays here encrypted, for the record and to put back.
 * The claimant's email is encrypted, and deleted a year after the case ends.
 */
export const copyrightNotices = safety.table(
  'copyright_notices',
  {
    requestId: uuid('request_id')
      .primaryKey()
      .references(() => legalRequests.id, { onDelete: 'cascade' }),
    /** Public id of the review. */
    reviewId: text('review_id').notNull(),
    part: text('part').notNull().$type<CopyPart>(),
    claimant: text('claimant').notNull(),
    claimantEmailEnc: text('claimant_email_enc'),
    /** What the claimant says, as they wrote it. */
    words: text('words').notNull(),
    originalEnc: text('original_enc'),
    removedAt: ts('removed_at'),
    /** The reviewer's counter-notice: the material is theirs, or they may use it. */
    counter: text('counter').notNull().default(''),
    counterAt: ts('counter_at'),
    /** Until when the claimant can tell us about a court case. */
    replyBy: ts('reply_by'),
    court: text('court').notNull().default(''),
    courtBy: uuid('court_by'),
    courtAt: ts('court_at'),
    restoredBy: uuid('restored_by'),
    restoredAt: ts('restored_at'),
    /** False when nothing was put back: the review is gone, or another notice holds the part down. */
    restored: boolean('restored').notNull().default(false),
    /** The case ended while another notice on the same part kept it down. */
    held: boolean('held').notNull().default(false),
  },
  (t) => [index('copyright_notices_review_idx').on(t.reviewId), check('copyright_notices_part_ck', sql`${t.part} in ('title','likes','dislikes','problem')`)],
);
