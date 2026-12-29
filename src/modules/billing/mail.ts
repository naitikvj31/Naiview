/** Billing emails (I01 to I12, I15, I16): to the owners, the billing role, and the invoice address when it is someone else's. */
import { eq } from 'drizzle-orm';
import type { Deps } from '../../platform/deps';
import { emitMany } from '../../platform/store';
import { type EmailDraft, emailDate, sendDraft } from '../../views/email/send';
import { recipientOf } from '../identity';
import { amountsFor, failText, numberSlug, PLANS, priceOf, rateText, REFUND_REASON, type RefundReason, rupees, taxOf } from './domain';
import { invoiceByNumber } from './invoices';
import { detailsOf } from './store';
import { type Interval, payments, type PlanId } from './tables';

/** Who a business is and who handles its billing. Businesses live in another module, so app.tsx passes this in. */
export interface Directory {
  people(deps: Deps, vendorId: string): Promise<{ business: string; userIds: string[] } | null>;
}

type Facts = Record<string, unknown>;
type Base = { firstName: string; business: string; plan: string; netCents: number; taxCents: number; method: string; billingPath: string };

/** Emails that are records go to the invoice address too. */
const RECORDS = new Set(['I01', 'I02', 'I03', 'I07', 'I11', 'I12']);

const name = (p: unknown) => PLANS[p as PlanId]?.name ?? 'Free';
const day = (v: unknown) => emailDate(new Date(String(v)));

async function draftOf(deps: Deps, f: Facts, who: { firstName: string; business: string }): Promise<EmailDraft | null> {
  const vendorId = String(f.vendorId);
  const path = `/business/billing/${vendorId}`;
  const base: Base = { ...who, plan: name(f.plan), netCents: Number(f.netCents ?? 0), taxCents: Number(f.taxCents ?? 0), method: String(f.method ?? 'your saved payment method'), billingPath: path };
  const doc = (number: unknown) => `${path}/invoices/${numberSlug(String(number))}`;

  switch (f.mail) {
    case 'I04': return { key: 'I04', values: { ...base, on: day(f.on) } };
    case 'I06': return { key: 'I06', values: base };
    case 'I08': return { key: 'I08', values: { ...base, plan: name(f.from), to: `${name(f.to)}${f.interval && f.from === f.to ? `, billed ${f.interval === 'year' ? 'yearly' : 'monthly'}` : ''}`, on: day(f.on) } };
    case 'I09': return { key: 'I09', values: base };
    case 'I10': return { key: 'I10', values: { ...base, on: day(f.on) } };
    case 'I11': return { key: 'I11', values: { ...base, cents: Number(f.cents), to: String(f.method ?? 'The way it was paid'), reason: REFUND_REASON[f.reason as RefundReason], note: String(f.note), notePath: doc(f.note) } };
    case 'I12': return { key: 'I12', values: { ...base, note: String(f.note), notePath: doc(f.note), old: String(f.invoice), fresh: String(f.fresh), freshPath: doc(f.fresh), cents: Number(f.cents) } };
    case 'I15': return { key: 'I15', values: { ...base, on: day(f.on) } };
    case 'I16': return { key: 'I16', values: { ...base, ref: String(f.refund), invoice: String(f.invoice), answer: String(f.answer) } };
  }

  // The rest are about one payment.
  const [p] = await deps.db.select().from(payments).where(eq(payments.id, String(f.paymentId)));
  if (!p) return null;
  const paid: Base = { ...base, plan: name(p.plan), netCents: p.netCents, taxCents: taxOf(p), method: p.methodLabel ?? base.method };
  if (f.mail === 'I05') return { key: 'I05', values: { ...paid, reason: failText(String(f.reason)), due: day(f.due) } };
  const inv = await invoiceByNumber(deps.db, String(f.invoice));
  if (!inv) return null;
  const record = { invoice: inv.number, invoicePath: doc(inv.number) };
  const next = p.coversTo ? emailDate(p.coversTo) : '';
  if (f.mail === 'I01') return { key: 'I01', values: { ...paid, ...record, next } };
  if (f.mail === 'I02') return { key: 'I02', values: { ...paid, ...record, date: emailDate(inv.issuedAt), next, extra: p.extra } };
  if (f.mail === 'I03') return { key: 'I03', values: { ...paid, ...record, date: emailDate(inv.issuedAt), next, extra: p.extra, gstin: p.buyer.gstin ?? '', rupees: inv.totalPaise && inv.rateE4 ? `${rupees(inv.totalPaise)} at ${rateText(inv.rateE4)}` : '' } };
  if (f.mail === 'I07') {
    const then = amountsFor(priceOf(p.plan, p.interval as Interval), p.buyer, inv.doc.seller.gstin);
    return { key: 'I07', values: { ...paid, ...record, from: name(p.fromPlan), daysLeft: p.daysLeft ?? 1, thenCents: then.totalCents, next } };
  }
  return null;
}

export const billingHandlers = (dir: Directory): Record<string, (deps: Deps, p: Facts) => Promise<void>> => ({
  /** One event per reader, so an address that fails is tried again alone and nobody gets the email twice. */
  'billing.mail': async (deps, f) => {
    const vendorId = String(f.vendorId);
    const team = await dir.people(deps, vendorId);
    if (!team) return;
    const found = await Promise.all(team.userIds.map(async (id) => ({ id, email: (await recipientOf(deps, id))?.email })));
    const to: Facts[] = found.filter((x) => x.email).map((x) => ({ userId: x.id }));
    const d = RECORDS.has(String(f.mail)) ? await detailsOf(deps.db, vendorId) : null;
    if (d) {
      const accounts = await deps.keys.decrypt(d.emailEnc);
      if (!found.some((x) => x.email === accounts)) to.push({ accounts: true });
    }
    await deps.db.transaction((tx) => emitMany(tx, 'billing.mail_to', to.map((t) => ({ ...f, ...t })), deps.now()));
  },
  'billing.mail_to': async (deps, f) => {
    const team = await dir.people(deps, String(f.vendorId));
    if (!team) return;
    let to: { email: string; firstName: string } | null = null;
    if (f.accounts) {
      const d = await detailsOf(deps.db, String(f.vendorId));
      to = d ? { email: await deps.keys.decrypt(d.emailEnc), firstName: 'there' } : null;
    } else to = await recipientOf(deps, String(f.userId));
    const draft = to ? await draftOf(deps, f, { firstName: to.firstName, business: team.business }) : null;
    if (to && draft) await sendDraft(deps, to.email, draft);
  },
});
