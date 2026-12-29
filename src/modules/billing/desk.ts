/** Read for the desk's Billing page (Z06). Only admins see it: people who decide reviews never see who pays (section 6). */
import { and, count, desc, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { priceOf } from './domain';
import { currentInvoice, type Invoice, isCorrected } from './invoices';
import type { Refund } from './refunds';
import type { Payment, Sub } from './store';
import { billingDetails, changeReasons, type Interval, invoices, ledger, paymentEvents, payments, type PlanId, refunds, subscriptions } from './tables';

export interface DeskBilling {
  subs: Sub[];
  failed: Sub[];
  /** Each plan's price for a month, yearly ones spread over 12. */
  monthCents: number;
  refunds: Refund[];
  reasons: (typeof changeReasons.$inferSelect)[];
  events: (typeof paymentEvents.$inferSelect)[];
  invoices: Invoice[];
  /** Refunds paid since the month began, UTC. */
  refunded: { cents: number; n: number };
}

export async function deskBilling(db: Db, now: Date): Promise<DeskBilling> {
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [subs, open, recent, reasons, events, latest, [back]] = await Promise.all([
    db.select().from(subscriptions).where(ne(subscriptions.status, 'free')).orderBy(subscriptions.periodEnd).limit(500),
    db.select().from(refunds).where(inArray(refunds.status, ['asked', 'waiting', 'sent'])).orderBy(refunds.createdAt).limit(100),
    db.select().from(refunds).where(inArray(refunds.status, ['paid', 'declined'])).orderBy(desc(refunds.createdAt)).limit(20),
    db.select().from(changeReasons).orderBy(desc(changeReasons.at)).limit(20),
    db.select().from(paymentEvents).where(eq(paymentEvents.result, 'check')).orderBy(desc(paymentEvents.at)).limit(20),
    db.select().from(invoices).orderBy(desc(invoices.issuedAt), desc(invoices.seq)).limit(20),
    db.select({ cents: sql<number>`coalesce(-sum(${ledger.totalCents}), 0)::int`, n: sql<number>`count(*)::int` }).from(ledger).where(and(eq(ledger.kind, 'refund'), gte(ledger.at, month))),
  ]);
  return {
    subs,
    failed: subs.filter((s) => s.status === 'past_due'),
    monthCents: subs.reduce((n, s) => n + monthlyCents(s), 0),
    refunds: [...open, ...recent],
    reasons,
    events,
    invoices: latest,
    refunded: { cents: back?.cents ?? 0, n: back?.n ?? 0 },
  };
}

/** A plan's price for one month: a yearly one spread over 12. */
const monthlyCents = (s: Pick<Sub, 'plan' | 'interval'>): number => (s.plan === 'free' || !s.interval ? 0 : s.interval === 'year' ? Math.round(priceOf(s.plan, 'year') / 12) : priceOf(s.plan, 'month'));

/** Paid plans now, priced for a month, before GST, for the admin home (Z01). */
export async function monthlyRevenue(db: Db): Promise<{ cents: number; paying: number }> {
  const rows = await db.select({ plan: subscriptions.plan, interval: subscriptions.interval, n: count() }).from(subscriptions).where(ne(subscriptions.status, 'free')).groupBy(subscriptions.plan, subscriptions.interval);
  return { cents: rows.reduce((t, r) => t + monthlyCents(r) * r.n, 0), paying: rows.reduce((t, r) => t + r.n, 0) };
}

/** What Businesses and plans (A07) shows of a plan: never the saved way to pay. */
export interface PlanLine {
  vendorId: string;
  plan: PlanId;
  interval: Interval | null;
  status: Sub['status'];
  periodEnd: Date | null;
  nextPlan: PlanId | null;
  nextInterval: Interval | null;
  failedAt: Date | null;
  graceEndsAt: Date | null;
  monthCents: number;
}

const lineOf = (s: Sub): PlanLine => ({
  vendorId: s.vendorId,
  plan: s.plan,
  interval: s.interval,
  status: s.status,
  periodEnd: s.periodEnd,
  nextPlan: s.nextPlan,
  nextInterval: s.nextInterval,
  failedAt: s.failedAt,
  graceEndsAt: s.graceEndsAt,
  monthCents: monthlyCents(s),
});

/** The businesses asked for, or, with none asked, every paying one, soonest renewal first. No row means Free. */
export async function planLines(db: Db, vendorIds?: string[]): Promise<PlanLine[]> {
  if (vendorIds && !vendorIds.length) return [];
  const rows = vendorIds
    ? await db.select().from(subscriptions).where(inArray(subscriptions.vendorId, vendorIds))
    : await db.select().from(subscriptions).where(ne(subscriptions.status, 'free')).orderBy(subscriptions.periodEnd).limit(200);
  return rows.map(lineOf);
}

export interface Account {
  line: PlanLine | null;
  details: { legalName: string; gstin: string | null; country: string } | null;
  /** Paid since 1 January (UTC), refunds taken off, before GST. */
  paidCents: number;
}

export async function accountOf(db: Db, vendorId: string, now: Date): Promise<Account> {
  const year = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const [[sub], [details], [paid]] = await Promise.all([
    db.select().from(subscriptions).where(eq(subscriptions.vendorId, vendorId)),
    db.select({ legalName: billingDetails.legalName, gstin: billingDetails.gstin, country: billingDetails.country }).from(billingDetails).where(eq(billingDetails.vendorId, vendorId)),
    db.select({ cents: sql<number>`coalesce(sum(${ledger.netCents}), 0)::int` }).from(ledger).where(and(eq(ledger.vendorId, vendorId), gte(ledger.at, year))),
  ]);
  return { line: sub ? lineOf(sub) : null, details: details ?? null, paidCents: paid?.cents ?? 0 };
}

/** A business's newest invoices and credit notes, for the people who see Billing in USD. */
export async function invoicesOf(db: Db, vendorId: string, limit = 5): Promise<Invoice[]> {
  return db.select().from(invoices).where(eq(invoices.vendorId, vendorId)).orderBy(desc(invoices.issuedAt), desc(invoices.seq)).limit(limit);
}

export interface RefundCase {
  r: Refund;
  p: Payment;
  invoice: Invoice | null;
}

export async function refundCase(db: Db, ref: string): Promise<RefundCase | null> {
  const [row] = await db.select({ r: refunds, p: payments }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(eq(refunds.ref, ref));
  return row ? { ...row, invoice: await currentInvoice(db, row.p.id) } : null;
}

export const canCorrect = async (db: Db, inv: Invoice): Promise<boolean> => inv.kind === 'invoice' && !(await isCorrected(db, inv.id));
