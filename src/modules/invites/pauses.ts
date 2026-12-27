/**
 * Review invites paused for a business a review ring helped (O04). Started inside the ring case's approval; the owners
 * hear why by email (G16). Links already sent still open, and review links and QR codes keep working.
 */
import { and, eq, gt, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { recipientOf } from '../identity';
import { collectionClosedUntil, ownerIds } from '../vendors';
import { INVITE } from './domain';
import { invitePauses } from './tables';

const DAY = 86_400_000;

/** A pause already running ends at the later of the two dates. Returns the end. */
export async function pauseInvites(tx: Db, a: { vendorId: string; listingId: string; caseId: string; by: string }, now: Date): Promise<Date> {
  const until = new Date(now.getTime() + INVITE.pauseDays * DAY);
  const [row] = await tx
    .insert(invitePauses)
    .values({ vendorId: a.vendorId, listingId: a.listingId, until, caseId: a.caseId, createdBy: a.by, createdAt: now })
    .onConflictDoUpdate({
      target: invitePauses.vendorId,
      set: { listingId: a.listingId, until: sql`greatest(${invitePauses.until}, ${until.toISOString()}::timestamptz)`, caseId: a.caseId, createdBy: a.by, createdAt: now },
    })
    .returning({ until: invitePauses.until });
  await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'invites.paused', target: `vendor:${a.vendorId}`, detail: { until: row!.until.toISOString(), caseId: a.caseId, listingId: a.listingId } }, now);
  await emit(tx, 'invites.paused', { vendorId: a.vendorId, caseId: a.caseId }, now);
  return row!.until;
}

async function invitesPausedUntil(db: Db, vendorId: string, now: Date): Promise<Date | null> {
  const [row] = await db.select({ until: invitePauses.until }).from(invitePauses).where(and(eq(invitePauses.vendorId, vendorId), gt(invitePauses.until, now))).limit(1);
  return row?.until ?? null;
}

/** Why no invite can go out now. A closed collection (G17) wins over a pause: it's the longer and the later step. */
export async function inviteStop(db: Db, vendorId: string, now: Date): Promise<{ kind: 'closed' | 'paused'; until: Date } | null> {
  const closed = await collectionClosedUntil(db, vendorId, now);
  if (closed) return { kind: 'closed', until: closed };
  const paused = await invitesPausedUntil(db, vendorId, now);
  return paused ? { kind: 'paused', until: paused } : null;
}

export const pauseHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // G16, to every owner, once per case: a later pause for the same business has its own case.
  'invites.paused': async (deps, p) => {
    const [pause] = await deps.db.select().from(invitePauses).where(eq(invitePauses.vendorId, String(p.vendorId))).limit(1);
    if (!pause || pause.caseId !== String(p.caseId) || pause.until <= deps.now()) return;
    const listing = await listingById(deps.db, pause.listingId);
    if (!listing) return;
    for (const id of await ownerIds(deps, pause.vendorId)) {
      const to = await recipientOf(deps, id);
      if (to) await sendEmail(deps, to.email, 'G16', { firstName: to.firstName, business: listing.companyName, until: emailDate(pause.until), caseId: pause.caseId });
    }
  },
};
