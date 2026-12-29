/** Read for the desk's Billing page (Z06). Only admins see it: people who decide reviews never see who pays (section 6). */
import { and, count, desc, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { priceOf } from './domain';
import { currentInvoice, type Invoice, invoicesOf, isCorrected } from './invoices';
import type { Refund } from './refunds';
import { detailsOf, type Payment, paymentsOf, type Sub, subOf } from './store';
import { changeReasons, invoices, ledger, paymentEvents, payments, refunds, subscriptions } from './tables';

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
    monthCents: subs.reduce((n, s) => n + (s.interval === 'year' ? Math.round(priceOf(s.plan, 'year') / 12) : priceOf(s.plan, 'month')), 0),
    refunds: [...open, ...recent],
    reasons,
    events,
    invoices: latest,
    refunded: { cents: back?.cents ?? 0, n: back?.n ?? 0 },
  };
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

export async function businessBilling(db: Db, vendorId: string) {
  const [sub, details, invoices, paid] = await Promise.all([subOf(db, vendorId), detailsOf(db, vendorId), invoicesOf(db, vendorId), paymentsOf(db, vendorId)]);
  return { sub, details, invoices, payments: paid };
}

export const canCorrect = async (db: Db, inv: Invoice): Promise<boolean> => inv.kind === 'invoice' && !(await isCorrected(db, inv.id));

/** How many businesses are on each paid plan. */
export async function planCounts(db: Db): Promise<Record<string, number>> {
  const rows = await db.select({ plan: subscriptions.plan, n: count() }).from(subscriptions).where(and(ne(subscriptions.status, 'free'))).groupBy(subscriptions.plan);
  return Object.fromEntries(rows.map((r) => [r.plan, r.n]));
}
