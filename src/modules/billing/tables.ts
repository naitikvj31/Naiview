import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** Plans, payments, invoices and refunds. One PostgreSQL schema per module (section 13). Every amount is in whole US cents. */
export const billing = pgSchema('billing');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const PLAN_IDS = ['free', 'starter', 'growth', 'scale'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export type PaidPlan = Exclude<PlanId, 'free'>;
export type Interval = 'month' | 'year';

/** Who an invoice is for, as it was when the money was asked for. */
export interface Buyer {
  legalName: string;
  address: string;
  /** ISO code. */
  country: string;
  /** GST state code, in India only. */
  state: string | null;
  gstin: string | null;
}

/** The words of an invoice, kept as they were issued. Its amounts are columns. */
export interface InvoiceDoc {
  seller: { legalName: string; address: string; gstin: string; sac: string | null; lut: string | null };
  buyer: Buyer;
  line: string;
  from: string | null;
  to: string | null;
  /** A credit note says which invoice it reduces, and why. */
  against?: string;
  why?: string;
}

/**
 * One row per business that ever started to buy a plan; no row means Free. Every change locks it first. A business on
 * Free keeps the row, with nothing in it that could be charged.
 */
export const subscriptions = billing.table(
  'subscriptions',
  {
    vendorId: uuid('vendor_id').primaryKey(),
    plan: text('plan').notNull().default('free').$type<PlanId>(),
    status: text('status').notNull().default('free').$type<'free' | 'active' | 'past_due'>(),
    interval: text('interval').$type<Interval>(),
    periodStart: ts('period_start'),
    periodEnd: ts('period_end'),
    /** The day of the month it renews on, so one bought on the 31st goes back to the 31st after February. */
    anchorDay: integer('anchor_day'),
    /** A change booked for the period's end: a lower plan, the other billing period, or Free to stop. */
    nextPlan: text('next_plan').$type<PlanId>(),
    nextInterval: text('next_interval').$type<Interval>(),
    /** A renewal that failed: since when, when paid tools stop, and when the next try is. */
    failedAt: ts('failed_at'),
    graceEndsAt: ts('grace_ends_at'),
    nextTryAt: ts('next_try_at'),
    tries: integer('tries').notNull().default(0),
    /** The payment company's token, encrypted, and a label such as "Card ending 4242". Never a card number or UPI ID. */
    methodToken: text('method_token'),
    methodLabel: text('method_label'),
    methodExpires: text('method_expires'),
    methodAt: ts('method_at'),
    /** Which renewal and which expiry the owner was already told about. */
    renewalTold: ts('renewal_told'),
    renewalToldAt: ts('renewal_told_at'),
    yearlyTold: ts('yearly_told'),
    expiryTold: text('expiry_told'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check('subscriptions_plan_ck', sql`${t.plan} in ('free','starter','growth','scale')`),
    check('subscriptions_interval_ck', sql`${t.interval} in ('month','year') and ${t.nextInterval} in ('month','year')`),
    check('subscriptions_next_ck', sql`${t.nextPlan} in ('free','starter','growth','scale') and (${t.nextInterval} is null) = (${t.nextPlan} is null or ${t.nextPlan} = 'free')`),
    check(
      'subscriptions_status_ck',
      sql`case ${t.status}
        when 'free' then ${t.plan} = 'free' and ${t.interval} is null and ${t.periodEnd} is null and ${t.nextPlan} is null and ${t.methodToken} is null and ${t.graceEndsAt} is null
        when 'active' then ${t.plan} <> 'free' and ${t.interval} is not null and ${t.periodStart} is not null and ${t.periodEnd} is not null and ${t.periodStart} < ${t.periodEnd} and ${t.anchorDay} is not null and ${t.anchorDay} between 1 and 31 and ${t.graceEndsAt} is null
        when 'past_due' then ${t.plan} <> 'free' and ${t.interval} is not null and ${t.periodEnd} is not null and ${t.failedAt} is not null and ${t.graceEndsAt} is not null and ${t.failedAt} < ${t.graceEndsAt} and ${t.nextPlan} is null
        else false end`,
    ),
    index('subscriptions_due_idx').on(t.periodEnd).where(sql`${t.status} <> 'free'`),
  ],
);

/** What goes on the invoices, and where they are sent. The email is encrypted. */
export const billingDetails = billing.table('billing_details', {
  vendorId: uuid('vendor_id').primaryKey(),
  legalName: text('legal_name').notNull(),
  address: text('address').notNull(),
  country: text('country').notNull(),
  state: text('state'),
  gstin: text('gstin'),
  emailEnc: text('email_enc').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/**
 * Money asked for. `open`: a page at the payment company the owner may still use. `pending`: a charge to the saved way to
 * pay, waiting for its answer. The amounts and the buyer are fixed when it is made, so the invoice matches the charge.
 */
export const payments = billing.table(
  'payments',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    kind: text('kind').notNull().$type<'first' | 'renewal' | 'upgrade' | 'method'>(),
    status: text('status').notNull().$type<'open' | 'pending' | 'paid' | 'failed' | 'expired'>(),
    plan: text('plan').notNull().$type<PlanId>(),
    interval: text('interval').notNull().$type<Interval>(),
    fromPlan: text('from_plan').$type<PlanId>(),
    coversFrom: ts('covers_from'),
    coversTo: ts('covers_to'),
    daysLeft: integer('days_left'),
    netCents: integer('net_cents').notNull(),
    cgstCents: integer('cgst_cents').notNull(),
    sgstCents: integer('sgst_cents').notNull(),
    igstCents: integer('igst_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    /** Refunds approved, sent or paid. Counted when a refund is approved, so two can't share the same money. */
    refundedCents: integer('refunded_cents').notNull().default(0),
    buyer: jsonb('buyer').notNull().$type<Buyer>(),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref'),
    checkoutUrl: text('checkout_url'),
    methodLabel: text('method_label'),
    failReason: text('fail_reason'),
    /** Paid, but nothing was owed: a second payment for the same days. It is refunded, never kept. */
    extra: boolean('extra').notNull().default(false),
    createdAt: ts('created_at').notNull(),
    settledAt: ts('settled_at'),
  },
  (t) => [
    check('payments_kind_ck', sql`${t.kind} in ('first','renewal','upgrade','method') and (${t.kind} <> 'method' or ${t.totalCents} = 0)`),
    check('payments_status_ck', sql`${t.status} in ('open','pending','paid','failed','expired') and (${t.status} <> 'paid' or (${t.settledAt} is not null and ${t.providerRef} is not null))`),
    check(
      'payments_sum_ck',
      sql`${t.totalCents} = ${t.netCents} + ${t.cgstCents} + ${t.sgstCents} + ${t.igstCents} and least(${t.netCents}, ${t.cgstCents}, ${t.igstCents}) >= 0 and ${t.cgstCents} = ${t.sgstCents} and (${t.cgstCents} = 0 or ${t.igstCents} = 0)`,
    ),
    check('payments_refunded_ck', sql`${t.refundedCents} between 0 and ${t.totalCents}`),
    // One charge at a time, and one payment per billing period.
    uniqueIndex('payments_pending_uq').on(t.vendorId).where(sql`${t.status} = 'pending'`),
    uniqueIndex('payments_period_uq').on(t.vendorId, t.coversFrom).where(sql`${t.kind} = 'renewal' and ${t.status} = 'paid' and not ${t.extra}`),
    index('payments_vendor_idx').on(t.vendorId, t.createdAt),
    index('payments_waiting_idx').on(t.createdAt).where(sql`${t.status} in ('open','pending')`),
  ],
);

/** The last number used in each series. Taken inside the invoice's own transaction, so a number is never skipped or used twice. */
export const counters = billing.table('counters', { series: text('series').primaryKey(), last: integer('last').notNull() });

/** Tax invoices and credit notes. A trigger refuses any change, and any deletion before the law allows it. */
export const invoices = billing.table(
  'invoices',
  {
    id: uuid('id').primaryKey(),
    number: text('number').notNull().unique(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    kind: text('kind').notNull().$type<'invoice' | 'credit_note'>(),
    vendorId: uuid('vendor_id').notNull(),
    paymentId: uuid('payment_id').notNull(),
    /** A credit note's invoice, and the refund it was issued for, if any. */
    againstId: uuid('against_id'),
    refundId: uuid('refund_id'),
    doc: jsonb('doc').notNull().$type<InvoiceDoc>(),
    netCents: integer('net_cents').notNull(),
    cgstCents: integer('cgst_cents').notNull(),
    sgstCents: integer('sgst_cents').notNull(),
    igstCents: integer('igst_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    /** Rupees for a US dollar times 10,000, its day, and the total in paise. Null when no rate was set. */
    rateE4: integer('rate_e4'),
    rateDay: text('rate_day'),
    totalPaise: integer('total_paise'),
    issuedAt: ts('issued_at').notNull(),
  },
  (t) => [
    uniqueIndex('invoices_seq_uq').on(t.series, t.seq),
    uniqueIndex('invoices_refund_uq').on(t.refundId),
    check('invoices_kind_ck', sql`${t.kind} in ('invoice','credit_note') and (${t.kind} = 'credit_note') = (${t.againstId} is not null) and (${t.refundId} is null or ${t.kind} = 'credit_note')`),
    check('invoices_sum_ck', sql`${t.totalCents} > 0 and ${t.totalCents} = ${t.netCents} + ${t.cgstCents} + ${t.sgstCents} + ${t.igstCents} and ${t.cgstCents} = ${t.sgstCents}`),
    index('invoices_vendor_idx').on(t.vendorId, t.issuedAt),
    index('invoices_payment_idx').on(t.paymentId),
  ],
);

/** Every movement of money, in order: a payment adds, a refund takes away. A trigger refuses changes, as for invoices. */
export const ledger = billing.table(
  'ledger',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    kind: text('kind').notNull().$type<'payment' | 'refund'>(),
    paymentId: uuid('payment_id').notNull(),
    refundId: uuid('refund_id'),
    netCents: integer('net_cents').notNull(),
    taxCents: integer('tax_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [
    check('ledger_sum_ck', sql`${t.totalCents} = ${t.netCents} + ${t.taxCents}`),
    check('ledger_kind_ck', sql`(${t.kind} = 'payment' and ${t.totalCents} > 0 and ${t.refundId} is null) or (${t.kind} = 'refund' and ${t.totalCents} < 0 and ${t.refundId} is not null)`),
    uniqueIndex('ledger_payment_uq').on(t.paymentId).where(sql`${t.kind} = 'payment'`),
    uniqueIndex('ledger_refund_uq').on(t.refundId),
  ],
);

/**
 * A refund, from the ask to the money going back. Every one needs a person; once a payment's refunds pass $500 together,
 * it needs two different people. `before_cents` is what was already refunded, so splitting a refund doesn't avoid that.
 */
export const refunds = billing.table(
  'refunds',
  {
    id: uuid('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    vendorId: uuid('vendor_id').notNull(),
    paymentId: uuid('payment_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    beforeCents: integer('before_cents').notNull().default(0),
    reason: text('reason').notNull().$type<'twice' | 'after_cancel' | 'other'>(),
    note: text('note'),
    /** The owner who asked, until they delete their account. Null when NaiView opened it for a double payment. */
    askedBy: uuid('asked_by'),
    status: text('status').notNull().$type<'asked' | 'waiting' | 'sent' | 'paid' | 'declined'>(),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    secondBy: uuid('second_by'),
    secondAt: ts('second_at'),
    /** Why it was declined, in words the owner reads. */
    answer: text('answer'),
    /** Which try at the payment company. A failed one comes back to the desk. */
    attempt: integer('attempt').notNull().default(1),
    failedAt: ts('failed_at'),
    sentAt: ts('sent_at'),
    paidAt: ts('paid_at'),
    providerRef: text('provider_ref'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('refunds_status_ck', sql`${t.status} in ('asked','waiting','sent','paid','declined') and ${t.reason} in ('twice','after_cancel','other')`),
    check('refunds_amount_ck', sql`${t.amountCents} > 0 and ${t.beforeCents} >= 0`),
    check('refunds_decided_ck', sql`${t.status} = 'asked' or (${t.decidedBy} is not null and ${t.decidedAt} is not null)`),
    // Section 41: over $500 needs a second person. The first name must be there too, or a null would pass the test.
    check('refunds_two_people_ck', sql`${t.status} not in ('sent','paid') or ${t.amountCents} + ${t.beforeCents} <= 50000 or (${t.decidedBy} is not null and ${t.secondBy} is not null and ${t.secondBy} <> ${t.decidedBy})`),
    uniqueIndex('refunds_open_uq').on(t.paymentId).where(sql`${t.status} in ('asked','waiting','sent')`),
    index('refunds_vendor_idx').on(t.vendorId, t.createdAt),
  ],
);

/** Events from the payment company, so each one counts once. No body is kept. */
export const paymentEvents = billing.table(
  'payment_events',
  {
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    /** `check`: the amount or the request didn't match ours, so a person looks. */
    result: text('result').notNull().$type<'done' | 'ignored' | 'check'>(),
    at: ts('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventId] }), index('payment_events_at_idx').on(t.at)],
);

/** Why businesses move down or stop, for NaiView to learn from. Deleted after a year. */
export const changeReasons = billing.table(
  'change_reasons',
  {
    id: uuid('id').primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    fromPlan: text('from_plan').notNull().$type<PlanId>(),
    toPlan: text('to_plan').notNull().$type<PlanId>(),
    reason: text('reason').notNull(),
    note: text('note'),
    at: ts('at').notNull(),
  },
  (t) => [index('change_reasons_at_idx').on(t.at)],
);

/** The RBI reference rate for a day, entered by the desk: rupees for a US dollar times 10,000. */
export const inrRates = billing.table(
  'inr_rates',
  { day: text('day').primaryKey(), rateE4: integer('rate_e4').notNull(), setBy: uuid('set_by').notNull(), setAt: ts('set_at').notNull() },
  (t) => [check('inr_rates_range_ck', sql`${t.rateE4} between 100000 and 9999999`)],
);
