/**
 * Ownership disputes (F03-F05): someone with a work email at a claimed page's domain says the page is theirs. Both
 * sides send documents within 7 days, and a senior moderator or trust lead decides: the team stays, or the claimant
 * becomes the owner and the old team leaves. The documents are deleted with the decision.
 */
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, ne, or, type SQL, sql } from 'drizzle-orm';
import { randomId, randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { charCount, formatDate, hostBelongsTo, normalizeEmail, num, tidyText } from '../../platform/text';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById, type ListingRow, listingsByIds } from '../catalog';
import { accountFacts, emailKey, emailKeyOf, recipientOf, teammates } from '../identity';
import { PROOF, proofTypeOf } from '../reviews';
import * as repo from './repo';
import { syncSessionRules } from './security';
import { claimCheck } from './service';
import { disputeFiles, ownershipDisputes, teamHandovers, teamInvites, vendorDomains, vendorMembers } from './tables';

const DAY = 86_400_000;

export const DISPUTE = {
  docDays: 7,
  reasonMin: 30,
  reasonMax: 1000,
  noteMin: 20,
  noteMax: 500,
  filesPerSide: 5,
  /** Disputes one person may open in 30 days. */
  perPerson: 2,
  /** After a decision, the same person waits this long to dispute that business again. */
  againDays: 90,
  keepDays: 365,
} as const;

export type DisputeRow = typeof ownershipDisputes.$inferSelect;
type FileRow = typeof disputeFiles.$inferSelect;
export type DisputeSide = 'claimant' | 'business';
type DisputeFile = Pick<FileRow, 'id' | 'side' | 'contentType' | 'size' | 'createdAt'>;
type Listing = Pick<ListingRow, 'name' | 'slug' | 'companyName' | 'websiteDomain'>;

export const isDisputeRef = (ref: string) => /^CL-[0-9A-Z]{6}$/.test(ref);
const LEADS = ['owner', 'admin'];

async function byRef(db: Db, ref: string): Promise<DisputeRow | undefined> {
  return isDisputeRef(ref) ? (await db.select().from(ownershipDisputes).where(eq(ownershipDisputes.ref, ref)).limit(1))[0] : undefined;
}

export async function openDisputeOf(db: Db, vendorId: string): Promise<DisputeRow | undefined> {
  return (await db.select().from(ownershipDisputes).where(and(eq(ownershipDisputes.vendorId, vendorId), eq(ownershipDisputes.status, 'open'))).limit(1))[0];
}

async function filesOf(db: Db, disputeId: string): Promise<DisputeFile[]> {
  return db
    .select({ id: disputeFiles.id, side: disputeFiles.side, contentType: disputeFiles.contentType, size: disputeFiles.size, createdAt: disputeFiles.createdAt })
    .from(disputeFiles)
    .where(eq(disputeFiles.disputeId, disputeId))
    .orderBy(asc(disputeFiles.createdAt));
}

/** Both sides have sent something, or their time is up: before that, deciding would be unfair to the slower side. */
const readyOf = (d: DisputeRow, files: { side: string }[], now: Date) =>
  now >= d.docsDueAt || (files.some((f) => f.side === 'claimant') && files.some((f) => f.side === 'business'));

/** Deletes the rows, and with them the keys; the stored files follow through `dispute.file_dropped`. */
async function dropFiles(tx: Db, where: SQL, now: Date): Promise<number> {
  const gone = await tx.delete(disputeFiles).where(where).returning({ storeKey: disputeFiles.storeKey });
  for (const { storeKey } of gone) await emit(tx, 'dispute.file_dropped', { storeKey }, now);
  return gone.length;
}

// ---- The claimant opens one ----------------------------------------------------------------------------

export type DisputeStart =
  | { kind: 'form'; listing: ListingRow }
  | { kind: 'open'; ref: string; mine: boolean }
  | { kind: 'wait'; until: Date }
  | { kind: 'member' }
  | { kind: 'not_allowed' };

/** Whether this person may dispute who owns the page now, and what stops them if not. */
export async function disputeStart(deps: Deps, viewer: Viewer, listing: ListingRow): Promise<DisputeStart> {
  if (listing.state !== 'claimed' || !listing.vendorId) return { kind: 'not_allowed' };
  if ((await claimCheck(deps, viewer.emailDomain, listing)) !== 'ok') return { kind: 'not_allowed' };
  const [m, open, decided] = await Promise.all([
    repo.membership(deps.db, listing.vendorId, viewer.id),
    openDisputeOf(deps.db, listing.vendorId),
    deps.db
      .select({ claimantId: ownershipDisputes.claimantId, status: ownershipDisputes.status, endedAt: ownershipDisputes.endedAt })
      .from(ownershipDisputes)
      .where(and(eq(ownershipDisputes.vendorId, listing.vendorId), inArray(ownershipDisputes.status, ['kept', 'moved'])))
      .orderBy(desc(ownershipDisputes.endedAt))
      .limit(10),
  ]);
  if (m?.status === 'active') return { kind: 'member' };
  if (open) return { kind: 'open', ref: open.ref, mine: open.claimantId === viewer.id };
  // A decision holds for a while, for the claimant and for a team it moved the page away from.
  const last = decided.find((x) => x.claimantId === viewer.id || (x.status === 'moved' && m?.status === 'removed'));
  const until = last?.endedAt ? new Date(last.endedAt.getTime() + DISPUTE.againDays * DAY) : null;
  if (until && until > deps.now()) return { kind: 'wait', until };
  return { kind: 'form', listing };
}

export type OpenResult = { kind: 'opened'; ref: string } | { kind: 'invalid'; message: string } | { kind: 'refused'; message: string } | Exclude<DisputeStart, { kind: 'form' }>;

export async function openDispute(deps: Deps, viewer: Viewer, listing: ListingRow, text: string): Promise<OpenResult> {
  const start = await disputeStart(deps, viewer, listing);
  if (start.kind !== 'form') return start;
  const reason = tidyText(text);
  const n = charCount(reason);
  if (n < DISPUTE.reasonMin || n > DISPUTE.reasonMax) return { kind: 'invalid', message: `Use ${DISPUTE.reasonMin} to ${num(DISPUTE.reasonMax)} characters.` };
  const now = deps.now();
  // Counted from the disputes themselves, since rate limits last a day at most; the limit only stops a burst.
  const [recent] = await deps.db
    .select({ n: count() })
    .from(ownershipDisputes)
    .where(and(eq(ownershipDisputes.claimantId, viewer.id), gt(ownershipDisputes.createdAt, new Date(now.getTime() - 30 * DAY))));
  if ((recent?.n ?? 0) >= DISPUTE.perPerson || !(await hitLimit(deps.db, `dispute:${viewer.id}`, DISPUTE.perPerson, 86_400, now)).ok) {
    return { kind: 'refused', message: `You can open ${DISPUTE.perPerson} disputes in 30 days. Try again later.` };
  }
  const vendorId = listing.vendorId!;
  return deps.db.transaction(async (tx) => {
    for (let tries = 0; tries < 5; tries++) {
      const ref = `CL-${randomId(6).toUpperCase()}`;
      const [row] = await tx
        .insert(ownershipDisputes)
        .values({ id: uuidv7(now.getTime()), ref, vendorId, listingId: listing.id, claimantId: viewer.id, reason, createdAt: now, docsDueAt: new Date(now.getTime() + DISPUTE.docDays * DAY) })
        .onConflictDoNothing()
        .returning({ id: ownershipDisputes.id });
      if (!row) {
        // Someone opened one a moment ago, or the ref was taken: only the second is worth another try.
        const other = await openDisputeOf(tx, vendorId);
        if (other) return { kind: 'open', ref: other.ref, mine: other.claimantId === viewer.id } as OpenResult;
        continue;
      }
      await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'vendor.dispute_opened', target: `vendor:${vendorId}`, detail: { ref, listingId: listing.id } }, now);
      await emit(tx, 'vendor.dispute_opened', { id: row.id }, now);
      return { kind: 'opened', ref } as OpenResult;
    }
    throw new Error('no free dispute reference');
  });
}

// ---- Both sides: the dispute page ----------------------------------------------------------------------

export interface DisputeView {
  d: DisputeRow;
  side: DisputeSide;
  listing: ListingRow;
  /** This side's documents only. */
  files: DisputeFile[];
  /** The domain the claimant proved, all the business side learns about them. */
  claimantDomain: string;
}

/** The claimant, or an active owner or admin of the business. Anyone else gets nothing, as if it didn't exist. */
async function sideOf(db: Db, d: DisputeRow, userId: string): Promise<DisputeSide | null> {
  if (d.claimantId === userId) return 'claimant';
  const m = await repo.membership(db, d.vendorId, userId);
  return m?.status === 'active' && LEADS.includes(m.role) ? 'business' : null;
}

export async function disputeFor(deps: Pick<Deps, 'db'>, userId: string, ref: string): Promise<DisputeView | null> {
  const d = await byRef(deps.db, ref);
  const side = d ? await sideOf(deps.db, d, userId) : null;
  if (!d || !side) return null;
  const [listing, files, facts] = await Promise.all([listingById(deps.db, d.listingId), filesOf(deps.db, d.id), accountFacts(deps, d.claimantId)]);
  if (!listing) return null;
  return { d, side, listing, files: files.filter((f) => f.side === side), claimantDomain: facts?.emailDomain ?? listing.websiteDomain };
}

/** Open disputes this person is part of, for the notice on their business pages. */
export async function disputesOf(deps: Pick<Deps, 'db'>, userId: string): Promise<{ ref: string; product: string; dueAt: Date; side: DisputeSide; vendorId: string }[]> {
  const leads = (await repo.membershipsOf(deps.db, userId)).filter((m) => m.status === 'active' && LEADS.includes(m.role)).map((m) => m.vendorId);
  const rows = await deps.db
    .select()
    .from(ownershipDisputes)
    .where(and(eq(ownershipDisputes.status, 'open'), leads.length ? or(eq(ownershipDisputes.claimantId, userId), inArray(ownershipDisputes.vendorId, leads)) : eq(ownershipDisputes.claimantId, userId)))
    .limit(20);
  const names = new Map((await listingsByIds(deps.db, rows.map((r) => r.listingId))).map((l) => [l.id, l.name]));
  return rows.map((r) => ({ ref: r.ref, product: names.get(r.listingId) ?? 'your page', dueAt: r.docsDueAt, side: r.claimantId === userId ? 'claimant' : 'business', vendorId: r.vendorId }));
}

export type FileResult = { kind: 'added' } | { kind: 'refused'; message: string };

/** Checks and stores one document for this person's side, like proof of use: real PDF or picture, 5 MB, encrypted. */
export async function addDisputeFile(deps: Deps, userId: string, ref: string, file: File): Promise<FileResult | null> {
  const view = await disputeFor(deps, userId, ref);
  if (!view) return null;
  if (view.d.status !== 'open') return { kind: 'refused', message: 'This dispute has ended, so it takes no more documents.' };
  if (view.files.length >= DISPUTE.filesPerSide) return { kind: 'refused', message: `You’ve added ${DISPUTE.filesPerSide} documents, the most we take.` };
  if (file.size > PROOF.maxBytes) return { kind: 'refused', message: 'This file is over 5 MB. Add a smaller one.' };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = proofTypeOf(bytes);
  if (!contentType) return { kind: 'refused', message: 'We can open only PDF, JPG, PNG and WebP files.' };
  if (contentType === 'application/pdf' && new TextDecoder('latin1').decode(bytes).includes('/Encrypt')) {
    return { kind: 'refused', message: 'This PDF asks for a password, so we can’t open it. Add a screenshot of it instead.' };
  }
  const now = deps.now();
  if (!(await hitLimit(deps.db, `dispute-file:${userId}`, PROOF.filesPerHour, 3600, now)).ok) return { kind: 'refused', message: 'You’ve added a lot of files. Try again in an hour.' };

  const { sealed, keyBox } = await deps.keys.sealFile(bytes);
  const storeKey = randomToken(24);
  await deps.files.put(storeKey, sealed);
  try {
    const added = await deps.db.transaction(async (tx) => {
      // Read again under a lock: a decision, or another tab's upload, may have come first.
      const [d] = await tx.select().from(ownershipDisputes).where(and(eq(ownershipDisputes.id, view.d.id), eq(ownershipDisputes.status, 'open'))).for('update');
      if (!d) return 'This dispute has ended, so it takes no more documents.';
      const [n] = await tx.select({ n: count() }).from(disputeFiles).where(and(eq(disputeFiles.disputeId, d.id), eq(disputeFiles.side, view.side)));
      if ((n?.n ?? 0) >= DISPUTE.filesPerSide) return `You’ve added ${DISPUTE.filesPerSide} documents, the most we take.`;
      await tx.insert(disputeFiles).values({ id: uuidv7(now.getTime()), disputeId: d.id, side: view.side, uploadedBy: userId, contentType, size: bytes.length, storeKey, keyBox, createdAt: now });
      await audit(tx, { actorId: userId, actorKind: 'user', action: 'vendor.dispute_file_added', target: `vendor:${d.vendorId}`, detail: { ref: d.ref, side: view.side, contentType, size: bytes.length } }, now);
      return null;
    });
    if (added) {
      await deps.files.delete(storeKey);
      return { kind: 'refused', message: added };
    }
  } catch (err) {
    await deps.files.delete(storeKey);
    throw err;
  }
  return { kind: 'added' };
}

/** Only the claimant withdraws. Their documents and the business's go at once. */
export async function withdrawDispute(deps: Deps, userId: string, ref: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [d] = await tx
      .select()
      .from(ownershipDisputes)
      .where(and(eq(ownershipDisputes.ref, ref), eq(ownershipDisputes.claimantId, userId), eq(ownershipDisputes.status, 'open')))
      .for('update');
    if (!d) return false;
    await tx.update(ownershipDisputes).set({ status: 'withdrawn', endedAt: now }).where(eq(ownershipDisputes.id, d.id));
    const files = await dropFiles(tx, eq(disputeFiles.disputeId, d.id), now);
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'vendor.dispute_withdrawn', target: `vendor:${d.vendorId}`, detail: { ref: d.ref, files } }, now);
    return true;
  });
}

// ---- The desk decides ----------------------------------------------------------------------------------

export interface DisputeLine {
  ref: string;
  product: string;
  business: string;
  status: string;
  createdAt: Date;
  docsDueAt: Date;
  endedAt: Date | null;
  ready: boolean;
}

export async function disputeCounts(db: Db): Promise<{ open: number; ended: number }> {
  const rows = await db.select({ status: ownershipDisputes.status, n: count() }).from(ownershipDisputes).groupBy(ownershipDisputes.status);
  const open = Number(rows.find((r) => r.status === 'open')?.n ?? 0);
  return { open, ended: rows.reduce((t, r) => t + Number(r.n), 0) - open };
}

/** Open: soonest due first. Ended: newest first. The first 100. */
export async function disputeList(deps: Pick<Deps, 'db' | 'now'>, show: 'open' | 'ended'): Promise<DisputeLine[]> {
  const rows = await deps.db
    .select()
    .from(ownershipDisputes)
    .where(show === 'open' ? eq(ownershipDisputes.status, 'open') : ne(ownershipDisputes.status, 'open'))
    .orderBy(show === 'open' ? asc(ownershipDisputes.docsDueAt) : desc(ownershipDisputes.endedAt))
    .limit(100);
  const ids = rows.map((r) => r.id);
  const [listings, files] = await Promise.all([
    listingsByIds(deps.db, rows.map((r) => r.listingId)),
    ids.length ? deps.db.selectDistinct({ disputeId: disputeFiles.disputeId, side: disputeFiles.side }).from(disputeFiles).where(inArray(disputeFiles.disputeId, ids)) : [],
  ]);
  const byId = new Map(listings.map((l) => [l.id, l]));
  const now = deps.now();
  return rows.map((r) => ({
    ref: r.ref,
    product: byId.get(r.listingId)?.name ?? 'A removed page',
    business: byId.get(r.listingId)?.companyName ?? '',
    status: r.status,
    createdAt: r.createdAt,
    docsDueAt: r.docsDueAt,
    endedAt: r.endedAt,
    ready: r.status === 'open' && readyOf(r, files.filter((f) => f.disputeId === r.id), now),
  }));
}

interface DeskPerson {
  name: string;
  emailDomain: string;
  since: Date | null;
}

export interface DeskDispute {
  d: DisputeRow;
  listing: Listing;
  vendor: { name: string; domain: string };
  claimant: DeskPerson & { team: string | null };
  team: (DeskPerson & { role: string })[];
  files: DisputeFile[];
  ready: boolean;
}

async function peopleOf(deps: Pick<Deps, 'db' | 'keys'>, ids: string[]): Promise<Map<string, DeskPerson>> {
  const [names, facts] = await Promise.all([teammates(deps, ids), Promise.all(ids.map((id) => accountFacts(deps, id)))]);
  return new Map(ids.map((id, i) => [id, { name: names.get(id)?.name ?? 'Deleted account', emailDomain: facts[i]?.emailDomain ?? '', since: facts[i]?.createdAt ?? null }]));
}

/** What the decider sees: who claims, who manages the page now, and both sides' documents. Never an address. */
export async function disputeByRef(deps: Pick<Deps, 'db' | 'keys' | 'now'>, ref: string): Promise<DeskDispute | null> {
  const d = await byRef(deps.db, ref);
  if (!d) return null;
  const [listing, vendor, files, members] = await Promise.all([
    listingById(deps.db, d.listingId),
    repo.vendorById(deps.db, d.vendorId),
    filesOf(deps.db, d.id),
    deps.db.select({ userId: vendorMembers.userId, role: vendorMembers.role, status: vendorMembers.status }).from(vendorMembers).where(eq(vendorMembers.vendorId, d.vendorId)),
  ]);
  if (!listing || !vendor) return null;
  const active = members.filter((m) => m.status === 'active' && m.userId !== d.claimantId);
  const people = await peopleOf(deps, [d.claimantId, ...active.map((m) => m.userId)]);
  const own = members.find((m) => m.userId === d.claimantId);
  const rank = (role: string) => (role === 'owner' ? 0 : role === 'admin' ? 1 : 2);
  return {
    d,
    listing,
    vendor: { name: vendor.name, domain: vendor.domain },
    claimant: { ...people.get(d.claimantId)!, team: own?.status === 'active' ? own.role : own?.status === 'requested' ? 'asking to join' : null },
    team: active.map((m) => ({ ...people.get(m.userId)!, role: m.role })).sort((a, b) => rank(a.role) - rank(b.role)),
    files,
    ready: d.status === 'open' && readyOf(d, files, deps.now()),
  };
}

export interface Decider {
  id: string;
  email: string;
}

/**
 * Why this person can't decide, or null. NaiView's own page has no one outside it to decide; anyone whose NaiView
 * address is the claimant's or a team member's, now or before, is part of it.
 */
export async function conflictOf(deps: Pick<Deps, 'db' | 'keys' | 'config'>, who: Decider, d: DisputeRow): Promise<string | null> {
  const [listing, vendor] = await Promise.all([listingById(deps.db, d.listingId), repo.vendorById(deps.db, d.vendorId)]);
  const ours = deps.config.staffDomain;
  if ([listing?.websiteDomain, vendor?.domain].some((x) => x && hostBelongsTo(x, ours))) return 'This page is NaiView’s own, so nobody at NaiView decides it.';
  const key = await emailKey(deps, normalizeEmail(who.email) ?? who.email);
  const ids = [d.claimantId, ...(await deps.db.select({ id: vendorMembers.userId }).from(vendorMembers).where(eq(vendorMembers.vendorId, d.vendorId))).map((m) => m.id)];
  for (const id of ids) if ((await emailKeyOf(deps, id)) === key) return 'You’re part of this business or the claim, so someone else decides it.';
  return null;
}

/** A file to show the decider while the dispute is open, audited as proof of use is. After that, it no longer exists. */
export async function openDisputeFile(deps: Deps, staffId: string, ref: string, fileId: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string } | null> {
  const d = await byRef(deps.db, ref);
  if (d?.status !== 'open' || !/^[0-9a-f-]{36}$/.test(fileId)) return null;
  const [f] = await deps.db.select().from(disputeFiles).where(and(eq(disputeFiles.id, fileId), eq(disputeFiles.disputeId, d.id))).limit(1);
  const sealed = f ? await deps.files.get(f.storeKey) : null;
  if (!f || !sealed) return null;
  const bytes = await deps.keys.openFile(sealed, f.keyBox);
  await deps.db.transaction((tx) => audit(tx, { actorId: staffId, actorKind: 'staff', action: 'vendor.dispute_file_opened', target: `vendor:${d.vendorId}`, detail: { ref: d.ref, fileId: f.id } }, deps.now()));
  return { bytes, contentType: f.contentType };
}

export type DecideResult = { kind: 'done'; outcome: 'kept' | 'moved' } | { kind: 'invalid'; message: string } | { kind: 'refused'; message: string } | { kind: 'gone' };

/**
 * Keep: nothing changes. Move: the claimant becomes the owner and everyone else on the team is removed, with the
 * invites, handover offers and proved domains that could let the old team back in. One transaction, audited.
 */
export async function decideDispute(deps: Deps, who: Decider, ref: string, outcome: 'keep' | 'move', text: string): Promise<DecideResult> {
  const note = tidyText(text);
  const n = charCount(note);
  if (n < DISPUTE.noteMin || n > DISPUTE.noteMax) return { kind: 'invalid', message: `Use ${DISPUTE.noteMin} to ${DISPUTE.noteMax} characters.` };
  const d = await byRef(deps.db, ref);
  if (d?.status !== 'open') return { kind: 'gone' };
  const conflict = await conflictOf(deps, who, d);
  if (conflict) return { kind: 'refused', message: conflict };
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(ownershipDisputes).where(and(eq(ownershipDisputes.id, d.id), eq(ownershipDisputes.status, 'open'))).for('update');
    if (!row) return { kind: 'gone' } as DecideResult;
    if (!readyOf(row, await filesOf(tx, row.id), now)) return { kind: 'refused', message: `Wait until ${formatDate(row.docsDueAt)}, or until both sides have sent documents.` } as DecideResult;
    // The team as it was: they hear the decision either way.
    const leads = await repo.activeWithRoles(tx, row.vendorId, LEADS);
    let removed: string[] = [];
    let domains = 0;
    if (outcome === 'move') {
      removed = (
        await tx
          .update(vendorMembers)
          .set({ status: 'removed' })
          .where(and(eq(vendorMembers.vendorId, row.vendorId), eq(vendorMembers.status, 'active'), ne(vendorMembers.userId, row.claimantId)))
          .returning({ id: vendorMembers.userId })
      ).map((r) => r.id);
      await tx
        .insert(vendorMembers)
        .values({ vendorId: row.vendorId, userId: row.claimantId, role: 'owner', status: 'active', createdAt: now })
        .onConflictDoUpdate({ target: [vendorMembers.vendorId, vendorMembers.userId], set: { role: 'owner', status: 'active' } });
      await tx.update(teamInvites).set({ cancelledAt: now }).where(and(eq(teamInvites.vendorId, row.vendorId), isNull(teamInvites.usedAt), isNull(teamInvites.cancelledAt)));
      await tx.update(teamHandovers).set({ cancelledAt: now }).where(and(eq(teamHandovers.vendorId, row.vendorId), isNull(teamHandovers.usedAt), isNull(teamHandovers.cancelledAt)));
      domains = (await tx.delete(vendorDomains).where(and(eq(vendorDomains.vendorId, row.vendorId), ne(vendorDomains.addedBy, row.claimantId))).returning({ id: vendorDomains.id })).length;
      await syncSessionRules(tx, [...removed, row.claimantId]);
    }
    const status = outcome === 'move' ? 'moved' : 'kept';
    await tx.update(ownershipDisputes).set({ status, endedAt: now, decidedBy: who.id, note }).where(eq(ownershipDisputes.id, row.id));
    const files = await dropFiles(tx, eq(disputeFiles.disputeId, row.id), now);
    await audit(
      tx,
      { actorId: who.id, actorKind: 'staff', action: 'vendor.dispute_decided', target: `vendor:${row.vendorId}`, detail: { ref: row.ref, outcome: status, claimantId: row.claimantId, removed, domains, files, note } },
      now,
    );
    await emit(tx, 'vendor.dispute_decided', { id: row.id, vendorId: row.vendorId, leads }, now);
    return { kind: 'done', outcome: status } as DecideResult;
  });
}

// ---- Emails, privacy and retention ---------------------------------------------------------------------

/** When a decision last gave this business's pages to a new team. Nothing the old team set up may work after it. */
export async function teamReplacedAt(db: Db, vendorId: string): Promise<Date | null> {
  const [d] = await db.select({ at: ownershipDisputes.endedAt }).from(ownershipDisputes).where(and(eq(ownershipDisputes.vendorId, vendorId), eq(ownershipDisputes.status, 'moved'))).orderBy(desc(ownershipDisputes.endedAt)).limit(1);
  return d?.at ?? null;
}

async function disputeById(db: Db, id: string): Promise<DisputeRow | undefined> {
  return (await db.select().from(ownershipDisputes).where(eq(ownershipDisputes.id, id)).limit(1))[0];
}

export const disputeHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // F04 to the owners and admins, then F03 to both sides: one page takes everyone's documents.
  'vendor.dispute_opened': async (deps, p) => {
    const d = await disputeById(deps.db, String(p.id));
    const listing = d?.status === 'open' ? await listingById(deps.db, d.listingId) : undefined;
    if (!d || !listing) return;
    const base = { product: listing.name, business: listing.companyName, claimId: d.ref, path: `/business/claims/${d.ref}` };
    const due = emailDate(d.docsDueAt);
    for (const id of await repo.activeWithRoles(deps.db, d.vendorId, LEADS)) {
      const to = id === d.claimantId ? null : await recipientOf(deps, id);
      if (!to) continue;
      await sendEmail(deps, to.email, 'F04', { ...base, firstName: to.firstName });
      await sendEmail(deps, to.email, 'F03', { ...base, firstName: to.firstName, due });
    }
    const me = await recipientOf(deps, d.claimantId);
    if (me) await sendEmail(deps, me.email, 'F03', { ...base, firstName: me.firstName, due });
  },

  // F05 to the claimant, and to the owners and admins the business had when it was decided.
  'vendor.dispute_decided': async (deps, p) => {
    const d = await disputeById(deps.db, String(p.id));
    const listing = d && (d.status === 'kept' || d.status === 'moved') ? await listingById(deps.db, d.listingId) : undefined;
    if (!d || !listing) return;
    const moved = d.status === 'moved';
    const base = { product: listing.name, business: listing.companyName, claimId: d.ref, listingPath: `/business/listings/${listing.slug}` };
    const me = await recipientOf(deps, d.claimantId);
    if (me) await sendEmail(deps, me.email, 'F05', { ...base, firstName: me.firstName, yours: moved, hadAccess: false });
    for (const id of Array.isArray(p.leads) ? p.leads.map(String) : []) {
      const to = id === d.claimantId ? null : await recipientOf(deps, id);
      if (to) await sendEmail(deps, to.email, 'F05', { ...base, firstName: to.firstName, yours: !moved, hadAccess: true });
    }
  },

  'dispute.file_dropped': (deps, p) => deps.files.delete(String(p.storeKey)),
};

/** The disputes someone opened, for their data download. */
export async function disputesExport(deps: Pick<Deps, 'db'>, userId: string) {
  const rows = await deps.db.select().from(ownershipDisputes).where(eq(ownershipDisputes.claimantId, userId)).orderBy(asc(ownershipDisputes.createdAt));
  const names = new Map((await listingsByIds(deps.db, rows.map((r) => r.listingId))).map((l) => [l.id, l.name]));
  return rows.map((r) => ({ claim: r.ref, page: names.get(r.listingId) ?? null, whatYouWrote: r.reason, status: r.status, openedAt: r.createdAt.toISOString(), endedAt: r.endedAt?.toISOString() ?? null }));
}

/** Erasing an account: the disputes it opened go, with every document in them, and so do documents it sent for a business. */
export async function forgetDisputer(tx: Db, userId: string, now: Date): Promise<void> {
  const mine = (await tx.select({ id: ownershipDisputes.id }).from(ownershipDisputes).where(eq(ownershipDisputes.claimantId, userId))).map((r) => r.id);
  if (mine.length) await dropFiles(tx, inArray(disputeFiles.disputeId, mine), now);
  await dropFiles(tx, eq(disputeFiles.uploadedBy, userId), now);
  await tx.delete(ownershipDisputes).where(eq(ownershipDisputes.claimantId, userId));
}

/** A dispute's record goes a year after it ended. Its documents went the day it did. */
export async function sweepDisputes(deps: Pick<Deps, 'db' | 'now'>): Promise<{ ownershipDisputes: number }> {
  const cut = new Date(deps.now().getTime() - DISPUTE.keepDays * DAY);
  const gone = await deps.db.delete(ownershipDisputes).where(and(ne(ownershipDisputes.status, 'open'), lte(ownershipDisputes.endedAt, cut))).returning({ one: sql<number>`1` });
  return { ownershipDisputes: gone.length };
}
