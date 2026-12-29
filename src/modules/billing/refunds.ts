/** Refunds: the owner's ask, the desk's decision, and a second person once a payment's refunds pass $500 (section 41). */
import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { hitLimit } from '../../platform/store';
import { BILLING, money, type RefundReason } from './domain';
import type { Refused } from './actions';
import { currentInvoice } from './invoices';
import { pushRefund } from './settle';
import { lockSub, note, type Payment, selling, tell } from './store';
import { payments, refunds } from './tables';

export type Refund = typeof refunds.$inferSelect;
const DAY = 86_400_000;
const refused = (message: string): Refused => ({ kind: 'refused', message });

/** Within 60 days of the charge. An older one goes through support, where a person looks. */
export const refundable = (p: Payment, now: Date): boolean => p.status === 'paid' && p.totalCents > p.refundedCents && now.getTime() - p.settledAt!.getTime() <= BILLING.refundDays * DAY;

export async function askRefund(deps: Deps, userId: string, vendorId: string, paymentId: string, reason: RefundReason, text: string | null): Promise<{ kind: 'asked'; ref: string } | Refused> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `billing-refund:${vendorId}`, BILLING.changesPerDay, 86_400, now)).ok) return refused('You’ve asked many times today. Try again tomorrow.');
  return deps.db.transaction(async (tx) => {
    await lockSub(tx, vendorId);
    const [p] = await tx.select().from(payments).where(and(eq(payments.id, paymentId), eq(payments.vendorId, vendorId))).for('update');
    if (!p || !refundable(p, now)) return refused('This payment can’t be refunded here any more. Contact support.');
    const [open] = await tx.select({ ref: refunds.ref }).from(refunds).where(and(eq(refunds.paymentId, paymentId), inArray(refunds.status, ['asked', 'waiting', 'sent'])));
    if (open) return refused(`You already asked for this one: ${open.ref}.`);
    const ref = `RF-${randomId(6).toUpperCase()}`;
    await tx.insert(refunds).values({ id: uuidv7(now.getTime()), ref, vendorId, paymentId, amountCents: p.totalCents - p.refundedCents, reason, note: text, askedBy: userId, status: 'asked', createdAt: now });
    await note(tx, { id: userId, kind: 'user' }, 'refund_asked', vendorId, { refund: ref, reason }, now);
    return { kind: 'asked', ref };
  });
}

export type Decision = 'sent' | 'waiting' | 'same' | 'gone' | 'closed' | 'declined' | 'back' | { error: string };

/** Sub, payment, refund: the order every change locks them in. */
async function locked(tx: Db, ref: string): Promise<{ r: Refund; p: Payment } | null> {
  const [found] = await tx.select().from(refunds).where(eq(refunds.ref, ref));
  if (!found) return null;
  await lockSub(tx, found.vendorId);
  const [p] = await tx.select().from(payments).where(eq(payments.id, found.paymentId)).for('update');
  const [r] = await tx.select().from(refunds).where(eq(refunds.id, found.id)).for('update');
  return r && p ? { r, p } : null;
}

async function send(tx: Db, r: Refund, p: Payment, amountCents: number, set: Partial<Refund>, now: Date): Promise<void> {
  await tx.update(payments).set({ refundedCents: p.refundedCents + amountCents }).where(eq(payments.id, p.id));
  await tx.update(refunds).set({ ...set, status: 'sent', amountCents, beforeCents: p.refundedCents, sentAt: now, failedAt: null }).where(eq(refunds.id, r.id));
}

/** The first person. Up to $500 for the payment in all, their yes is enough; above it, someone else must agree. */
export async function approveRefund(deps: Deps, staffId: string, ref: string, amountCents: number): Promise<Decision> {
  if (!selling(deps)) return 'closed';
  const now = deps.now();
  let id = '';
  const done = await deps.db.transaction(async (tx): Promise<Decision> => {
    const l = await locked(tx, ref);
    if (l?.r.status !== 'asked') return 'gone';
    const { r, p } = l;
    const left = p.totalCents - p.refundedCents;
    if (amountCents < 1 || amountCents > left) return { error: `Enter an amount up to ${money(left)}, what is left of this payment.` };
    id = r.id;
    const by = { decidedBy: staffId, decidedAt: now };
    const alone = p.refundedCents + amountCents <= BILLING.aloneCents;
    if (alone) await send(tx, r, p, amountCents, by, now);
    else await tx.update(refunds).set({ ...by, status: 'waiting', amountCents, beforeCents: p.refundedCents }).where(eq(refunds.id, r.id));
    await note(tx, { id: staffId, kind: 'staff' }, alone ? 'refund_approved' : 'refund_needs_second', r.vendorId, { refund: ref, cents: amountCents }, now);
    return alone ? 'sent' : 'waiting';
  });
  if (done === 'sent') await pushRefund(deps, id);
  return done;
}

/** The second person, for the amount the first one entered. */
export async function secondRefund(deps: Deps, staffId: string, ref: string): Promise<Decision> {
  if (!selling(deps)) return 'closed';
  const now = deps.now();
  let id = '';
  const done = await deps.db.transaction(async (tx): Promise<Decision> => {
    const l = await locked(tx, ref);
    if (l?.r.status !== 'waiting') return 'gone';
    if (l.r.decidedBy === staffId) return 'same';
    if (l.r.amountCents > l.p.totalCents - l.p.refundedCents) return 'gone';
    id = l.r.id;
    await send(tx, l.r, l.p, l.r.amountCents, { secondBy: staffId, secondAt: now }, now);
    await note(tx, { id: staffId, kind: 'staff' }, 'refund_approved', l.r.vendorId, { refund: ref, cents: l.r.amountCents, second: true }, now);
    return 'sent';
  });
  if (done === 'sent') await pushRefund(deps, id);
  return done;
}

/** No, with a reason the owner reads. Money paid twice by mistake is never NaiView's to keep, so that one can't be declined. */
export async function declineRefund(deps: Deps, staffId: string, ref: string, answer: string): Promise<Decision> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Decision> => {
    const l = await locked(tx, ref);
    if (!l || (l.r.status !== 'asked' && l.r.status !== 'waiting')) return 'gone';
    if (l.p.extra) return { error: 'This payment came in twice, so it must go back.' };
    await tx.update(refunds).set({ status: 'declined', answer, decidedBy: staffId, decidedAt: now }).where(eq(refunds.id, l.r.id));
    const inv = await currentInvoice(tx, l.p.id);
    // Same transaction as the decision, so the owner always hears.
    await tell(tx, 'I16', l.r.vendorId, { refund: ref, invoice: inv?.number ?? '', answer }, now);
    await note(tx, { id: staffId, kind: 'staff' }, 'refund_declined', l.r.vendorId, { refund: ref }, now);
    return 'declined';
  });
}

/** Back to the start, so the first person can enter another amount. */
export async function sendBackRefund(deps: Deps, staffId: string, ref: string): Promise<Decision> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<Decision> => {
    const l = await locked(tx, ref);
    if (l?.r.status !== 'waiting') return 'gone';
    await tx.update(refunds).set({ status: 'asked', amountCents: l.p.totalCents - l.p.refundedCents, beforeCents: 0, decidedBy: null, decidedAt: null }).where(eq(refunds.id, l.r.id));
    await note(tx, { id: staffId, kind: 'staff' }, 'refund_sent_back', l.r.vendorId, { refund: ref }, now);
    return 'back';
  });
}

export const refundsOf = (db: Db, vendorId: string): Promise<Refund[]> => db.select().from(refunds).where(eq(refunds.vendorId, vendorId)).orderBy(desc(refunds.createdAt)).limit(50);

/** What waits for a second person, for the desk's Approvals page. */
export async function refundsWaiting(db: Db): Promise<{ ref: string; vendorId: string; by: string; at: Date; cents: number }[]> {
  const rows = await db.select().from(refunds).where(eq(refunds.status, 'waiting'));
  return rows.map((r) => ({ ref: r.ref, vendorId: r.vendorId, by: r.decidedBy!, at: r.decidedAt!, cents: r.amountCents }));
}

/** Refunds the desk has to act on: new, failed at the payment company, or waiting for a second person. */
export async function refundsToDo(db: Db): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(refunds).where(inArray(refunds.status, ['asked', 'waiting']));
  return row?.n ?? 0;
}

/** Erasing an account: the refund stays, as the tax record it belongs to does, without who asked or their words. */
export async function forgetRefundAsker(tx: Db, userId: string): Promise<void> {
  await tx.update(refunds).set({ askedBy: null, note: null }).where(eq(refunds.askedBy, userId));
}

export async function refundsExport(db: Db, userId: string) {
  const rows = await db.select().from(refunds).where(eq(refunds.askedBy, userId)).orderBy(refunds.createdAt);
  return rows.map((r) => ({ ref: r.ref, reason: r.reason, note: r.note, amount: money(r.amountCents), status: r.status, answer: r.answer, askedAt: r.createdAt, paidAt: r.paidAt }));
}

/** The words in an old request go; the amounts stay with the invoice. */
export async function sweepRefundNotes(db: Db, before: Date): Promise<number> {
  const gone = await db
    .update(refunds)
    .set({ note: null, askedBy: null })
    .where(and(inArray(refunds.status, ['paid', 'declined']), sql`${refunds.createdAt} < ${before.toISOString()}::timestamptz`, or(isNotNull(refunds.note), isNotNull(refunds.askedBy))))
    .returning({ id: refunds.id });
  return gone.length;
}
