/** The hourly job: notices before a charge, renewals, retries, the end of the grace, and what is deleted when. */
import { and, eq, inArray, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { safeError } from '../../platform/safe-error';
import { endPlan, newPayment } from './actions';
import { amountsFor, BILLING, expiryEnd, keepSince, nextEnd, priceOf, taxOf } from './domain';
import { sweepRefundNotes } from './refunds';
import { giveUp, push, pushRefund } from './settle';
import { buyerOf, detailsOf, lockSub, note, pendingOf, selling, setSub, type Sub, tell } from './store';
import { changeReasons, invoices, ledger, paymentEvents, payments, refunds, subscriptions } from './tables';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Unanswered payments and refunds asked about in one run. The rest wait an hour. */
const BATCH = 100;

const at = (d: Date | null) => d?.getTime() ?? 0;

/** One business's turn, with its row locked. Returns a payment to take once the lock is gone. */
async function step(tx: Db, deps: Deps, vendorId: string, now: Date, counts: Record<string, number>): Promise<string | null> {
  const sub = await lockSub(tx, vendorId);
  if (!sub || sub.status === 'free') return null;
  const end = sub.periodEnd!;
  const n = (k: string) => void (counts[k] = (counts[k] ?? 0) + 1);

  if (sub.status === 'past_due') {
    if (await pendingOf(tx, vendorId)) return null;
    if (now >= sub.graceEndsAt!) {
      await endPlan(tx, sub, now, 'I06');
      await note(tx, null, 'grace_ended', vendorId, { plan: sub.plan }, now);
      n('plansPaused');
      return null;
    }
    if (!sub.nextTryAt || now < sub.nextTryAt || (await payingNow(tx, vendorId, now))) return null;
    n('paymentsRetried');
    return renew(tx, deps, sub, now);
  }

  if (now >= end) {
    if (sub.nextPlan === 'free') {
      await endPlan(tx, sub, now);
      await note(tx, null, 'plan_ended', vendorId, { plan: sub.plan }, now);
      n('plansEnded');
      return null;
    }
    // An upgrade still being taken belongs to the period that just ended: it settles first.
    if (await pendingOf(tx, vendorId)) return null;
    // Charged only a full day after the owner was told, even if that makes the renewal late.
    if (at(sub.renewalTold) === end.getTime() && now.getTime() - at(sub.renewalToldAt) >= BILLING.noticeMinHours * HOUR) {
      n('renewals');
      return renew(tx, deps, sub, now);
    }
  }

  if (sub.nextPlan === 'free') return null;
  const plan = sub.nextPlan ?? sub.plan;
  const interval = sub.nextInterval ?? sub.interval!;
  const d = (await detailsOf(tx, vendorId))!;
  const amounts = amountsFor(priceOf(plan, interval), buyerOf(d), selling(deps)!.seller.gstin);
  const facts = { plan, interval, netCents: amounts.netCents, taxCents: taxOf(amounts), method: sub.methodLabel };
  const left = end.getTime() - now.getTime();
  if (left <= BILLING.noticeHours * HOUR && at(sub.renewalTold) !== end.getTime()) {
    await setSub(tx, vendorId, { renewalTold: end, renewalToldAt: now }, now);
    await tell(tx, 'I04', vendorId, { ...facts, on: new Date(Math.max(end.getTime(), now.getTime() + BILLING.noticeMinHours * HOUR)).toISOString() }, now);
    n('renewalNotices');
  } else if (sub.interval === 'year' && left <= BILLING.yearlyNoticeDays * DAY && at(sub.yearlyTold) !== end.getTime()) {
    await setSub(tx, vendorId, { yearlyTold: end }, now);
    await tell(tx, 'I15', vendorId, { ...facts, on: end.toISOString() }, now);
    n('yearlyNotices');
  }
  if (sub.methodExpires && sub.expiryTold !== sub.methodExpires && expiryEnd(sub.methodExpires).getTime() - now.getTime() <= BILLING.expiryNoticeDays * DAY) {
    await setSub(tx, vendorId, { expiryTold: sub.methodExpires }, now);
    await tell(tx, 'I10', vendorId, { plan: sub.plan, method: sub.methodLabel, on: new Date(expiryEnd(sub.methodExpires).getTime() - DAY).toISOString() }, now);
    n('expiryNotices');
  }
  return null;
}

/** The owner has a payment page open right now: taking the money ourselves too would charge them twice. */
async function payingNow(tx: Db, vendorId: string, now: Date): Promise<boolean> {
  const rows = await tx.select({ createdAt: payments.createdAt }).from(payments).where(and(eq(payments.vendorId, vendorId), eq(payments.status, 'open'), eq(payments.kind, 'renewal')));
  return rows.some((r) => now.getTime() - r.createdAt.getTime() < HOUR);
}

/** A booked change comes into force here, so the charge is already for the new plan. */
async function renew(tx: Db, deps: Deps, sub: Sub, now: Date): Promise<string> {
  const plan = sub.nextPlan ?? sub.plan;
  const interval = sub.nextInterval ?? sub.interval!;
  if (sub.nextPlan) {
    await setSub(tx, sub.vendorId, { plan, interval, nextPlan: null, nextInterval: null }, now);
    await note(tx, null, 'plan_changed', sub.vendorId, { from: sub.plan, to: plan, interval }, now);
  }
  const d = (await detailsOf(tx, sub.vendorId))!;
  return newPayment(
    tx, deps, sub.vendorId, 'pending',
    { kind: 'renewal', plan, interval, coversFrom: sub.periodEnd, coversTo: nextEnd(sub.periodEnd!, sub.anchorDay!, interval) },
    amountsFor(priceOf(plan, interval), buyerOf(d), selling(deps)!.seller.gstin), d, now,
  );
}

/** Safe to run at any time, and twice at once: every step reads its business again under the lock. */
export async function runBilling(deps: Deps): Promise<Record<string, number>> {
  const now = deps.now();
  const counts: Record<string, number> = await sweep(deps.db, now);
  // Without a payment company nothing is charged, and nobody loses a plan because of our own settings.
  if (!selling(deps)) return counts;
  let broken = 0;
  const each = async (what: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      broken++;
      deps.log('error', 'a billing step failed', { what, error: safeError(err) });
    }
  };

  // Answers that never came. Asked first, so a renewal that did go through isn't tried again below.
  const quiet = new Date(now.getTime() - 10 * 60_000);
  for (const p of await deps.db.select().from(payments).where(and(eq(payments.status, 'pending'), lt(payments.createdAt, quiet))).limit(BATCH)) {
    await each(`payment ${p.id}`, async () => {
      await push(deps, p.id, true);
      if (now.getTime() - p.createdAt.getTime() > BILLING.silentDays * DAY) await giveUp(deps, p.id);
    });
  }
  for (const r of await deps.db.select({ id: refunds.id }).from(refunds).where(and(eq(refunds.status, 'sent'), lt(refunds.sentAt, quiet))).limit(BATCH)) await each(`refund ${r.id}`, () => pushRefund(deps, r.id, true));

  const day = (n: number) => new Date(now.getTime() + n * DAY).toISOString();
  const due = await deps.db
    .select({ id: subscriptions.vendorId })
    .from(subscriptions)
    .where(
      or(
        eq(subscriptions.status, 'past_due'),
        and(eq(subscriptions.status, 'active'), sql`${subscriptions.periodEnd} <= ${day(BILLING.noticeHours / 24)}::timestamptz`),
        and(eq(subscriptions.interval, 'year'), sql`${subscriptions.periodEnd} <= ${day(BILLING.yearlyNoticeDays)}::timestamptz and ${subscriptions.yearlyTold} is distinct from ${subscriptions.periodEnd}`),
        sql`${subscriptions.methodExpires} <= ${day(BILLING.expiryNoticeDays).slice(0, 7)} and ${subscriptions.expiryTold} is distinct from ${subscriptions.methodExpires}`,
      ),
    )
    .orderBy(subscriptions.periodEnd)
    .limit(1000);
  for (const { id } of due) {
    await each(`business ${id}`, async () => {
      const pay = await deps.db.transaction((tx) => step(tx, deps, id, now, counts));
      if (pay) await push(deps, pay);
    });
  }
  if (broken) throw new Error(`${broken} billing steps failed`);
  return counts;
}

/** Tax records go 8 years after their financial year; pages never used after a year; the rest as each constant says. */
async function sweep(db: Db, now: Date): Promise<Record<string, number>> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  await db.update(payments).set({ status: 'expired', checkoutUrl: null }).where(and(eq(payments.status, 'open'), lt(payments.createdAt, new Date(now.getTime() - BILLING.checkoutHours * HOUR))));
  const unpaid = await db.delete(payments).where(and(inArray(payments.status, ['failed', 'expired']), lt(payments.createdAt, ago(BILLING.keepUnpaidDays)))).returning({ id: payments.id });
  const events = await db.delete(paymentEvents).where(lt(paymentEvents.at, ago(BILLING.keepEventDays))).returning({ id: paymentEvents.eventId });
  const reasons = await db.delete(changeReasons).where(lt(changeReasons.at, ago(BILLING.keepReasonDays))).returning({ id: changeReasons.id });
  const notes = await sweepRefundNotes(db, ago(BILLING.keepReasonDays));
  const before = keepSince(now);
  const old = await db.delete(invoices).where(lt(invoices.issuedAt, before)).returning({ id: invoices.id });
  await db.delete(ledger).where(lt(ledger.at, before));
  await db.delete(refunds).where(and(lt(refunds.createdAt, before), inArray(refunds.status, ['paid', 'declined'])));
  await db.delete(payments).where(and(eq(payments.status, 'paid'), lt(payments.settledAt, before)));
  return { unpaidPayments: unpaid.length, paymentEvents: events.length, billingNotes: reasons.length + notes, oldInvoices: old.length };
}
