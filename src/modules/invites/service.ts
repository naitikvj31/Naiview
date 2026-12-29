/** Review invites (section 17): one-time links a business sends through NaiView, and what happens to them. */
import { and, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { randomBytes, randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit } from '../../platform/store';
import { formatDate, maskEmail } from '../../platform/text';
import { isZone } from '../../platform/zone';
import { emailDate, sendEmail } from '../../views/email/send';
import { isListed, listingById, type ListingRow, listingsByIds } from '../catalog';
import { emailKey, emailKeyOf, recipientOf } from '../identity';
import { closedAmong, collectionClosedUntil } from '../vendors';
import { countLive, markInvited } from '../reviews';
import { checkMessage, type Customer, daytimeIn, fillMessage, INVITE, type Message, MSG, randomSample, readCustomers, shownStatus } from './domain';
import { inviteStop, pauseHandlers } from './pauses';
import { monthUse, noteUsage, sweepUsageNotices, usageHandlers } from './usage';
import { attachReview, endShareLinks, shareById, shareHandlers } from './share-service';
import { inviteBatches, inviteMessages, invitePauses, inviteSends, inviteStops, type LinkStatus, reviewLinks, shareLinkReviews } from './tables';

const DAY = 86_400_000;
export type LinkRow = typeof reviewLinks.$inferSelect;

const codeKey = (deps: Pick<Deps, 'keys'>, code: string) => deps.keys.hash('invite-code', code);

/** A new code for a link: the hash to store, and the code sealed for the email that carries it. */
async function freshCode(deps: Pick<Deps, 'keys'>): Promise<{ hash: string; sealed: string }> {
  const code = randomToken(15);
  return { hash: await codeKey(deps, code), sealed: await deps.keys.encrypt(code) };
}

// ---- Who may get an invite ------------------------------------------------------------------------------

/** Of these people, who asked for no invites and who already had 2 in 30 days. */
async function blocked(db: Db, hashes: string[], now: Date): Promise<{ stopped: Set<string>; full: Set<string> }> {
  const stopped = new Set<string>();
  const full = new Set<string>();
  for (let i = 0; i < hashes.length; i += 500) {
    const part = hashes.slice(i, i + 500);
    const [stops, sends] = await Promise.all([
      db.select({ h: inviteStops.emailHash }).from(inviteStops).where(inArray(inviteStops.emailHash, part)),
      db
        .select({ h: inviteSends.emailHash, n: count() })
        .from(inviteSends)
        .where(and(inArray(inviteSends.emailHash, part), gte(inviteSends.at, new Date(now.getTime() - 30 * DAY))))
        .groupBy(inviteSends.emailHash),
    ]);
    for (const s of stops) stopped.add(s.h);
    for (const s of sends) if (s.n >= INVITE.perPersonIn30Days) full.add(s.h);
  }
  return { stopped, full };
}

/** People with an open invite for this product. */
async function withOpenInvite(db: Db, listingId: string, hashes: string[], now: Date): Promise<Set<string>> {
  const open = new Set<string>();
  for (let i = 0; i < hashes.length; i += 500) {
    const rows = await db
      .select({ h: reviewLinks.emailHash })
      .from(reviewLinks)
      .where(and(eq(reviewLinks.listingId, listingId), eq(reviewLinks.status, 'open'), eq(reviewLinks.test, false), gt(reviewLinks.expiresAt, now), inArray(reviewLinks.emailHash, hashes.slice(i, i + 500))));
    for (const r of rows) if (r.h) open.add(r.h);
  }
  return open;
}

export { monthUse } from './usage';

// ---- Creating links ---------------------------------------------------------------------------------------

export interface Owner {
  listing: ListingRow;
  vendorId: string;
  by: string;
  /** The sender's time zone, for reminder times and the dates in invite emails. */
  zone: string;
  /**
   * Sent by an automation or an API key, not by a person pressing Send: `linkId` is fixed, so trying again can't send a
   * second one. `askedBefore` is a stricter limit of the caller's own, asked last. `within` runs in the send's transaction.
   */
  auto?: { linkId: string; automationId?: string; apiKeyId?: string; askedBefore?: () => Promise<boolean>; within?: (tx: Db) => Promise<void> };
}

/** Links that ran out still say "open"; close them so the person can be invited again. */
async function endExpired(db: Db, listingId: string, hashes: string[], now: Date): Promise<void> {
  for (let i = 0; i < hashes.length; i += 500) {
    await db
      .update(reviewLinks)
      .set({ status: 'ended', closedAt: now })
      .where(and(eq(reviewLinks.listingId, listingId), eq(reviewLinks.status, 'open'), lte(reviewLinks.expiresAt, now), inArray(reviewLinks.emailHash, hashes.slice(i, i + 500))));
  }
}

// ---- The business's own message (K07) -------------------------------------------------------------------

export type MessageRow = typeof inviteMessages.$inferSelect;

/** The message new links get: the newest saved one, or none for NaiView's own invite. */
export async function currentMessage(db: Db, listingId: string): Promise<MessageRow | null> {
  const [row] = await db.select().from(inviteMessages).where(eq(inviteMessages.listingId, listingId)).orderBy(desc(inviteMessages.createdAt), desc(inviteMessages.id)).limit(1);
  return row ?? null;
}

/**
 * Saves a new version. Links already sent keep the one they had. Each version is at least a millisecond after the
 * last, so two saves in the same millisecond still have a newest one.
 */
export async function saveMessage(deps: Deps, o: Owner, m: Message): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const last = await currentMessage(tx, o.listing.id);
    const at = last && last.createdAt >= now ? new Date(last.createdAt.getTime() + 1) : now;
    await tx.insert(inviteMessages).values({ id: uuidv7(at.getTime()), listingId: o.listing.id, createdBy: o.by, createdAt: at, ...m });
    await audit(tx, { actorId: o.by, actorKind: 'user', action: 'invites.message_saved', target: `listing:${o.listing.id}`, detail: { remindDays: m.remindDays } }, now);
  });
}

/** Writes the links and queues their emails, all or nothing. */
async function insertLinks(deps: Deps, o: Owner, people: (Customer & { hash: string })[], days: number, batchId: string | null): Promise<string[]> {
  const now = deps.now();
  const message = await currentMessage(deps.db, o.listing.id);
  const remindDays = message ? message.remindDays : INVITE.remindAfterDays;
  const rows = await Promise.all(
    people.map(async (p) => {
      const code = await freshCode(deps);
      return {
        row: {
          id: o.auto?.linkId ?? uuidv7(now.getTime()),
          listingId: o.listing.id,
          vendorId: o.vendorId,
          batchId,
          createdBy: o.by,
          codeHash: code.hash,
          emailHash: p.hash,
          emailEnc: await deps.keys.encrypt(p.email),
          firstNameEnc: await deps.keys.encrypt(p.firstName),
          zone: o.zone,
          messageId: message?.id ?? null,
          remindAt: remindDays === null ? null : new Date(now.getTime() + remindDays * DAY),
          createdAt: now,
          expiresAt: new Date(now.getTime() + days * DAY),
        },
        sealed: code.sealed,
      };
    }),
  );
  await deps.db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += 200) {
      const part = rows.slice(i, i + 200);
      await tx.insert(reviewLinks).values(part.map((r) => r.row));
      await tx.insert(inviteSends).values(part.map((r) => ({ emailHash: r.row.emailHash, at: now })));
    }
    for (const r of rows) await emit(tx, 'invite.send', { linkId: r.row.id, code: r.sealed, kind: 'E01' }, now);
    const actor = o.auto ? ({ actorId: null, actorKind: 'system' } as const) : ({ actorId: o.by, actorKind: 'user' } as const);
    await audit(tx, { ...actor, action: 'invites.sent', target: `listing:${o.listing.id}`, detail: { count: rows.length, batchId, ...(o.auto?.automationId ? { automationId: o.auto.automationId } : {}), ...(o.auto?.apiKeyId ? { apiKeyId: o.auto.apiKeyId } : {}) } }, now);
    await noteUsage(tx, deps, { vendorId: o.vendorId, listingId: o.listing.id }, now);
    await o.auto?.within?.(tx);
  });
  return rows.map((r) => r.row.id);
}

/** Which rule refused an invite, for callers that can't show the message as it is. */
export type InviteRefusal = 'paused' | 'closed' | 'plan' | 'stopped' | 'often' | 'open';
export type InviteResult = { kind: 'sent' } | { kind: 'refused'; message: string; why?: InviteRefusal; /** The plan's invites are used: the day more come. */ next?: Date };

/** One customer, from the form. */
export async function inviteOne(deps: Deps, o: Owner, person: Customer, days: number): Promise<InviteResult> {
  const now = deps.now();
  if (o.auto && (await linkOfListing(deps.db, o.listing.id, o.auto.linkId))) return { kind: 'sent' };
  const stop = await inviteStop(deps.db, o.vendorId, now);
  if (stop) return { kind: 'refused', message: MSG[stop.kind](formatDate(stop.until)), why: stop.kind };
  const hash = await emailKey(deps, person.email);
  const use = await monthUse(deps, o.vendorId, now);
  if (use.left < 1) return { kind: 'refused', message: MSG.none(formatDate(use.next)), why: 'plan', next: use.next };
  const { stopped, full } = await blocked(deps.db, [hash], now);
  if (stopped.has(hash)) return { kind: 'refused', message: MSG.stopped, why: 'stopped' };
  if (full.has(hash)) return { kind: 'refused', message: MSG.tooMany, why: 'often' };
  await endExpired(deps.db, o.listing.id, [hash], now);
  if ((await withOpenInvite(deps.db, o.listing.id, [hash], now)).size) return { kind: 'refused', message: MSG.open, why: 'open' };
  if (await o.auto?.askedBefore?.()) return { kind: 'refused', message: MSG.tooMany, why: 'often' };
  try {
    await insertLinks(deps, o, [{ ...person, hash }], days, null);
  } catch (err) {
    // Two clicks at once: the unique index lets only one open invite through.
    if ((await withOpenInvite(deps.db, o.listing.id, [hash], now)).size) return { kind: 'refused', message: MSG.open, why: 'open' };
    throw err;
  }
  return { kind: 'sent' };
}

/**
 * "Send me a test" goes to the person who asked, can't start a review, and doesn't use the plan. It shows the saved
 * message, or the words being written when they aren't saved yet.
 */
export async function sendTest(deps: Deps, o: Owner, draft?: Message): Promise<boolean> {
  const to = await recipientOf(deps, o.by);
  if (!to) return false;
  const now = deps.now();
  const code = await freshCode(deps);
  const id = uuidv7(now.getTime());
  const saved = draft ? null : await currentMessage(deps.db, o.listing.id);
  await deps.db.transaction(async (tx) => {
    await tx.insert(reviewLinks).values({
      id,
      listingId: o.listing.id,
      vendorId: o.vendorId,
      createdBy: o.by,
      codeHash: code.hash,
      emailHash: null,
      emailEnc: await deps.keys.encrypt(to.email),
      firstNameEnc: await deps.keys.encrypt(to.firstName),
      test: true,
      zone: o.zone,
      messageId: saved?.id ?? null,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 7 * DAY),
    });
    await emit(tx, 'invite.send', { linkId: id, code: code.sealed, kind: 'E05', ...(draft ? { message: draft } : {}) }, now);
  });
  return true;
}

// ---- Files ------------------------------------------------------------------------------------------------

export interface Check {
  id: string;
  fileName: string;
  rows: number;
  problems: { row: number; message: string }[];
  duplicates: number;
  stopped: number;
  full: number;
  open: number;
  ready: number;
  left: number;
  next: Date;
  createdAt: Date;
  /** The first person who'd get an invite, for the email preview. */
  sample: { firstName: string; email: string } | null;
  expires: Date;
}

/** Reads a file and keeps who could be invited, encrypted, for an hour. Nothing is sent. */
export async function checkFile(deps: Deps, o: Owner, fileName: string, text: string, own: string | null): Promise<{ kind: 'ok'; id: string } | { kind: 'bad'; message: string }> {
  const read = readCustomers(text, { own, staff: deps.config.staffDomain });
  if (!read.ok) return { kind: 'bad', message: read.message };
  const now = deps.now();
  const id = uuidv7(now.getTime());
  const counts = { rows: read.rows, duplicates: read.duplicates };
  await deps.db.insert(inviteBatches).values({
    id,
    listingId: o.listing.id,
    createdBy: o.by,
    fileName: fileName.replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 80) || 'customers.csv',
    rowsEnc: await deps.keys.encrypt(JSON.stringify({ customers: read.customers, problems: read.problems.slice(0, 200), problemCount: read.problems.length })),
    counts,
    createdAt: now,
  });
  return { kind: 'ok', id };
}

interface Draft {
  batch: typeof inviteBatches.$inferSelect;
  customers: Customer[];
  problems: { row: number; message: string }[];
  problemCount: number;
}

async function openDraft(deps: Deps, o: Owner, id: string): Promise<Draft | null> {
  const [batch] = await deps.db.select().from(inviteBatches).where(eq(inviteBatches.id, id)).limit(1);
  const fresh = batch && batch.createdAt.getTime() > deps.now().getTime() - INVITE.draftMinutes * 60_000;
  if (!batch || !fresh || batch.status !== 'draft' || !batch.rowsEnc || batch.listingId !== o.listing.id || batch.createdBy !== o.by) return null;
  const parsed = JSON.parse(await deps.keys.decrypt(batch.rowsEnc)) as Omit<Draft, 'batch'>;
  return { batch, ...parsed };
}

/** Who in the file would get an invite now, and why the others wouldn't. */
async function sortOut(deps: Deps, o: Owner, customers: Customer[]) {
  const now = deps.now();
  const hashed = await Promise.all(customers.map(async (c) => ({ ...c, hash: await emailKey(deps, c.email) })));
  const hashes = hashed.map((c) => c.hash);
  await endExpired(deps.db, o.listing.id, hashes, now);
  const [{ stopped, full }, open, use] = await Promise.all([blocked(deps.db, hashes, now), withOpenInvite(deps.db, o.listing.id, hashes, now), monthUse(deps, o.vendorId, now)]);
  const ready = hashed.filter((c) => !stopped.has(c.hash) && !full.has(c.hash) && !open.has(c.hash));
  return {
    ready,
    stopped: hashed.filter((c) => stopped.has(c.hash)).length,
    full: hashed.filter((c) => !stopped.has(c.hash) && full.has(c.hash)).length,
    open: hashed.filter((c) => !stopped.has(c.hash) && !full.has(c.hash) && open.has(c.hash)).length,
    use,
  };
}

export async function draftCheck(deps: Deps, o: Owner, id: string): Promise<Check | null> {
  const d = await openDraft(deps, o, id);
  if (!d) return null;
  const s = await sortOut(deps, o, d.customers);
  return {
    id,
    fileName: d.batch.fileName,
    rows: d.batch.counts.rows ?? 0,
    problems: d.problems,
    duplicates: d.batch.counts.duplicates ?? 0,
    stopped: s.stopped,
    full: s.full,
    open: s.open,
    ready: s.ready.length,
    left: s.use.left,
    next: s.use.next,
    createdAt: d.batch.createdAt,
    sample: s.ready[0] ? { firstName: s.ready[0].firstName, email: s.ready[0].email } : null,
    expires: new Date(deps.now().getTime() + INVITE.daysMax * DAY),
  };
}

/** Sends a checked file. Over the plan's limit, a random sample of the right size goes, so nobody picks who. */
export async function sendDraft(deps: Deps, o: Owner, id: string): Promise<{ kind: 'sent'; count: number } | { kind: 'gone' } | { kind: 'refused'; message: string }> {
  const d = await openDraft(deps, o, id);
  if (!d) return (await sentBefore(deps, o, id)) ? { kind: 'sent', count: 0 } : { kind: 'gone' };
  const stop = await inviteStop(deps.db, o.vendorId, deps.now());
  if (stop) return { kind: 'refused', message: MSG[stop.kind](formatDate(stop.until)) };
  const s = await sortOut(deps, o, d.customers);
  if (s.use.left < 1) return { kind: 'refused', message: MSG.none(formatDate(s.use.next)) };
  if (!s.ready.length) return { kind: 'refused', message: MSG.fileNothing };
  const pick = s.ready.length > s.use.left ? randomSample(s.ready, s.use.left, randomBelow) : s.ready;
  // Claim the draft first, so a second click can't send the file again.
  const claimed = await deps.db
    .update(inviteBatches)
    .set({ status: 'sent', sentAt: deps.now() })
    .where(and(eq(inviteBatches.id, id), eq(inviteBatches.status, 'draft')))
    .returning({ id: inviteBatches.id });
  if (!claimed.length) return { kind: 'sent', count: 0 };
  try {
    await insertLinks(deps, o, pick, INVITE.daysMax, id);
  } catch (err) {
    await deps.db.update(inviteBatches).set({ status: 'draft', sentAt: null }).where(eq(inviteBatches.id, id));
    throw err;
  }
  await deps.db
    .update(inviteBatches)
    .set({ rowsEnc: null, counts: { ...d.batch.counts, sent: pick.length } })
    .where(eq(inviteBatches.id, id));
  return { kind: 'sent', count: pick.length };
}

/** A second click on Send, after the first one went through. */
async function sentBefore(deps: Deps, o: Owner, id: string): Promise<boolean> {
  const [b] = await deps.db.select({ status: inviteBatches.status, listingId: inviteBatches.listingId, by: inviteBatches.createdBy }).from(inviteBatches).where(eq(inviteBatches.id, id)).limit(1);
  return !!b && b.status === 'sent' && b.listingId === o.listing.id && b.by === o.by;
}

function randomBelow(max: number): number {
  // Rejection sampling over 32 bits: no bias towards the start of the list.
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  for (;;) {
    const b = randomBytes(4);
    const n = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
    if (n < limit) return n % max;
  }
}

// ---- The business's list ----------------------------------------------------------------------------------

export interface LinkView {
  id: string;
  firstName: string;
  email: string;
  createdAt: Date;
  expiresAt: Date;
  status: 'sent' | 'opened' | LinkStatus;
  resendsLeft: number;
}

export async function linksOf(deps: Deps, listingId: string, limit = 100): Promise<LinkView[]> {
  const now = deps.now();
  const rows = await deps.db
    .select()
    .from(reviewLinks)
    .where(and(eq(reviewLinks.listingId, listingId), eq(reviewLinks.test, false)))
    .orderBy(desc(reviewLinks.createdAt))
    .limit(limit);
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      firstName: r.firstNameEnc ? await deps.keys.decrypt(r.firstNameEnc) : 'Customer',
      email: r.emailEnc ? maskEmail(await deps.keys.decrypt(r.emailEnc)) : 'removed after 30 days',
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      status: shownStatus(r, now),
      resendsLeft: INVITE.resendsMax - r.resends,
    })),
  );
}

export async function statsOf(db: Db, listingId: string, now: Date): Promise<{ sent: number; opened: number; used: number; ended: number }> {
  const [row] = await db
    .select({
      sent: count(),
      opened: sql<number>`count(*) filter (where ${reviewLinks.openedAt} is not null)`.mapWith(Number),
      used: sql<number>`count(*) filter (where ${reviewLinks.status} = 'used')`.mapWith(Number),
      ended: sql<number>`count(*) filter (where ${reviewLinks.status} = 'ended' or (${reviewLinks.status} = 'open' and ${reviewLinks.expiresAt} <= ${now.toISOString()}::timestamptz))`.mapWith(Number),
    })
    .from(reviewLinks)
    .where(and(eq(reviewLinks.listingId, listingId), eq(reviewLinks.test, false), gte(reviewLinks.createdAt, new Date(now.getTime() - 30 * DAY))));
  return { sent: row?.sent ?? 0, opened: row?.opened ?? 0, used: row?.used ?? 0, ended: row?.ended ?? 0 };
}

export interface Funnel {
  sent: number;
  opened: number;
  used: number;
  published: number;
}

/**
 * One-time links sent from `from` (and before `until`, when given), and how far each got: the same records and rules
 * as the counts on Invite customers. Published means the review the link led to is live now.
 */
export async function linkFunnel(db: Db, listingId: string, from: Date, until?: Date): Promise<Funnel> {
  const rows = await db
    .select({ openedAt: reviewLinks.openedAt, status: reviewLinks.status, reviewId: reviewLinks.usedReviewId })
    .from(reviewLinks)
    .where(and(eq(reviewLinks.listingId, listingId), eq(reviewLinks.test, false), gte(reviewLinks.createdAt, from), until ? lt(reviewLinks.createdAt, until) : undefined));
  const used = rows.filter((r) => r.status === 'used');
  return {
    sent: rows.length,
    opened: rows.filter((r) => r.openedAt).length,
    used: used.length,
    published: await countLive(db, used.flatMap((r) => (r.reviewId ? [r.reviewId] : []))),
  };
}

/** Which of these reviews came from a one-time invite, and which from a review link or QR code. */
export async function invitedWays(db: Db, reviewIds: string[]): Promise<{ emails: Set<string>; links: Set<string> }> {
  if (!reviewIds.length) return { emails: new Set(), links: new Set() };
  const [emails, links] = await Promise.all([
    db.select({ id: reviewLinks.usedReviewId }).from(reviewLinks).where(inArray(reviewLinks.usedReviewId, reviewIds)),
    db.select({ id: shareLinkReviews.reviewId }).from(shareLinkReviews).where(inArray(shareLinkReviews.reviewId, reviewIds)),
  ]);
  return { emails: new Set(emails.flatMap((r) => (r.id ? [r.id] : []))), links: new Set(links.map((r) => r.id)) };
}

/** Whether this person got an invite for this product since then. Names go 30 days after a link ends, so older ones may not be found. */
export async function invitedSince(db: Db, listingId: string, emailHash: string, since: Date): Promise<boolean> {
  const rows = await db
    .select({ id: reviewLinks.id })
    .from(reviewLinks)
    .where(and(eq(reviewLinks.listingId, listingId), eq(reviewLinks.emailHash, emailHash), eq(reviewLinks.test, false), gte(reviewLinks.createdAt, since)))
    .limit(1);
  return rows.length > 0;
}

/** One invite this business sent, for its own system: how far it got, and nothing that leads to the customer or the review. */
export async function inviteState(db: Db, vendorId: string, id: string, now: Date): Promise<{ listingId: string; state: 'sent' | 'opened' | 'closed'; sentAt: Date; expiresAt: Date } | null> {
  const [l] = await db.select().from(reviewLinks).where(and(eq(reviewLinks.id, id), eq(reviewLinks.vendorId, vendorId), eq(reviewLinks.test, false))).limit(1);
  if (!l) return null;
  const s = shownStatus(l, now);
  // "Used" beside a review that has just appeared would name its writer.
  return { listingId: l.listingId, state: s === 'sent' || s === 'opened' ? s : 'closed', sentAt: l.createdAt, expiresAt: l.expiresAt };
}

async function linkOfListing(db: Db, listingId: string, id: string): Promise<LinkRow | undefined> {
  const [row] = await db.select().from(reviewLinks).where(and(eq(reviewLinks.id, id), eq(reviewLinks.listingId, listingId), eq(reviewLinks.test, false))).limit(1);
  return row;
}

/** Sends the invite again with a new code. The last two emails' links both work; older ones stop. */
export async function resend(deps: Deps, o: Owner, id: string): Promise<InviteResult | null> {
  const now = deps.now();
  const link = await linkOfListing(deps.db, o.listing.id, id);
  if (!link || shownStatus(link, now) === 'ended' || link.status !== 'open' || !link.emailHash) return null;
  if (link.resends >= INVITE.resendsMax) return { kind: 'refused', message: 'This invite has been sent twice, the most it can be.' };
  const stop = await inviteStop(deps.db, o.vendorId, now);
  if (stop) return { kind: 'refused', message: MSG[stop.kind](formatDate(stop.until)) };
  const { stopped, full } = await blocked(deps.db, [link.emailHash], now);
  if (stopped.has(link.emailHash)) return { kind: 'refused', message: MSG.stopped };
  if (full.has(link.emailHash)) return { kind: 'refused', message: MSG.tooMany };
  const code = await freshCode(deps);
  await deps.db.transaction(async (tx) => {
    await tx
      .update(reviewLinks)
      .set({ prevCodeHash: link.codeHash, codeHash: code.hash, resends: link.resends + 1 })
      .where(and(eq(reviewLinks.id, id), eq(reviewLinks.resends, link.resends)));
    await tx.insert(inviteSends).values({ emailHash: link.emailHash!, at: now });
    await emit(tx, 'invite.send', { linkId: id, code: code.sealed, kind: 'E01' }, now);
    await audit(tx, { actorId: o.by, actorKind: 'user', action: 'invite.resent', target: `invite:${id}`, detail: {} }, now);
  });
  return { kind: 'sent' };
}

export async function cancel(deps: Deps, o: Owner, id: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(reviewLinks)
      .set({ status: 'cancelled', cancelledBy: 'business', closedAt: now })
      .where(and(eq(reviewLinks.id, id), eq(reviewLinks.listingId, o.listing.id), eq(reviewLinks.status, 'open'), eq(reviewLinks.test, false)))
      .returning({ id: reviewLinks.id });
    if (rows.length) await audit(tx, { actorId: o.by, actorKind: 'user', action: 'invite.cancelled', target: `invite:${id}`, detail: {} }, now);
    return rows.length > 0;
  });
}

// ---- The customer's side ----------------------------------------------------------------------------------

export interface Opened {
  link: LinkRow;
  listing: ListingRow;
  email: string;
  /** What the page shows: the invite, or why it can't be used. */
  state: 'open' | 'used' | 'ended' | 'cancelled' | 'closed';
}

/** Finds a link by its code, newest or the one before. */
export async function byCode(deps: Deps, code: string): Promise<Opened | null> {
  const h = await codeKey(deps, code);
  const [link] = await deps.db.select().from(reviewLinks).where(or(eq(reviewLinks.codeHash, h), eq(reviewLinks.prevCodeHash, h))).limit(1);
  return link ? describe(deps, link) : null;
}

export async function byId(deps: Deps, id: string): Promise<Opened | null> {
  const [link] = await deps.db.select().from(reviewLinks).where(eq(reviewLinks.id, id)).limit(1);
  return link ? describe(deps, link) : null;
}

async function describe(deps: Deps, link: LinkRow): Promise<Opened | null> {
  const listing = await listingById(deps.db, link.listingId);
  if (!listing || !link.emailEnc) return null;
  const s = shownStatus(link, deps.now());
  const open = s === 'sent' || s === 'opened';
  const state = !open ? s : listing.vendorId && (await collectionClosedUntil(deps.db, listing.vendorId, deps.now())) ? 'closed' : 'open';
  return { link, listing, email: await deps.keys.decrypt(link.emailEnc), state };
}

/** Whether the signed-in person is the one the link was sent to. */
export async function isFor(deps: Deps, link: LinkRow, userId: string): Promise<boolean> {
  if (link.test) return false;
  const mine = await emailKeyOf(deps, userId);
  return !!mine && mine === link.emailHash;
}

export async function markOpened(deps: Deps, id: string): Promise<void> {
  await deps.db.update(reviewLinks).set({ openedAt: deps.now() }).where(and(eq(reviewLinks.id, id), isNull(reviewLinks.openedAt), eq(reviewLinks.status, 'open')));
}

/** An invite still open for this person, for their reviews page (R01). */
export interface Waiting {
  id: string;
  product: string;
  company: string;
  invitedAt: Date;
  expiresAt: Date;
}

/** Open invites sent to the person's own email, newest first. Test sends and paused products are left out. */
export async function waitingFor(deps: Deps, userId: string): Promise<Waiting[]> {
  const mine = await emailKeyOf(deps, userId);
  if (!mine) return [];
  const rows = await deps.db
    .select()
    .from(reviewLinks)
    .where(and(eq(reviewLinks.emailHash, mine), eq(reviewLinks.status, 'open'), eq(reviewLinks.test, false), gt(reviewLinks.expiresAt, deps.now())))
    .orderBy(desc(reviewLinks.createdAt))
    .limit(INVITE.waitingShown);
  const byId = new Map((await listingsByIds(deps.db, [...new Set(rows.map((r) => r.listingId))])).map((l) => [l.id, l]));
  const closed = await closedAmong(deps.db, [...new Set(rows.map((r) => r.vendorId))], deps.now());
  return rows.flatMap((r) => {
    const l = byId.get(r.listingId);
    return l && isListed(l) && !closed.has(r.vendorId) ? [{ id: r.id, product: l.name, company: l.companyName, invitedAt: r.createdAt, expiresAt: r.expiresAt }] : [];
  });
}

/** "This isn't my link": nobody can use it now, and the business sees it as cancelled. */
export async function disown(deps: Deps, id: string): Promise<void> {
  const now = deps.now();
  await deps.db.update(reviewLinks).set({ status: 'cancelled', cancelledBy: 'customer', closedAt: now }).where(and(eq(reviewLinks.id, id), eq(reviewLinks.status, 'open')));
}

// ---- Stopping invites -------------------------------------------------------------------------------------

/** A link in every invite email that stops invites from every business. The signature is the only key. */
async function stopPath(deps: Pick<Deps, 'keys'>, emailHash: string): Promise<string> {
  return `/invites/stop/${emailHash}.${await deps.keys.sign('invite-stop', emailHash)}`;
}

export async function readStop(deps: Pick<Deps, 'keys'>, token: string): Promise<string | null> {
  const m = /^([0-9a-f]{64})\.([0-9a-f]{32})$/.exec(token);
  return m && (await deps.keys.verify('invite-stop', m[1]!, m[2]!)) ? m[1]! : null;
}

/** True when this address wasn't stopped before. Only a stop from an email link sends E06: the account page shows the result itself. */
export async function stopInvites(deps: Deps, emailHash: string, tell = true): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const fresh = await tx.insert(inviteStops).values({ emailHash, at: now }).onConflictDoNothing().returning({ h: inviteStops.emailHash });
    // Reminders stop too: every open invite to this person closes.
    await tx.update(reviewLinks).set({ status: 'cancelled', cancelledBy: 'customer', closedAt: now }).where(and(eq(reviewLinks.emailHash, emailHash), eq(reviewLinks.status, 'open')));
    if (fresh.length && tell) await emit(tx, 'invite.stopped', { emailHash }, now);
    return fresh.length > 0;
  });
}

// ---- Review invites in your account -----------------------------------------------------------------------

/** When the signed-in person stopped invites, or null while businesses may invite them. */
export async function stoppedOn(deps: Pick<Deps, 'db'>, userId: string): Promise<Date | null> {
  const h = await emailKeyOf(deps, userId);
  if (!h) return null;
  const [s] = await deps.db.select({ at: inviteStops.at }).from(inviteStops).where(eq(inviteStops.emailHash, h)).limit(1);
  return s?.at ?? null;
}

/** Signed in proves the address is theirs, which the hash in a stop link alone can't. */
export async function setInvites(deps: Deps, userId: string, on: boolean): Promise<void> {
  const h = await emailKeyOf(deps, userId);
  if (!h) return;
  const now = deps.now();
  if (!on) await stopInvites(deps, h, false);
  await deps.db.transaction(async (tx) => {
    if (on) await tx.delete(inviteStops).where(eq(inviteStops.emailHash, h));
    await audit(tx, { actorId: userId, actorKind: 'user', action: on ? 'invites.allowed' : 'invites.stopped', target: `user:${userId}`, detail: {} }, now);
  });
}

/** review-invites.json in a data copy: what businesses sent this person, while we still keep it. */
export async function invitesExport(deps: Pick<Deps, 'db'>, userId: string) {
  const h = await emailKeyOf(deps, userId);
  if (!h) return { invitesStoppedAt: null, invites: [] };
  const [stop] = await deps.db.select({ at: inviteStops.at }).from(inviteStops).where(eq(inviteStops.emailHash, h)).limit(1);
  const links = await deps.db.select().from(reviewLinks).where(and(eq(reviewLinks.emailHash, h), eq(reviewLinks.test, false))).orderBy(desc(reviewLinks.createdAt), desc(reviewLinks.id));
  const invites = [];
  for (const l of links) {
    const listing = await listingById(deps.db, l.listingId);
    invites.push({
      business: listing?.companyName ?? null,
      product: listing?.name ?? null,
      sentAt: l.createdAt,
      worksUntil: l.expiresAt,
      status: l.status,
      cancelledBy: l.cancelledBy,
      openedAt: l.openedAt,
      remindedAt: l.remindedAt,
      usedAt: l.usedAt,
      closedAt: l.closedAt,
    });
  }
  return { invitesStoppedAt: stop?.at ?? null, invites };
}

/** Account erasure: open invites close and the name and email go now, not 30 days later. A stop stays, as a hash, or invites could start again. */
export async function forgetInvitee(db: Db, emailHash: string, now: Date): Promise<number> {
  await db.update(reviewLinks).set({ status: 'cancelled', cancelledBy: 'customer', closedAt: now }).where(and(eq(reviewLinks.emailHash, emailHash), eq(reviewLinks.status, 'open')));
  const gone = await db
    .update(reviewLinks)
    .set({ emailEnc: null, firstNameEnc: null, emailHash: null, scrubbedAt: now })
    .where(eq(reviewLinks.emailHash, emailHash))
    .returning({ id: reviewLinks.id });
  return gone.length;
}

// ---- Emails, reviews and housekeeping ---------------------------------------------------------------------

type Handler = (deps: Deps, p: Record<string, unknown>) => Promise<void>;

/** The words an invite email uses: a test's draft, checked again, else the link's saved message, else none. */
async function messageFor(deps: Deps, link: LinkRow, draft: unknown): Promise<Pick<Message, 'subject' | 'body' | 'signOff'> | null> {
  if (draft && typeof draft === 'object') {
    const d = draft as Record<string, unknown>;
    const checked = checkMessage({ subject: String(d.subject ?? ''), body: String(d.body ?? ''), signOff: String(d.signOff ?? ''), remind: false, remindDays: '' });
    if (checked.ok) return checked.value;
  }
  if (!link.messageId) return null;
  const [row] = await deps.db.select().from(inviteMessages).where(eq(inviteMessages.id, link.messageId)).limit(1);
  return row ?? null;
}

export const invitesHandlers: Record<string, Handler> = {
  ...pauseHandlers,
  ...shareHandlers,
  ...usageHandlers,
  'invite.send': async (deps, p) => {
    const [link] = await deps.db.select().from(reviewLinks).where(eq(reviewLinks.id, String(p.linkId))).limit(1);
    if (!link || !link.emailEnc || !link.firstNameEnc || (link.status !== 'open' && !link.test)) return;
    const listing = await listingById(deps.db, link.listingId);
    if (!listing) return;
    const code = await deps.keys.decrypt(String(p.code));
    const email = await deps.keys.decrypt(link.emailEnc);
    const v = {
      firstName: await deps.keys.decrypt(link.firstNameEnc),
      business: listing.companyName,
      product: listing.name,
      expires: emailDate(link.expiresAt),
      reviewPath: `/r/${code}`,
      stopPath: link.emailHash ? await stopPath(deps, link.emailHash) : '/privacy',
      message: undefined as { subject: string; before: string; after: string; signOff: string } | undefined,
    };
    const m = await messageFor(deps, link, p.message);
    if (m) v.message = { ...fillMessage(m, v), signOff: m.signOff };
    if (p.kind === 'E05') await sendEmail(deps, email, 'E05', v);
    else if (p.kind === 'E03') await sendEmail(deps, email, 'E03', { ...v, sent: emailDate(link.createdAt) });
    else await sendEmail(deps, email, 'E01', v);
  },
  // E06, to the address the newest invite went to. None left after the 30-day clean-up: then there is nobody to tell.
  'invite.stopped': async (deps, p) => {
    const emailHash = String(p.emailHash);
    const [stop] = await deps.db.select({ at: inviteStops.at }).from(inviteStops).where(eq(inviteStops.emailHash, emailHash)).limit(1);
    if (!stop) return;
    const [link] = await deps.db
      .select({ emailEnc: reviewLinks.emailEnc, firstNameEnc: reviewLinks.firstNameEnc })
      .from(reviewLinks)
      .where(and(eq(reviewLinks.emailHash, emailHash), isNotNull(reviewLinks.emailEnc), isNotNull(reviewLinks.firstNameEnc)))
      .orderBy(desc(reviewLinks.createdAt))
      .limit(1);
    if (!link?.emailEnc || !link.firstNameEnc) return;
    await sendEmail(deps, await deps.keys.decrypt(link.emailEnc), 'E06', { firstName: await deps.keys.decrypt(link.firstNameEnc) });
  },
  // A review sent from an invite counts as invited only if its writer is the person the business invited. One sent
  // from a review link counts while that link works, whoever opened it: the link was shared for anyone.
  'review.submitted': async (deps, p) => {
    if (typeof p.invite !== 'string' || typeof p.authorId !== 'string' || typeof p.reviewId !== 'string') return;
    const [link] = await deps.db.select().from(reviewLinks).where(eq(reviewLinks.id, p.invite)).limit(1);
    if (!link) {
      const share = await shareById(deps, p.invite);
      if (share && share.listingId === p.listingId && !(await collectionClosedUntil(deps.db, share.vendorId, deps.now()))) await attachReview(deps, share, p.reviewId);
      return;
    }
    if (link.listingId !== p.listingId || !(await isFor(deps, link, p.authorId))) return;
    const now = deps.now();
    // Sent after collection closed, from a page opened before: the review stands, but not as invited.
    if (link.status === 'open' && (await collectionClosedUntil(deps.db, link.vendorId, now))) return;
    if (link.status === 'open' && link.expiresAt > now) {
      const took = await deps.db
        .update(reviewLinks)
        .set({ status: 'used', usedAt: now, usedReviewId: p.reviewId, closedAt: now })
        .where(and(eq(reviewLinks.id, link.id), eq(reviewLinks.status, 'open')))
        .returning({ id: reviewLinks.id });
      if (!took.length) return;
    } else if (!(link.status === 'used' && link.usedReviewId === p.reviewId)) return;
    await markInvited(deps, p.reviewId, link.id);
  },
};

/** Hourly: close links that ran out, send due reminders in daytime, and forget what is no longer needed. */
export async function sweepInvites(deps: Deps): Promise<Record<string, number>> {
  const { db } = deps;
  const now = deps.now();
  const ended = await db
    .update(reviewLinks)
    .set({ status: 'ended', closedAt: now })
    .where(and(eq(reviewLinks.status, 'open'), lte(reviewLinks.expiresAt, now)))
    .returning({ id: reviewLinks.id });

  let reminded = 0;
  const dueNow = and(
    eq(reviewLinks.status, 'open'),
    eq(reviewLinks.test, false),
    isNull(reviewLinks.openedAt),
    isNull(reviewLinks.remindedAt),
    lte(reviewLinks.remindAt, now),
    gt(reviewLinks.expiresAt, new Date(now.getTime() + DAY)),
  );
  // Only where it's daytime now. A link has at least a day left, so its zone's daytime comes round before it ends.
  const zones = (await db.selectDistinct({ zone: reviewLinks.zone }).from(reviewLinks).where(dueNow)).map((r) => r.zone).filter((z) => isZone(z) && daytimeIn(now, z));
  if (zones.length) {
    const due = await db
      .select()
      .from(reviewLinks)
      .where(and(dueNow, inArray(reviewLinks.zone, zones)))
      .limit(500);
    const { stopped, full } = await blocked(db, due.map((l) => l.emailHash!).filter(Boolean), now);
    const paused = new Set((await db.select({ v: invitePauses.vendorId }).from(invitePauses).where(gt(invitePauses.until, now))).map((r) => r.v));
    for (const v of await closedAmong(db, [...new Set(due.map((l) => l.vendorId))], now)) paused.add(v);
    for (const link of due) {
      const h = link.emailHash;
      // A paused or closed business's reminder is dropped, not kept for later: the invite went out before the case.
      if (!h || stopped.has(h) || full.has(h) || paused.has(link.vendorId)) {
        await db.update(reviewLinks).set({ remindedAt: now }).where(eq(reviewLinks.id, link.id));
        continue;
      }
      const code = await freshCode(deps);
      await db.transaction(async (tx) => {
        await tx.update(reviewLinks).set({ remindedAt: now, prevCodeHash: link.codeHash, codeHash: code.hash }).where(eq(reviewLinks.id, link.id));
        await tx.insert(inviteSends).values({ emailHash: h, at: now });
        await emit(tx, 'invite.send', { linkId: link.id, code: code.sealed, kind: 'E03' }, now);
      });
      full.add(h);
      reminded++;
    }
  }

  const scrubbed = await db
    .update(reviewLinks)
    .set({ emailEnc: null, firstNameEnc: null, emailHash: null, scrubbedAt: now })
    .where(and(isNull(reviewLinks.scrubbedAt), or(eq(reviewLinks.test, true), sql`${reviewLinks.status} <> 'open'`), sql`coalesce(${reviewLinks.closedAt}, ${reviewLinks.expiresAt}) <= ${new Date(now.getTime() - INVITE.scrubAfterDays * DAY).toISOString()}::timestamptz`))
    .returning({ id: reviewLinks.id });
  const drafts = await db
    .delete(inviteBatches)
    .where(and(eq(inviteBatches.status, 'draft'), lte(inviteBatches.createdAt, new Date(now.getTime() - INVITE.draftMinutes * 60_000))))
    .returning({ id: inviteBatches.id });
  const sends = await db
    .delete(inviteSends)
    .where(lte(inviteSends.at, new Date(now.getTime() - 31 * DAY)))
    .returning({ one: sql<number>`1` });
  return {
    invitesEnded: ended.length,
    invitesReminded: reminded,
    invitesScrubbed: scrubbed.length,
    inviteDrafts: drafts.length,
    inviteSends: sends.length,
    reviewLinksEnded: await endShareLinks(deps),
    usageNotices: await sweepUsageNotices(db, now),
  };
}
