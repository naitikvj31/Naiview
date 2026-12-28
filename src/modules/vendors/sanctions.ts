/**
 * Sanctions on a business, opened on the desk by a senior moderator or trust lead. A warning or strike takes effect at
 * once; closing review collection or a consumer alert waits for a second trust lead. Owners and admins hear of each
 * step by email, from an event written in the same transaction as the step.
 */
import { and, desc, eq, gt, inArray, lte } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { publicDate } from '../../platform/text';
import { audit, emit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { clearAlert, listingById, listingBySlug, listingsOfVendor, putAlert } from '../catalog';
import { recipientOf } from '../identity';
import { byPublicIds, reviewRef, takeDown } from '../reviews';
import { alertText, needsApproval, SANCTION, type SanctionInput, type Step } from './sanction-rules';
import { sanctions } from './tables';
import { leadIds } from './team';

const DAY = 86_400_000;
const OPEN = ['waiting', 'active'];

export type SanctionRow = typeof sanctions.$inferSelect;
export type Opened = { ok: true; caseId: string } | { ok: false; field: string; message: string };

const untilFrom = (step: Step, now: Date) => new Date(now.getTime() + SANCTION.days[step] * DAY);

/** Every page of the business that changes: the alert's product, or all of them when collection closes or opens. */
async function changed(tx: Db, s: SanctionRow, now: Date): Promise<void> {
  const ids = s.step === 'alert' ? [s.listingId] : (await listingsOfVendor(tx, s.vendorId)).map((l) => l.id);
  for (const listingId of ids) await emit(tx, 'listing.changed', { listingId }, now);
}

export async function openSanction(deps: Deps, staffId: string, v: SanctionInput): Promise<Opened> {
  const now = deps.now();
  const listing = await listingBySlug(deps.db, v.slug);
  if (!listing) return { ok: false, field: 'product', message: 'No product page has that address.' };
  if (!listing.vendorId || listing.state !== 'claimed') return { ok: false, field: 'product', message: 'No business runs that page on NaiView, so there is nobody to sanction.' };
  const vendorId = listing.vendorId;
  const company = listing.companyName;
  return deps.db.transaction(async (tx): Promise<Opened> => {
    const open = await tx.select().from(sanctions).where(and(eq(sanctions.vendorId, vendorId), inArray(sanctions.status, OPEN))).for('update');
    if (needsApproval(v.step)) {
      if (!open.some((s) => s.status === 'active')) return { ok: false, field: 'step', message: `Start with a warning or a strike: ${company} has nothing on record now.` };
      if (v.step === 'closed' && open.some((s) => s.step === 'closed')) return { ok: false, field: 'step', message: `Review collection for ${company} is already closed, or waiting for approval.` };
      if (v.step === 'alert' && open.some((s) => s.step === 'alert' && s.listingId === listing.id)) return { ok: false, field: 'step', message: `${listing.name} already has a consumer alert, or one waiting for approval.` };
    }
    if (v.reviewIds.length) {
      const own = new Set((await listingsOfVendor(tx, vendorId)).map((l) => l.id));
      const found = new Map((await byPublicIds(tx, v.reviewIds)).map((r) => [r.publicId, r.listingId]));
      const bad = v.reviewIds.filter((id) => !own.has(found.get(id) ?? ''));
      if (bad.length) return { ok: false, field: 'reviews', message: `${bad.map(reviewRef).join(', ')} ${bad.length === 1 ? 'isn’t a review' : 'aren’t reviews'} of ${company}’s products.` };
    }
    const id = uuidv7(now.getTime());
    const caseId = `S-${randomId(6).toUpperCase()}`;
    const atOnce = !needsApproval(v.step);
    const removed = atOnce && v.reviewIds.length && v.reason ? (await takeDown(tx, staffId, v.reviewIds, { reason: v.reason, teamNote: `Strike ${caseId}`, detail: { sanction: caseId } }, now)).removed : 0;
    await tx.insert(sanctions).values({
      id, caseId, vendorId, listingId: listing.id, step: v.step, finding: v.finding, removed, status: atOnce ? 'active' : 'waiting', until: atOnce ? untilFrom(v.step, now) : null, openedBy: staffId, openedAt: now,
    });
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'sanction.opened', target: `vendor:${vendorId}`, detail: { caseId, step: v.step, listingId: listing.id, finding: v.finding, removed } }, now);
    if (atOnce) await emit(tx, 'vendor.sanctioned', { sanctionId: id }, now);
    return { ok: true, caseId };
  });
}

/** Only a different person than the one who opened it. 'gone': it isn't waiting, or the product changed hands since. */
export async function approveSanction(deps: Deps, staffId: string, caseId: string): Promise<'done' | 'same-person' | 'gone'> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [s] = await tx.select().from(sanctions).where(eq(sanctions.caseId, caseId)).for('update');
    if (!s || s.status !== 'waiting') return 'gone';
    if (s.openedBy === staffId) return 'same-person';
    const listing = await listingById(tx, s.listingId);
    if (!listing || listing.vendorId !== s.vendorId || listing.state !== 'claimed') return 'gone';
    const until = untilFrom(s.step as Step, now);
    const [done] = await tx.update(sanctions).set({ status: 'active', until, approvedBy: staffId, approvedAt: now }).where(eq(sanctions.id, s.id)).returning();
    if (s.step === 'alert') await putAlert(tx, s.listingId, { text: alertText(listing.companyName, publicDate(s.openedAt)), until: until.toISOString(), caseId: s.caseId });
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'sanction.approved', target: `vendor:${s.vendorId}`, detail: { caseId, step: s.step, until: until.toISOString() } }, now);
    await changed(tx, done!, now);
    await emit(tx, 'vendor.sanctioned', { sanctionId: s.id }, now);
    return 'done';
  });
}

/** The person who opened it takes it back, or a trust lead turns it down. Nothing reaches the business. */
export async function sendBackSanction(deps: Deps, staffId: string, isLead: boolean, caseId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [s] = await tx.select().from(sanctions).where(and(eq(sanctions.caseId, caseId), eq(sanctions.status, 'waiting'))).for('update');
    if (!s || (s.openedBy !== staffId && !isLead)) return false;
    await tx.update(sanctions).set({ status: 'sent_back', endedAt: now }).where(eq(sanctions.id, s.id));
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'sanction.sent_back', target: `vendor:${s.vendorId}`, detail: { caseId, step: s.step } }, now);
    return true;
  });
}

/** Hourly: a sanction past its date ends, and its alert comes down. Safe to run twice. */
export async function endSanctions(deps: Pick<Deps, 'db' | 'now'>): Promise<{ sanctionsEnded: number }> {
  const now = deps.now();
  const due = await deps.db.select().from(sanctions).where(and(eq(sanctions.status, 'active'), lte(sanctions.until, now))).limit(500);
  let sanctionsEnded = 0;
  for (const s of due) {
    await deps.db.transaction(async (tx) => {
      const rows = await tx.update(sanctions).set({ status: 'ended', endedAt: now }).where(and(eq(sanctions.id, s.id), eq(sanctions.status, 'active'))).returning({ id: sanctions.id });
      if (!rows.length) return;
      sanctionsEnded++;
      if (s.step === 'alert') await clearAlert(tx, s.listingId, s.caseId);
      if (s.step === 'alert' || s.step === 'closed') await changed(tx, s, now);
      await audit(tx, { actorId: null, actorKind: 'system', action: 'sanction.ended', target: `vendor:${s.vendorId}`, detail: { caseId: s.caseId, step: s.step } }, now);
    });
  }
  return { sanctionsEnded };
}

const closedWhere = (now: Date) => and(eq(sanctions.step, 'closed'), eq(sanctions.status, 'active'), gt(sanctions.until, now));

export async function collectionClosedUntil(db: Db, vendorId: string, now: Date): Promise<Date | null> {
  const [row] = await db.select({ until: sanctions.until }).from(sanctions).where(and(eq(sanctions.vendorId, vendorId), closedWhere(now))).limit(1);
  return row?.until ?? null;
}

/** Which of these businesses have review collection closed now. */
export async function closedAmong(db: Db, vendorIds: string[], now: Date): Promise<Set<string>> {
  if (!vendorIds.length) return new Set();
  const rows = await db.select({ v: sanctions.vendorId }).from(sanctions).where(and(inArray(sanctions.vendorId, vendorIds), closedWhere(now)));
  return new Set(rows.map((r) => r.v));
}

/** What a business sees on its dashboard: what's in force now, newest first. */
export async function activeSanctions(db: Db, vendorId: string, now: Date): Promise<SanctionRow[]> {
  return db.select().from(sanctions).where(and(eq(sanctions.vendorId, vendorId), eq(sanctions.status, 'active'), gt(sanctions.until, now))).orderBy(desc(sanctions.openedAt));
}

export async function sanctionList(db: Db, limit = 50): Promise<SanctionRow[]> {
  return db.select().from(sanctions).orderBy(desc(sanctions.openedAt)).limit(limit);
}

export async function sanctionByCase(db: Db, caseId: string): Promise<SanctionRow | undefined> {
  return (await db.select().from(sanctions).where(eq(sanctions.caseId, caseId)).limit(1))[0];
}

export async function sanctionsWaiting(db: Db): Promise<SanctionRow[]> {
  return db.select().from(sanctions).where(eq(sanctions.status, 'waiting')).orderBy(sanctions.openedAt);
}

export const sanctionHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // G14, G15, G17 or G18, to every owner and admin, once the step takes effect.
  'vendor.sanctioned': async (deps, p) => {
    const [s] = await deps.db.select().from(sanctions).where(eq(sanctions.id, String(p.sanctionId))).limit(1);
    if (!s?.until || s.status !== 'active') return;
    const listing = await listingById(deps.db, s.listingId);
    if (!listing) return;
    const v = { business: listing.companyName, finding: s.finding, caseId: s.caseId };
    const until = emailDate(s.until);
    for (const id of await leadIds(deps, s.vendorId)) {
      const to = await recipientOf(deps, id);
      if (!to) continue;
      const firstName = to.firstName;
      if (s.step === 'warning') await sendEmail(deps, to.email, 'G14', { firstName, ...v });
      else if (s.step === 'strike') await sendEmail(deps, to.email, 'G15', { firstName, ...v, removed: s.removed, until });
      else if (s.step === 'closed') await sendEmail(deps, to.email, 'G17', { firstName, ...v, until });
      else await sendEmail(deps, to.email, 'G18', { firstName, ...v, product: listing.name, until, alert: listing.alert?.caseId === s.caseId ? listing.alert.text : alertText(listing.companyName, publicDate(s.openedAt)) });
    }
  },
};
