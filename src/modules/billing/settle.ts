/**
 * What the payment company's answers change. Every answer, whether from a charge, a lookup or a signed event, comes
 * through `applyEvent`: once, in any order, with the subscription locked. No network call is made while a lock is held.
 */
import { and, eq } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { PaymentEvent, SavedMethod } from '../../platform/payments';
import { safeError } from '../../platform/safe-error';
import { BILLING, nextEnd, PLANS, refundPart, REFUND_REASON, retryAt, safeLabel } from './domain';
import { creditRefund, invoicePayment } from './invoices';
import { detailsOf, lockSub, note, type Payment, selling, setSub, type Sub, subOf, tell } from './store';
import { paymentEvents, payments, refunds } from './tables';

const DAY = 86_400_000;
const PAY = /^pay_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const REFUND = /^rf_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})_(\d{1,4})$/;
export const payKey = (id: string): string => `pay_${id}`;
export const refundKey = (r: { id: string; attempt: number }): string => `rf_${r.id}_${r.attempt}`;

type Result = 'done' | 'ignored' | 'check';

/** `seen`: this event already counted. `unknown`: it isn't about anything we asked for. */
export async function applyEvent(deps: Deps, e: PaymentEvent): Promise<Result | 'seen' | 'unknown'> {
  const provider = deps.payments!.id;
  const now = deps.now();
  const pay = PAY.exec(e.key)?.[1];
  const refund = REFUND.exec(e.key);
  return deps.db.transaction(async (tx) => {
    const vendorId = pay
      ? (await tx.select({ v: payments.vendorId }).from(payments).where(eq(payments.id, pay)))[0]?.v
      : refund
        ? (await tx.select({ v: refunds.vendorId }).from(refunds).where(eq(refunds.id, refund[1]!)))[0]?.v
        : undefined;
    if (!vendorId) {
      deps.log('warn', 'payment event about nothing we know', { provider, kind: e.kind });
      return 'unknown';
    }
    const sub = await lockSub(tx, vendorId);
    // Two copies at once: the second waits here for the lock, then finds the first one's row.
    const [fresh] = await tx.insert(paymentEvents).values({ provider, eventId: e.id.slice(0, 200), kind: e.kind, key: e.key, result: 'ignored', at: now }).onConflictDoNothing().returning({ id: paymentEvents.eventId });
    if (!fresh || !sub) return 'seen';
    let result: Result = 'check';
    if (pay && (e.kind === 'paid' || e.kind === 'failed')) {
      const [p] = await tx.select().from(payments).where(eq(payments.id, pay)).for('update');
      result = e.kind === 'paid' ? await paid(deps, tx, sub, p!, e, now) : await failed(tx, sub, p!, e.reason, now);
    } else if (refund && (e.kind === 'refunded' || e.kind === 'refund_failed')) {
      result = await refundAnswer(tx, refund[1]!, Number(refund[2]), e, now);
    }
    await tx.update(paymentEvents).set({ result }).where(and(eq(paymentEvents.provider, provider), eq(paymentEvents.eventId, e.id.slice(0, 200))));
    if (result === 'check') deps.log('error', 'payment event needs a person', { provider, kind: e.kind, key: e.key });
    return result;
  });
}

async function saveMethod(deps: Deps, sub: Sub, m: SavedMethod, at: Date) {
  // An older answer arriving late must not bring back an old card.
  if (sub.methodAt && sub.methodAt > at) return {};
  return { methodToken: await deps.keys.encrypt(m.token), methodLabel: safeLabel(m.label), methodExpires: m.expires && /^\d{4}-(0[1-9]|1[0-2])$/.test(m.expires) ? m.expires : null, methodAt: at };
}

async function paid(deps: Deps, tx: Db, sub: Sub, p: Payment, e: PaymentEvent & { kind: 'paid' }, now: Date): Promise<Result> {
  if (p.status === 'paid') return 'ignored';
  // A wrong amount never turns a plan on. The payment stays open, and the desk sees the event.
  if (e.amountCents !== p.totalCents || e.currency !== 'USD') return 'check';
  const method = e.method ? await saveMethod(deps, sub, e.method, e.at) : {};
  const label = e.method ? safeLabel(e.method.label) : sub.methodLabel;

  let change: Parameters<typeof setSub>[2] | null = null;
  let covers: { coversFrom: Date | null; coversTo: Date | null } = { coversFrom: p.coversFrom, coversTo: p.coversTo };
  if (p.kind === 'method') change = sub.status === 'free' ? null : method;
  else if (p.kind === 'first' && sub.status === 'free' && (await detailsOf(tx, sub.vendorId))) {
    // No billing details means the business closed its billing after this page opened: the money goes back.
    const anchorDay = now.getUTCDate();
    covers = { coversFrom: now, coversTo: nextEnd(now, anchorDay, p.interval) };
    change = { ...method, plan: p.plan, status: 'active', interval: p.interval, periodStart: covers.coversFrom, periodEnd: covers.coversTo, anchorDay };
  } else if (p.kind === 'renewal' && sub.status !== 'free' && sub.periodEnd!.getTime() === p.coversFrom!.getTime()) {
    change = { ...method, status: 'active', periodStart: p.coversFrom, periodEnd: p.coversTo, failedAt: null, graceEndsAt: null, nextTryAt: null, tries: 0 };
  } else if (p.kind === 'upgrade' && sub.status === 'active' && sub.plan === p.fromPlan && sub.periodEnd!.getTime() === p.coversTo!.getTime()) {
    change = { ...method, plan: p.plan };
  }

  const extra = !change && p.totalCents > 0;
  const [saved] = await tx.update(payments).set({ status: 'paid', providerRef: e.paymentRef, methodLabel: label, failReason: null, settledAt: now, extra, ...covers }).where(eq(payments.id, p.id)).returning();
  if (change && Object.keys(change).length) await setSub(tx, sub.vendorId, change, now);
  if (p.totalCents === 0) {
    await note(tx, null, 'method_saved', p.vendorId, { used: !!change }, now);
    return 'done';
  }
  const inv = await invoicePayment(tx, selling(deps)!.seller, saved!, now);
  if (extra) {
    const ref = `RF-${randomId(6).toUpperCase()}`;
    await tx.insert(refunds).values({ id: uuidv7(now.getTime()), ref, vendorId: p.vendorId, paymentId: p.id, amountCents: p.totalCents, reason: 'twice', status: 'asked', createdAt: now });
    await note(tx, null, 'extra_payment', p.vendorId, { invoice: inv.number, refund: ref, cents: p.totalCents }, now);
  } else {
    await note(tx, null, 'payment_received', p.vendorId, { invoice: inv.number, kind: p.kind, plan: p.plan, cents: p.totalCents }, now);
  }
  await tell(tx, extra || p.kind === 'renewal' ? (p.buyer.gstin ? 'I03' : 'I02') : p.kind === 'upgrade' ? 'I07' : 'I01', p.vendorId, { paymentId: p.id, invoice: inv.number }, now);
  return 'done';
}

async function failed(tx: Db, sub: Sub, p: Payment, reason: string, now: Date): Promise<Result> {
  // A page at the payment company lets the payer try again, so it stays open. Paid beats failed, whichever came first.
  if (p.status === 'open') {
    await tx.update(payments).set({ failReason: reason }).where(eq(payments.id, p.id));
    return 'done';
  }
  if (p.status !== 'pending') return 'ignored';
  await tx.update(payments).set({ status: 'failed', failReason: reason, settledAt: now }).where(eq(payments.id, p.id));
  if (p.kind === 'renewal' && sub.status !== 'free' && sub.periodEnd!.getTime() === p.coversFrom!.getTime()) {
    if (sub.status === 'active') {
      const graceEndsAt = new Date(now.getTime() + BILLING.graceDays * DAY);
      await setSub(tx, sub.vendorId, { status: 'past_due', failedAt: now, graceEndsAt, nextTryAt: retryAt(now, 0), tries: 0 }, now);
      await tell(tx, 'I05', sub.vendorId, { paymentId: p.id, reason, due: graceEndsAt.toISOString() }, now);
    } else {
      await setSub(tx, sub.vendorId, { tries: sub.tries + 1, nextTryAt: retryAt(sub.failedAt!, sub.tries + 1) }, now);
    }
  }
  await note(tx, null, 'payment_failed', p.vendorId, { kind: p.kind, plan: p.plan, cents: p.totalCents, reason }, now);
  return 'done';
}

async function refundAnswer(tx: Db, id: string, attempt: number, e: PaymentEvent & { kind: 'refunded' | 'refund_failed' }, now: Date): Promise<Result> {
  const [found] = await tx.select({ paymentId: refunds.paymentId }).from(refunds).where(eq(refunds.id, id));
  const [p] = await tx.select().from(payments).where(eq(payments.id, found!.paymentId)).for('update');
  const [r] = await tx.select().from(refunds).where(eq(refunds.id, id)).for('update');
  if (!r || !p) return 'check';
  if (r.status === 'paid') return e.kind === 'refunded' && attempt === r.attempt ? 'ignored' : 'check';
  // Money that left for a try we had given up on: a person must look before trying again.
  if (r.status !== 'sent' || attempt !== r.attempt) return e.kind === 'refunded' ? 'check' : 'ignored';
  if (e.kind === 'refund_failed') {
    await tx.update(refunds).set({ status: 'asked', attempt: r.attempt + 1, failedAt: now, sentAt: null, decidedBy: null, decidedAt: null, secondBy: null, secondAt: null, beforeCents: 0 }).where(eq(refunds.id, id));
    await tx.update(payments).set({ refundedCents: p.refundedCents - r.amountCents }).where(eq(payments.id, p.id));
    await note(tx, null, 'refund_failed', r.vendorId, { refund: r.ref, cents: r.amountCents }, now);
    return 'done';
  }
  if (e.amountCents !== r.amountCents || e.currency !== 'USD') return 'check';
  const cn = await creditRefund(tx, { id: r.id, vendorId: r.vendorId, paymentId: r.paymentId, why: REFUND_REASON[r.reason] }, refundPart(p, r.beforeCents, r.amountCents), now);
  await tx.update(refunds).set({ status: 'paid', paidAt: now, providerRef: e.refundRef }).where(eq(refunds.id, id));
  await tell(tx, 'I11', r.vendorId, { cents: r.amountCents, method: p.methodLabel, reason: r.reason, note: cn.number }, now);
  await note(tx, null, 'refund_paid', r.vendorId, { refund: r.ref, creditNote: cn.number, cents: r.amountCents }, now);
  return 'done';
}

// ---- Asking the payment company ---------------------------------------------------------------------------

/** Takes a pending payment from the saved card. An error leaves it pending, and the hourly job asks again with the same key. */
export async function push(deps: Deps, paymentId: string, again = false): Promise<void> {
  const [p] = await deps.db.select().from(payments).where(eq(payments.id, paymentId));
  if (p?.status !== 'pending') return;
  const s = await subOf(deps.db, p.vendorId);
  try {
    const known = again ? await deps.payments!.find(payKey(p.id)) : null;
    const answer = known ?? (s?.methodToken ? await deps.payments!.charge({ key: payKey(p.id), token: await deps.keys.decrypt(s.methodToken), amountCents: p.totalCents, description: `NaiView ${PLANS[p.plan].name}` }) : null);
    if (answer) await applyEvent(deps, answer);
  } catch (err) {
    deps.log('error', 'charging failed', { payment: p.id, error: safeError(err) });
  }
}

export async function pushRefund(deps: Deps, refundId: string, again = false): Promise<void> {
  const [row] = await deps.db.select({ r: refunds, ref: payments.providerRef }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(eq(refunds.id, refundId));
  if (row?.r.status !== 'sent' || !row.ref) return;
  try {
    const known = again ? await deps.payments!.find(refundKey(row.r)) : null;
    const answer = known ?? (await deps.payments!.refund({ key: refundKey(row.r), paymentRef: row.ref, amountCents: row.r.amountCents }));
    if (answer) await applyEvent(deps, answer);
  } catch (err) {
    deps.log('error', 'refunding failed', { refund: row.r.ref, error: safeError(err) });
  }
}

/** The payment company never answered. A late "paid" still counts, or is refunded if nothing is owed by then. */
export async function giveUp(deps: Deps, paymentId: string): Promise<void> {
  const now = deps.now();
  const [at] = await deps.db.select({ v: payments.vendorId }).from(payments).where(eq(payments.id, paymentId));
  if (!at) return;
  await deps.db.transaction(async (tx) => {
    const sub = await lockSub(tx, at.v);
    const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
    if (sub && p) await failed(tx, sub, p, 'no_answer', now);
  });
}
