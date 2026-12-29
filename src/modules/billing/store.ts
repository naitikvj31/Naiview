/** Reading a business's plan and limits, and the pieces every change shares: the lock, the audit entry, the email. */
import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { PaymentProvider } from '../../platform/payments';
import type { Seller } from '../../platform/config';
import { audit, emit } from '../../platform/store';
import { type Limits, limitsFor } from './domain';
import { billingDetails, type Buyer, payments, type PlanId, subscriptions } from './tables';

export type Sub = typeof subscriptions.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type DetailsRow = typeof billingDetails.$inferSelect;

/** Plans can be bought only with a payment company and our own invoice details. Otherwise pages say they aren't open. */
export function selling(deps: Pick<Deps, 'config' | 'payments'>): { provider: PaymentProvider; seller: Seller } | null {
  return deps.payments && deps.config.seller ? { provider: deps.payments, seller: deps.config.seller } : null;
}

export async function subOf(db: Db, vendorId: string): Promise<Sub | null> {
  return (await db.select().from(subscriptions).where(eq(subscriptions.vendorId, vendorId)).limit(1))[0] ?? null;
}

/**
 * Tools and limits only. Ratings, ranking, moderation and badges must never ask (section 26; a test checks).
 * @public For modules that gate a tool on the plan; most want `limitsOf`.
 */
export const planOf = async (db: Db, vendorId: string): Promise<PlanId> => (await subOf(db, vendorId))?.plan ?? 'free';

/**
 * The day the plans' own limits begin. Until plans can be bought, nobody has less than before plans existed, whatever
 * PLAN_LIMITS_FROM says: a business can't be held to a limit it has no way to pay to raise.
 */
export const limitsFrom = (deps: Pick<Deps, 'config' | 'payments'>): Date | null => (selling(deps) ? deps.config.planLimitsFrom : null);

export async function limitsOf(deps: Pick<Deps, 'db' | 'config' | 'now' | 'payments'>, vendorId: string): Promise<Limits & { plan: PlanId }> {
  const plan = await planOf(deps.db, vendorId);
  return { plan, ...limitsFor(plan, limitsFrom(deps), deps.now()) };
}

/** The row, held until the transaction ends. Every change of plan, payment or refund starts here, before any other lock. */
export async function lockSub(tx: Db, vendorId: string): Promise<Sub | null> {
  return (await tx.select().from(subscriptions).where(eq(subscriptions.vendorId, vendorId)).for('update'))[0] ?? null;
}

/** Several businesses' rows in one order, so two transactions doing the same never wait on each other. */
export async function lockSubs(tx: Db, vendorIds: string[]): Promise<void> {
  for (const id of [...new Set(vendorIds)].sort()) await lockSub(tx, id);
}

/** The same, making the row for a business that has none yet. */
export async function openSub(tx: Db, vendorId: string, now: Date): Promise<Sub> {
  await tx.insert(subscriptions).values({ vendorId, createdAt: now, updatedAt: now }).onConflictDoNothing();
  return (await lockSub(tx, vendorId))!;
}

export const setSub = (tx: Db, vendorId: string, v: Partial<typeof subscriptions.$inferInsert>, now: Date) => tx.update(subscriptions).set({ ...v, updatedAt: now }).where(eq(subscriptions.vendorId, vendorId));

/** Free: nothing left that could be charged. */
export const FREE = {
  plan: 'free', status: 'free', interval: null, periodStart: null, periodEnd: null, anchorDay: null, nextPlan: null, nextInterval: null, failedAt: null, graceEndsAt: null, nextTryAt: null, tries: 0,
  methodToken: null, methodLabel: null, methodExpires: null, methodAt: null, renewalTold: null, renewalToldAt: null, yearlyTold: null, expiryTold: null,
} as const;

export async function detailsOf(db: Db, vendorId: string): Promise<DetailsRow | null> {
  return (await db.select().from(billingDetails).where(eq(billingDetails.vendorId, vendorId)).limit(1))[0] ?? null;
}

export const buyerOf = (d: DetailsRow): Buyer => ({ legalName: d.legalName, address: d.address, country: d.country, state: d.state, gstin: d.gstin });

export async function paymentsOf(db: Db, vendorId: string, limit = 50): Promise<Payment[]> {
  return db.select().from(payments).where(eq(payments.vendorId, vendorId)).orderBy(desc(payments.createdAt), desc(payments.id)).limit(limit);
}

export async function pendingOf(db: Db, vendorId: string): Promise<Payment | null> {
  return (await db.select().from(payments).where(and(eq(payments.vendorId, vendorId), eq(payments.status, 'pending'))).limit(1))[0] ?? null;
}

export type Who = { id: string; kind: 'user' | 'staff' } | null;

/** The audit log names the plan and the amount, never a name, address or GSTIN. Null: NaiView did it by itself. */
export const note = (tx: Db, who: Who, action: string, vendorId: string, detail: Record<string, unknown>, now: Date) =>
  audit(tx, { actorId: who?.id ?? null, actorKind: who?.kind ?? 'system', action: `billing.${action}`, target: `vendor:${vendorId}`, detail }, now);

/** An email to everyone who handles billing, owed from the moment the change is saved. */
export const tell = (tx: Db, mail: string, vendorId: string, facts: Record<string, unknown>, now: Date) => emit(tx, 'billing.mail', { mail, vendorId, ...facts }, now);
