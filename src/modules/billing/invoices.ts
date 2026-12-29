/** Invoices and credit notes: numbered without gaps, and never changed once issued. */
import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Seller } from '../../platform/config';
import { publicDate } from '../../platform/text';
import { audit } from '../../platform/store';
import { localDay, TEAM_ZONE } from '../../platform/zone';
import { type Amounts, amountsFor, BILLING, financialYear, inPaise, invoiceNumber, money, PLANS, taxOf } from './domain';
import { buyerOf, detailsOf, lockSub, note, type Payment, selling, tell } from './store';
import { counters, inrRates, type InvoiceDoc, invoices, ledger, payments } from './tables';

export type Invoice = typeof invoices.$inferSelect;

/** Runs inside the invoice's transaction: the row stays locked until it commits, and a rollback gives the number back. */
async function takeNumber(tx: Db, kind: Invoice['kind'], now: Date): Promise<{ series: string; seq: number; number: string }> {
  const series = `${kind === 'invoice' ? 'NV' : 'CN'}/${financialYear(now)}`;
  const [row] = await tx.insert(counters).values({ series, last: 1 }).onConflictDoUpdate({ target: counters.series, set: { last: sql`${counters.last} + 1` } }).returning({ last: counters.last });
  return { series, seq: row!.last, number: invoiceNumber(series, row!.last) };
}

/** The newest rate for the day or the few before it. */
async function rateFor(db: Db, now: Date): Promise<{ rateE4: number; day: string } | null> {
  const [r] = await db
    .select()
    .from(inrRates)
    .where(and(lte(inrRates.day, localDay(now, TEAM_ZONE)), gte(inrRates.day, localDay(new Date(now.getTime() - BILLING.rateDays * 86_400_000), TEAM_ZONE))))
    .orderBy(desc(inrRates.day))
    .limit(1);
  return r ? { rateE4: r.rateE4, day: r.day } : null;
}

type Issue = { kind: Invoice['kind']; vendorId: string; paymentId: string; againstId?: string; refundId?: string; doc: InvoiceDoc; amounts: Amounts; rate?: { rateE4: number; day: string } | null };

async function insert(tx: Db, o: Issue, now: Date): Promise<Invoice> {
  const rate = o.rate !== undefined ? o.rate : taxOf(o.amounts) ? await rateFor(tx, now) : null;
  const n = await takeNumber(tx, o.kind, now);
  const [row] = await tx
    .insert(invoices)
    .values({
      id: uuidv7(now.getTime()), ...n, kind: o.kind, vendorId: o.vendorId, paymentId: o.paymentId, againstId: o.againstId ?? null, refundId: o.refundId ?? null, doc: o.doc, ...o.amounts,
      rateE4: rate?.rateE4 ?? null, rateDay: rate?.day ?? null, totalPaise: rate ? inPaise(o.amounts.totalCents, rate.rateE4) : null, issuedAt: now,
    })
    .returning();
  return row!;
}

const amountsOf = (r: Amounts): Amounts => ({ netCents: r.netCents, cgstCents: r.cgstCents, sgstCents: r.sgstCents, igstCents: r.igstCents, totalCents: r.totalCents });

function lineOf(p: Payment): string {
  const plan = `NaiView ${PLANS[p.plan].name} plan, ${p.interval === 'year' ? 'yearly' : 'monthly'}`;
  return p.kind === 'upgrade' ? `${plan}: upgrade from ${PLANS[p.fromPlan!].name}, ${p.daysLeft} days` : plan;
}

/** The invoice for a payment that arrived, and its line in the ledger. */
export async function invoicePayment(tx: Db, seller: Seller, p: Payment, now: Date): Promise<Invoice> {
  const amounts = amountsOf(p);
  const inv = await insert(tx, { kind: 'invoice', vendorId: p.vendorId, paymentId: p.id, doc: { seller, buyer: p.buyer, line: lineOf(p), from: p.coversFrom?.toISOString() ?? null, to: p.coversTo?.toISOString() ?? null }, amounts }, now);
  await tx.insert(ledger).values({ vendorId: p.vendorId, kind: 'payment', paymentId: p.id, netCents: p.netCents, taxCents: taxOf(amounts), totalCents: p.totalCents, at: now });
  return inv;
}

/** The credit note for a refund that was paid, and its line in the ledger. Its rupee value is at the invoice's own rate. */
export async function creditRefund(tx: Db, r: { id: string; vendorId: string; paymentId: string; why: string }, amounts: Amounts, now: Date): Promise<Invoice> {
  const inv = (await currentInvoice(tx, r.paymentId))!;
  const cn = await insert(
    tx,
    { kind: 'credit_note', vendorId: r.vendorId, paymentId: r.paymentId, againstId: inv.id, refundId: r.id, doc: { ...inv.doc, against: inv.number, why: r.why }, amounts, rate: inv.rateE4 && inv.rateDay ? { rateE4: inv.rateE4, day: inv.rateDay } : null },
    now,
  );
  await tx.insert(ledger).values({ vendorId: r.vendorId, kind: 'refund', paymentId: r.paymentId, refundId: r.id, netCents: -amounts.netCents, taxCents: -taxOf(amounts), totalCents: -amounts.totalCents, at: now });
  return cn;
}

/** The payment's newest invoice: a corrected one replaces the first. */
export async function currentInvoice(db: Db, paymentId: string): Promise<Invoice | null> {
  return (await db.select().from(invoices).where(and(eq(invoices.paymentId, paymentId), eq(invoices.kind, 'invoice'))).orderBy(desc(invoices.issuedAt), desc(invoices.seq)).limit(1))[0] ?? null;
}

export const invoicesOf = (db: Db, vendorId: string): Promise<Invoice[]> => db.select().from(invoices).where(eq(invoices.vendorId, vendorId)).orderBy(desc(invoices.issuedAt), desc(invoices.seq)).limit(100);

export async function invoiceByNumber(db: Db, number: string): Promise<Invoice | null> {
  return (await db.select().from(invoices).where(eq(invoices.number, number)).limit(1))[0] ?? null;
}

export type CorrectResult = { kind: 'done'; number: string } | { kind: 'refused'; message: string };

/**
 * A wrong GSTIN, name or address on an issued invoice (section 74): a credit note for all of it and a new invoice with
 * the business's details as they are now. No money moves, so it is refused when the new total would differ.
 */
export async function correctInvoice(deps: Deps, staffId: string, number: string): Promise<CorrectResult> {
  const seller = selling(deps)?.seller;
  const first = await invoiceByNumber(deps.db, number);
  if (!seller || !first || first.kind !== 'invoice') return { kind: 'refused', message: 'There is no such invoice.' };
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<CorrectResult> => {
    await lockSub(tx, first.vendorId);
    const [p] = await tx.select().from(payments).where(eq(payments.id, first.paymentId)).for('update');
    const inv = await currentInvoice(tx, first.paymentId);
    const d = await detailsOf(tx, first.vendorId);
    if (!p || !d || inv?.id !== first.id) return { kind: 'refused', message: 'This invoice was already corrected.' };
    if (p.refundedCents > 0) return { kind: 'refused', message: 'Part of it was refunded, so it can’t be corrected.' };
    const buyer = buyerOf(d);
    const amounts = amountsFor(inv.netCents, buyer, seller.gstin);
    if (amounts.totalCents !== inv.totalCents) return { kind: 'refused', message: `With the new details the total is ${money(amounts.totalCents)}, not ${money(inv.totalCents)}. Refund this payment instead.` };
    if (JSON.stringify([buyer.legalName, buyer.address, buyer.country, buyer.state, buyer.gstin]) === JSON.stringify([inv.doc.buyer.legalName, inv.doc.buyer.address, inv.doc.buyer.country, inv.doc.buyer.state, inv.doc.buyer.gstin])) {
      return { kind: 'refused', message: 'The business’s billing details are the same as on the invoice. They change them first.' };
    }
    const rate = inv.rateE4 && inv.rateDay ? { rateE4: inv.rateE4, day: inv.rateDay } : null;
    const cn = await insert(tx, { kind: 'credit_note', vendorId: inv.vendorId, paymentId: inv.paymentId, againstId: inv.id, doc: { ...inv.doc, against: inv.number, why: 'Billing details corrected' }, amounts: amountsOf(inv), rate }, now);
    const { against: _a, why: _w, ...doc } = inv.doc;
    const fresh = await insert(tx, { kind: 'invoice', vendorId: inv.vendorId, paymentId: inv.paymentId, doc: { ...doc, buyer }, amounts, rate }, now);
    // Refunds after this take their tax split from the payment, so it follows the invoice that stands.
    await tx.update(payments).set({ buyer, cgstCents: amounts.cgstCents, sgstCents: amounts.sgstCents, igstCents: amounts.igstCents }).where(eq(payments.id, p.id));
    await tell(tx, 'I12', inv.vendorId, { note: cn.number, invoice: inv.number, fresh: fresh.number, cents: inv.totalCents }, now);
    await note(tx, { id: staffId, kind: 'staff' }, 'invoice_corrected', inv.vendorId, { invoice: inv.number, creditNote: cn.number, corrected: fresh.number }, now);
    return { kind: 'done', number: fresh.number };
  });
}

/** The desk types the RBI reference rate for a day. Invoices issued before stay as they are. */
export async function setRate(deps: Deps, staffId: string, day: string, rateE4: number): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await tx.insert(inrRates).values({ day, rateE4, setBy: staffId, setAt: now }).onConflictDoUpdate({ target: inrRates.day, set: { rateE4, setBy: staffId, setAt: now } });
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'billing.rate_set', target: `rate:${day}`, detail: { rateE4 } }, now);
  });
}

export const latestRate = async (db: Db) => (await db.select().from(inrRates).orderBy(desc(inrRates.day)).limit(1))[0] ?? null;

/** An invoice's own date and period, on India's calendar: that is the day tax law counts. */
export const invoiceDay = (d: Date): string => publicDate(new Date(`${localDay(d, TEAM_ZONE)}T00:00:00Z`));

/** Credit notes issued without a refund, to pair with the invoice they replaced. */
export const isCorrected = async (db: Db, id: string): Promise<boolean> => (await db.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.againstId, id), isNull(invoices.refundId))).limit(1)).length > 0;
