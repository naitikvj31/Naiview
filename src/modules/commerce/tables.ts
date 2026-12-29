import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const commerce = pgSchema('commerce');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const LINK_PURPOSES = ['visit_website', 'pricing', 'free_trial', 'book_demo', 'contact_sales'] as const;
export type LinkPurpose = (typeof LINK_PURPOSES)[number];

/** Links out of NaiView (section 84). The URL is never in the /go/ address: only the id is. */
export const outboundLinks = commerce.table(
  'outbound_links',
  {
    id: text('id').primaryKey(),
    listingId: uuid('listing_id').notNull(),
    purpose: text('purpose').notNull().$type<LinkPurpose>(),
    country: text('country').notNull().default('ALL'),
    url: text('url').notNull(),
    campaign: text('campaign'),
    sponsored: boolean('sponsored').notNull().default(false),
    status: text('status').notNull().default('active'),
    createdBy: uuid('created_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('outbound_links_status_ck', sql`${t.status} in ('active','paused','stopped')`),
    check('outbound_links_purpose_ck', sql`${t.purpose} in ('visit_website','pricing','free_trial','book_demo','contact_sales')`),
    uniqueIndex('outbound_links_one_per_purpose_uq').on(t.listingId, t.purpose, t.country).where(sql`${t.status} <> 'stopped'`),
  ],
);

export const clicks = commerce.table(
  'clicks',
  {
    id: uuid('id').primaryKey(),
    clickId: text('click_id').unique(),
    linkId: text('link_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    fromPage: text('from_page').notNull(),
    counted: boolean('counted').notNull(),
    notCountedReason: text('not_counted_reason'),
    tracked: boolean('tracked').notNull(),
    deviceClass: text('device_class').notNull(),
    country: text('country'),
    visitorHash: text('visitor_hash'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('clicks_link_time_idx').on(t.linkId, t.createdAt), index('clicks_listing_time_idx').on(t.listingId, t.createdAt)],
);

export const CONVERSION_EVENTS = ['trial_started', 'demo_booked', 'paid'] as const;
export type ConversionEvent = (typeof CONVERSION_EVENTS)[number];

/**
 * What a business says a click led to (section 85). A click and an event count once. It holds nothing about the person:
 * only the click ID NaiView made, what happened, when, and what it was worth.
 */
export const conversions = commerce.table(
  'conversions',
  {
    id: uuid('id').primaryKey(),
    clickId: text('click_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    event: text('event').notNull().$type<ConversionEvent>(),
    valueCents: integer('value_cents'),
    occurredAt: ts('occurred_at').notNull(),
    reportedAt: ts('reported_at').notNull(),
    via: text('via').notNull().$type<'api' | 'csv'>(),
  },
  (t) => [
    check('conversions_event_ck', sql`${t.event} in ('trial_started','demo_booked','paid')`),
    check('conversions_via_ck', sql`${t.via} in ('api','csv')`),
    check('conversions_value_ck', sql`${t.valueCents} is null or ${t.valueCents} between 0 and 100000000`),
    uniqueIndex('conversions_once_uq').on(t.clickId, t.event),
    index('conversions_listing_idx').on(t.listingId, t.occurredAt),
    index('conversions_reported_idx').on(t.reportedAt),
  ],
);

/** Domains stopped for phishing or malware (section 85). Every row stops links at once, so it needs both people from the start. */
export const blockedDomains = commerce.table(
  'blocked_domains',
  {
    domain: text('domain').primaryKey(),
    reason: text('reason').notNull(),
    requestedBy: uuid('requested_by'),
    approvedBy: uuid('approved_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [check('blocked_domains_two_people_ck', sql`${t.requestedBy} is not null and ${t.approvedBy} is not null and ${t.approvedBy} <> ${t.requestedBy}`)],
);

export const LEAD_KINDS = ['demo', 'pricing'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];
export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost', 'withdrawn'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * A buyer asking a business for a demo or a pricing call (B04, section 84). The buyer's details are encrypted and
 * shared only with the business's owners and admins. Withdrawing, deleting the account, or a year passing wipes them.
 */
export const leads = commerce.table(
  'leads',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    buyerId: uuid('buyer_id'),
    kind: text('kind').notNull().$type<LeadKind>(),
    /** Name, email, company, phone, message, company size and language, as JSON; null once wiped. */
    detailsEnc: text('details_enc'),
    status: text('status').notNull().$type<LeadStatus>().default('new'),
    statusBy: uuid('status_by'),
    /** Who on the business's team has it; null means its owners and admins share it. */
    assignedTo: uuid('assigned_to'),
    followUpOn: date('follow_up_on', { mode: 'string' }),
    /** The team's private note. It is about the buyer, so it goes whenever their details go. */
    noteEnc: text('note_enc'),
    /** When a request nobody answered goes to the next person of its rule, who had it before, and which rule. */
    passAt: ts('pass_at'),
    passRule: uuid('pass_rule'),
    passedBy: uuid('passed_by').array().notNull().default(sql`'{}'::uuid[]`),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    wipedAt: ts('wiped_at'),
  },
  (t) => [
    check('leads_kind_ck', sql`${t.kind} in ('demo','pricing')`),
    check('leads_status_ck', sql`${t.status} in ('new','contacted','qualified','won','lost','withdrawn')`),
    check('leads_note_ck', sql`${t.detailsEnc} is not null or (${t.noteEnc} is null and ${t.followUpOn} is null)`),
    index('leads_assigned_idx').on(t.assignedTo).where(sql`${t.assignedTo} is not null`),
    index('leads_pass_idx').on(t.passAt).where(sql`${t.passAt} is not null`),
    index('leads_vendor_time_idx').on(t.vendorId, t.createdAt),
    index('leads_buyer_idx').on(t.buyerId, t.listingId),
    index('leads_wipe_idx').on(t.createdAt).where(sql`${t.detailsEnc} is not null`),
  ],
);

/** Listings whose business turned requests off. */
export const leadPauses = commerce.table('lead_pauses', {
  listingId: uuid('listing_id').primaryKey(),
  pausedBy: uuid('paused_by').notNull(),
  createdAt: ts('created_at').notNull(),
});

/** Who gets a new request (V02): a business's rules, checked from the top. An empty condition matches anything. */
export const leadRules = commerce.table(
  'lead_rules',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    position: integer('position').notNull(),
    size: text('size'),
    language: text('language'),
    listingId: uuid('listing_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('lead_rules_vendor_idx').on(t.vendorId, t.position)],
);

/** The people a rule sends to. The lowest last turn goes next, so a group shares the work evenly. */
export const leadRulePeople = commerce.table(
  'lead_rule_people',
  {
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => leadRules.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    position: integer('position').notNull(),
    lastTurn: integer('last_turn').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.userId] }), index('lead_rule_people_user_idx').on(t.userId)],
);

/** Opening and closing time of each weekday from Monday, in minutes from midnight; null is a day off. */
export type Week = ([open: number, close: number] | null)[];

/** When a business answers requests, and whether one left unanswered passes to the next person of its rule. */
export const leadHours = commerce.table('lead_hours', {
  vendorId: uuid('vendor_id').primaryKey(),
  zone: text('zone').notNull(),
  week: jsonb('week').notNull().$type<Week>(),
  passOn: boolean('pass_on').notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull(),
});

/** When buyers can book a demo of a product (S08). A listing without a row keeps the request form. */
export const demoHours = commerce.table(
  'demo_hours',
  {
    listingId: uuid('listing_id').primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    zone: text('zone').notNull(),
    week: jsonb('week').notNull().$type<Week>(),
    minutes: integer('minutes').notNull(),
    noticeHours: integer('notice_hours').notNull(),
    /** Days with no demos, as YYYY-MM-DD in the business's zone. */
    daysOff: jsonb('days_off').notNull().$type<string[]>(),
    updatedBy: uuid('updated_by'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [check('demo_hours_minutes_ck', sql`${t.minutes} in (15,30,45,60)`)],
);

/** Someone who answers a business's requests: their own meeting link, and the most they get in a day. */
export const demoHosts = commerce.table(
  'demo_hosts',
  {
    vendorId: uuid('vendor_id').notNull(),
    userId: uuid('user_id').notNull(),
    /** Only this person and the buyer of one of their demos ever see it. Without one, they get no demos. */
    linkEnc: text('link_enc'),
    demosADay: integer('demos_a_day').notNull(),
    /** Requests from rules in a day; null is no limit. */
    requestsADay: integer('requests_a_day'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.vendorId, t.userId] }),
    check('demo_hosts_caps_ck', sql`${t.demosADay} between 0 and 20 and (${t.requestsADay} is null or ${t.requestsADay} between 1 and 100)`),
    index('demo_hosts_user_idx').on(t.userId),
  ],
);

export const DEMO_OUTCOMES = ['held', 'no_show', 'moved', 'cancelled'] as const;
export type DemoOutcome = (typeof DEMO_OUTCOMES)[number];

/** A demo at a set time (B04, V04). Who the buyer is and what they wrote stay on the request it belongs to. */
export const demos = commerce.table(
  'demos',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    leadId: uuid('lead_id')
      .notNull()
      .unique()
      .references(() => leads.id),
    listingId: uuid('listing_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    buyerId: uuid('buyer_id'),
    hostId: uuid('host_id'),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    status: text('status').notNull().$type<'booked' | 'cancelled'>().default('booked'),
    cancelledBy: text('cancelled_by').$type<'buyer' | 'business'>(),
    /** Goes up with every change of time or status: a calendar keeps the newest, and an email about an older one isn't sent. */
    version: integer('version').notNull().default(0),
    dayRemindedAt: ts('day_reminded_at'),
    hourRemindedAt: ts('hour_reminded_at'),
    /** When the buyer was asked whether it happened. */
    askedAt: ts('asked_at'),
    outcome: text('outcome').$type<DemoOutcome>(),
    outcomeBy: uuid('outcome_by'),
    outcomeAt: ts('outcome_at'),
    buyerSays: text('buyer_says').$type<'yes' | 'no'>(),
    buyerSaidAt: ts('buyer_said_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check('demos_status_ck', sql`${t.status} in ('booked','cancelled') and (${t.status} = 'cancelled') = (${t.cancelledBy} is not null)`),
    check('demos_cancelled_by_ck', sql`${t.cancelledBy} in ('buyer','business')`),
    check('demos_outcome_ck', sql`${t.outcome} in ('held','no_show','moved','cancelled')`),
    check('demos_buyer_says_ck', sql`${t.buyerSays} in ('yes','no')`),
    check('demos_time_ck', sql`${t.endsAt} > ${t.startsAt}`),
    index('demos_host_time_idx').on(t.hostId, t.startsAt),
    index('demos_buyer_idx').on(t.buyerId),
    index('demos_booked_idx').on(t.startsAt).where(sql`${t.status} = 'booked'`),
  ],
);

/** Each quarter hour a host is taken. The key is what makes a double booking impossible, whatever the code does. */
export const demoSlots = commerce.table(
  'demo_slots',
  {
    hostId: uuid('host_id').notNull(),
    at: ts('at').notNull(),
    demoId: uuid('demo_id')
      .notNull()
      .references(() => demos.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.hostId, t.at] }),
    check('demo_slots_quarter_ck', sql`extract(epoch from ${t.at})::bigint % 900 = 0`),
    index('demo_slots_demo_idx').on(t.demoId),
    index('demo_slots_at_idx').on(t.at),
  ],
);

/** Whether a buyer shares their company's interest with businesses (V03). No row: not asked yet, which is No. */
export const interestChoices = commerce.table('interest_choices', {
  userId: uuid('user_id').primaryKey(),
  share: boolean('share').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

export const INTEREST_KINDS = ['page', 'pricing', 'compare', 'alternatives', 'shortlist'] as const;
export type InterestKind = (typeof INTEREST_KINDS)[number];

/** What people who said yes looked at: the day only, once a day for each kind of page. Gone after 30 days. */
export const interestVisits = commerce.table(
  'interest_visits',
  {
    userId: uuid('user_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    kind: text('kind').notNull().$type<InterestKind>(),
    day: date('day', { mode: 'string' }).notNull(),
    /** The company, as the domain of the work email the person proved. */
    domain: text('domain').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.listingId, t.kind, t.day] }),
    check('interest_visits_kind_ck', sql`${t.kind} in ('page','pricing','compare','alternatives','shortlist')`),
    index('interest_visits_listing_idx').on(t.listingId, t.day),
    index('interest_visits_day_idx').on(t.day),
  ],
);
