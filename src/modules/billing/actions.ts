/** What a business's owner can do: buy, move up now, move down or stop at the period's end, undo, pay, and keep details. */
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { safeError } from '../../platform/safe-error';
import { hitLimit } from '../../platform/store';
import { type Amounts, amountsFor, BILLING, checkDetails, type DetailsForm, LEAVE_REASONS, limitsFor, money, nextEnd, PLANS, priceOf, prorate, type Proration, rank } from './domain';
import type { FieldError } from '../../platform/forms';
import { payKey, push } from './settle';
import { buyerOf, type DetailsRow, detailsOf, FREE, lockSub, note, openSub, type Payment, pendingOf, selling, setSub, type Sub, tell, type Who } from './store';
import { billingDetails, changeReasons, type Interval, type PaidPlan, payments, type PlanId } from './tables';

export type Refused = { kind: 'refused'; message: string };
const refused = (message: string): Refused => ({ kind: 'refused', message });
export const NOT_OPEN = 'Paid plans aren’t open yet.';
const TAKING = 'A payment is being taken right now. Try again in a few minutes.';

// ---- Billing details -------------------------------------------------------------------------------------

export async function saveDetails(deps: Deps, who: Who, vendorId: string, form: DetailsForm): Promise<{ kind: 'saved' } | { kind: 'invalid'; errors: FieldError[] } | Refused> {
  const v = checkDetails(form);
  if (!v.ok) return { kind: 'invalid', errors: v.errors };
  const now = deps.now();
  if (!(await hitLimit(deps.db, `billing-details:${vendorId}`, BILLING.changesPerDay, 86_400, now)).ok) return refused('You’ve changed these many times today. Try again tomorrow.');
  const { email, ...buyer } = v.value;
  const row = { ...buyer, emailEnc: await deps.keys.encrypt(email), updatedAt: now };
  await deps.db.transaction(async (tx) => {
    await tx.insert(billingDetails).values({ vendorId, ...row }).onConflictDoUpdate({ target: billingDetails.vendorId, set: row });
    await note(tx, who, 'details_saved', vendorId, { country: buyer.country, gstin: !!buyer.gstin }, now);
  });
  return { kind: 'saved' };
}

export const asForm = async (deps: Pick<Deps, 'keys'>, d: DetailsRow): Promise<DetailsForm> => ({ legalName: d.legalName, address: d.address, country: d.country, state: d.state ?? '', gstin: d.gstin ?? '', email: await deps.keys.decrypt(d.emailEnc) });

// ---- Paying ----------------------------------------------------------------------------------------------

type Ask = Pick<Payment, 'kind' | 'plan' | 'interval'> & Partial<Pick<Payment, 'fromPlan' | 'coversFrom' | 'coversTo' | 'daysLeft'>>;

export async function newPayment(tx: Db, deps: Deps, vendorId: string, status: 'open' | 'pending', ask: Ask, amounts: Amounts, d: DetailsRow, now: Date): Promise<string> {
  const id = uuidv7(now.getTime());
  await tx.insert(payments).values({ id, vendorId, status, ...ask, ...amounts, buyer: buyerOf(d), provider: deps.payments!.id, createdAt: now });
  return id;
}

export type PayResult = { kind: 'pay'; paymentId: string } | { kind: 'details' } | Refused;

/** Opens a page at the payment company. Nothing about the plan changes until the company says the money arrived. */
async function openPage(deps: Deps, vendorId: string, make: (tx: Db, sub: Sub, d: DetailsRow, sellerGstin: string, now: Date) => Promise<string | Refused>): Promise<PayResult> {
  const sell = selling(deps);
  if (!sell) return refused(NOT_OPEN);
  const now = deps.now();
  if (!(await hitLimit(deps.db, `billing-checkout:${vendorId}`, BILLING.checkoutsPerHour, 3600, now)).ok) return refused('You’ve started many payments this hour. Try again later.');
  const made = await deps.db.transaction(async (tx) => {
    const sub = await openSub(tx, vendorId, now);
    const d = await detailsOf(tx, vendorId);
    if (!d) return { kind: 'details' } as const;
    return make(tx, sub, d, sell.seller.gstin, now);
  });
  if (typeof made !== 'string') return made;
  const [p] = await deps.db.select().from(payments).where(eq(payments.id, made));
  try {
    const { url } = await sell.provider.checkout({
      key: payKey(made),
      amountCents: p!.totalCents,
      description: p!.kind === 'method' ? 'NaiView: save a way to pay' : `NaiView ${PLANS[p!.plan].name}, one ${p!.interval}`,
      returnUrl: `${deps.config.siteUrl}/business/billing/${vendorId}?paid=${made}`,
    });
    if (deps.config.env === 'production' && !url.startsWith('https://')) throw new Error('payment page address is not https');
    await deps.db.update(payments).set({ checkoutUrl: url }).where(eq(payments.id, made));
  } catch (err) {
    deps.log('error', 'opening a payment page failed', { payment: made, error: safeError(err) });
    return refused('The payment company isn’t answering. Try again in a few minutes. Nothing was charged.');
  }
  return { kind: 'pay', paymentId: made };
}

export const startBuying = (deps: Deps, who: Who, vendorId: string, plan: PaidPlan, interval: Interval): Promise<PayResult> =>
  openPage(deps, vendorId, async (tx, sub, d, gstin, now) => {
    if (sub.status !== 'free') return refused(`You’re already on ${PLANS[sub.plan].name}.`);
    const amounts = amountsFor(priceOf(plan, interval), buyerOf(d), gstin);
    const id = await newPayment(tx, deps, vendorId, 'open', { kind: 'first', plan, interval }, amounts, d, now);
    await note(tx, who, 'checkout_started', vendorId, { plan, interval, cents: amounts.totalCents }, now);
    return id;
  });

/** After a failed renewal: pays the same days, with whatever the payer chooses on the page, which then becomes the saved way. */
export const startPayingNow = (deps: Deps, who: Who, vendorId: string): Promise<PayResult> =>
  openPage(deps, vendorId, async (tx, sub, d, gstin, now) => {
    if (sub.status !== 'past_due') return refused('Nothing is due.');
    if (await pendingOf(tx, vendorId)) return refused(TAKING);
    const amounts = amountsFor(priceOf(sub.plan, sub.interval!), buyerOf(d), gstin);
    const id = await newPayment(tx, deps, vendorId, 'open', { kind: 'renewal', plan: sub.plan, interval: sub.interval!, coversFrom: sub.periodEnd, coversTo: nextEnd(sub.periodEnd!, sub.anchorDay!, sub.interval!) }, amounts, d, now);
    await note(tx, who, 'checkout_started', vendorId, { plan: sub.plan, interval: sub.interval, cents: amounts.totalCents }, now);
    return id;
  });

export const startNewMethod = (deps: Deps, who: Who, vendorId: string): Promise<PayResult> =>
  openPage(deps, vendorId, async (tx, sub, d, gstin, now) => {
    if (sub.status !== 'active') return refused(sub.status === 'free' ? 'There’s nothing to pay on Free.' : 'Use Pay now: it saves the new way to pay too.');
    const id = await newPayment(tx, deps, vendorId, 'open', { kind: 'method', plan: sub.plan, interval: sub.interval! }, amountsFor(0, buyerOf(d), gstin), d, now);
    await note(tx, who, 'method_change_started', vendorId, {}, now);
    return id;
  });

export interface UpgradeQuote {
  from: PaidPlan;
  to: PaidPlan;
  interval: Interval;
  part: Proration;
  today: Amounts;
  next: Amounts;
  until: Date;
}

function quoteFor(sub: Sub, to: PlanId, d: DetailsRow, gstin: string, now: Date): UpgradeQuote | Refused {
  if (sub.status === 'past_due') return refused('Pay the failed renewal first. Upgrades wait until then.');
  if (sub.status !== 'active' || sub.plan === 'free' || to === 'free' || rank(to) <= rank(sub.plan)) return refused('You can only upgrade to a higher plan.');
  if (now >= sub.periodEnd!) return refused('Your plan is renewing now. Try again in a few minutes.');
  if (sub.nextPlan) return refused('You have a change booked. Undo it first, then upgrade.');
  const part = prorate(sub.plan, to, sub.interval!, sub.periodStart!, sub.periodEnd!, now);
  const buyer = buyerOf(d);
  return { from: sub.plan, to, interval: sub.interval!, part, today: amountsFor(part.netCents, buyer, gstin), next: amountsFor(priceOf(to, sub.interval!), buyer, gstin), until: sub.periodEnd! };
}

/** What moving up costs today, for the page that asks. */
export async function upgradeQuote(deps: Deps, sub: Sub, to: PlanId): Promise<UpgradeQuote | Refused> {
  const sell = selling(deps);
  const d = await detailsOf(deps.db, sub.vendorId);
  return sell && d ? quoteFor(sub, to, d, sell.seller.gstin, deps.now()) : refused(NOT_OPEN);
}

export type UpgradeResult = { kind: 'done' | 'waiting' | 'failed' } | { kind: 'price'; message: string } | Refused;

/** Charges the saved way to pay. `agreedCents` is the amount the owner saw: a different one is shown again first. */
export async function upgrade(deps: Deps, who: Who, vendorId: string, to: PaidPlan, agreedCents: number): Promise<UpgradeResult> {
  const sell = selling(deps);
  if (!sell) return refused(NOT_OPEN);
  const now = deps.now();
  const made = await deps.db.transaction(async (tx): Promise<string | UpgradeResult> => {
    const sub = await lockSub(tx, vendorId);
    const d = await detailsOf(tx, vendorId);
    if (!sub || !d) return refused(NOT_OPEN);
    const q = quoteFor(sub, to, d, sell.seller.gstin, now);
    if ('kind' in q) return q;
    if (await pendingOf(tx, vendorId)) return refused(TAKING);
    if (q.today.totalCents !== agreedCents) return { kind: 'price', message: `The amount is ${money(q.today.totalCents)} now, because the days left or your billing details changed. Check it and confirm again.` };
    const id = await newPayment(tx, deps, vendorId, 'pending', { kind: 'upgrade', plan: to, interval: sub.interval!, fromPlan: sub.plan, coversFrom: now, coversTo: sub.periodEnd, daysLeft: q.part.daysLeft }, q.today, d, now);
    await note(tx, who, 'upgrade_started', vendorId, { from: sub.plan, to, cents: q.today.totalCents }, now);
    return id;
  });
  if (typeof made !== 'string') return made;
  await push(deps, made);
  const [p] = await deps.db.select({ status: payments.status }).from(payments).where(eq(payments.id, made));
  return { kind: p?.status === 'paid' ? 'done' : p?.status === 'failed' ? 'failed' : 'waiting' };
}

// ---- Moving down, stopping, undoing -----------------------------------------------------------------------

export type BookResult = { kind: 'booked' } | { kind: 'ended' } | { kind: 'invalid'; errors: FieldError[] } | Refused;

/**
 * Books a lower plan, the other billing period, or Free for the period's end. The reason is asked for and never needed:
 * stopping must stay two clicks. A period that is already over ends at once, and a charge still on its way is refunded.
 */
export async function bookChange(deps: Deps, who: Who, vendorId: string, to: PlanId, interval: Interval | null, why: { reason: string; note: string }): Promise<BookResult> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<BookResult> => {
    const sub = await lockSub(tx, vendorId);
    if (!sub || sub.status === 'free') return refused('You’re on Free. There’s nothing to change.');
    const over = sub.status === 'past_due' || now >= sub.periodEnd!;
    const keepReason = async () => {
      if (LEAVE_REASONS.some(([k]) => k === why.reason)) await tx.insert(changeReasons).values({ id: uuidv7(now.getTime()), vendorId, fromPlan: sub.plan, toPlan: to, reason: why.reason, note: why.note || null, at: now });
    };
    if (to === 'free') {
      if (over) {
        await endPlan(tx, sub, now);
        await keepReason();
        await note(tx, who, 'cancelled', vendorId, { plan: sub.plan, at: 'once' }, now);
        return { kind: 'ended' };
      }
    } else {
      if (over) return refused(sub.status === 'past_due' ? 'Pay the failed renewal first, or cancel.' : 'Your plan is renewing now. Try again in a few minutes.');
      if (!interval || (to === sub.plan && interval === sub.interval)) return refused('That’s the plan you have.');
      if (rank(to) > rank(sub.plan) && interval === sub.interval) return refused('Upgrades start now. Use Upgrade.');
      if (await pendingOf(tx, vendorId)) return refused(TAKING);
    }
    const next = to === 'free' ? null : interval;
    if (sub.nextPlan === to && sub.nextInterval === next) return { kind: 'booked' };
    await setSub(tx, vendorId, { nextPlan: to, nextInterval: next }, now);
    await keepReason();
    await tell(tx, 'I08', vendorId, { from: sub.plan, to, interval: next, on: sub.periodEnd!.toISOString() }, now);
    await note(tx, who, to === 'free' ? 'cancel_booked' : 'change_booked', vendorId, { from: sub.plan, to, ...(next ? { interval: next } : {}) }, now);
    return { kind: 'booked' };
  });
}

/** Moves the business to Free now. Its page, reviews and badges aren't touched: they never belonged to a plan. */
export async function endPlan(tx: Db, sub: Sub, now: Date, mail: 'I06' | 'I09' = 'I09'): Promise<void> {
  await setSub(tx, sub.vendorId, FREE, now);
  await tell(tx, mail, sub.vendorId, { plan: sub.plan }, now);
}

export async function undoChange(deps: Deps, who: Who, vendorId: string): Promise<{ kind: 'done' } | Refused> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const sub = await lockSub(tx, vendorId);
    if (!sub?.nextPlan || now >= sub.periodEnd!) return refused('There’s no booked change to undo.');
    await setSub(tx, vendorId, { nextPlan: null, nextInterval: null }, now);
    await note(tx, who, 'change_undone', vendorId, { kept: sub.plan, was: sub.nextPlan }, now);
    return { kind: 'done' };
  });
}

/** Another owner's page: null unless the payment is this business's. */
export async function paymentById(db: Db, vendorId: string, id: string): Promise<Payment | null> {
  return (await db.select().from(payments).where(and(eq(payments.id, id), eq(payments.vendorId, vendorId))).limit(1))[0] ?? null;
}

/**
 * The last person left a business: nobody can stop its plan any more, so it stops by itself, with nothing left to charge.
 * What invoices say stays for as long as tax law asks.
 */
export async function closeBilling(tx: Db, vendorId: string, now: Date): Promise<void> {
  const sub = await lockSub(tx, vendorId);
  await tx.delete(billingDetails).where(eq(billingDetails.vendorId, vendorId));
  await tx.update(payments).set({ status: 'expired', checkoutUrl: null }).where(and(eq(payments.vendorId, vendorId), eq(payments.status, 'open')));
  if (!sub || sub.status === 'free') return;
  await tx.update(changeReasons).set({ note: null }).where(eq(changeReasons.vendorId, vendorId));
  await setSub(tx, vendorId, FREE, now);
  await note(tx, null, 'closed', vendorId, { plan: sub.plan }, now);
}

/** The plan's limits before and after, for the page that says what changes. */
export const limitsChange = (deps: Pick<Deps, 'config' | 'now'>, from: PlanId, to: PlanId) => ({ from: limitsFor(from, deps.config.planLimitsFrom, deps.now()), to: limitsFor(to, deps.config.planLimitsFrom, deps.now()) });

