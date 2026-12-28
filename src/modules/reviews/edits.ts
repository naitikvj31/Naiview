/**
 * Editing a published review (section 53, screen K09). The live review stays up until an edit passes the same checks as a
 * new review; only then do its stars and words change. Earlier versions are for the writer and moderators.
 */
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { listingById, type ListingRow } from '../catalog';
import { notify, recipientOf } from '../identity';
import { networkKind, scoreReview } from '../trust';
import { COPY_NOTE, DESK, EDIT_WINDOW_DAYS, type EditForm, EDITS_ALLOWED, partsDown, reviewRef, STARS_AFTER_REPLY_DAYS, validateEdit } from './domain';
import * as repo from './repo';
import type { ReplyRow, ReviewRow } from './repo';
import { signalsFor } from './signals';
import { type EditStatus, reviewEdits, reviewQueue, type ReviewWords } from './tables';

export type EditRow = typeof reviewEdits.$inferSelect;

const DAY = 86_400_000;
const OPEN: EditStatus[] = ['checking', 'in_review'];

const wordsOf = (r: Pick<ReviewRow, 'rating' | 'likesText' | 'dislikesText'>): ReviewWords => ({ rating: r.rating, likes: r.likesText, dislikes: r.dislikesText });

export interface EditState {
  /** Newest first. */
  edits: EditRow[];
  /** The edit still being checked, if any. A new one replaces it. */
  open: EditRow | null;
  /** When the next edit is allowed, if the limit is used up now. */
  opensAt: Date | null;
}

export async function editState(db: Db, reviewId: string, now: Date): Promise<EditState> {
  const edits = await db.select().from(reviewEdits).where(eq(reviewEdits.reviewId, reviewId)).orderBy(desc(reviewEdits.createdAt));
  const since = now.getTime() - EDIT_WINDOW_DAYS * DAY;
  const recent = edits.filter((e) => e.createdAt.getTime() >= since);
  const oldest = recent.at(-1);
  return {
    edits,
    open: edits.find((e) => OPEN.includes(e.status)) ?? null,
    opensAt: recent.length >= EDITS_ALLOWED && oldest ? new Date(oldest.createdAt.getTime() + EDIT_WINDOW_DAYS * DAY) : null,
  };
}

export type EditResult =
  | { kind: 'sent'; status: EditStatus }
  | { kind: 'invalid'; errors: FieldError[] }
  | { kind: 'offered' }
  | { kind: 'limit'; opensAt: Date }
  | { kind: 'rate_limited'; retryAfterSec: number }
  | { kind: 'gone' };

interface Sending {
  viewer: Viewer;
  review: ReviewRow;
  listing: ListingRow;
  reply: ReplyRow | undefined;
  form: EditForm;
  ipPrefix: string;
  network: { asn: number | null; country: string | null };
  deviceId: string | null;
  /** Businesses the writer is on the team of, or asking to join. */
  teams: string[];
}

/** Shares the hourly limit with sending reviews, so edits are no way around it. */
const SENDS_PER_HOUR = 3;

export async function sendEdit(deps: Deps, input: Sending): Promise<EditResult> {
  const { db, keys } = deps;
  const { viewer, review, listing } = input;
  const now = deps.now();
  if (review.status !== 'published' || review.authorId !== viewer.id) return { kind: 'gone' };

  const checked = validateEdit(input.form, wordsOf(review), listing.companyName);
  if (!checked.ok && 'offered' in checked) {
    await audit(db, { actorId: viewer.id, actorKind: 'user', action: 'review.edit_refused', target: `review:${review.id}`, detail: { why: 'business_offered' } }, now);
    return { kind: 'offered' };
  }
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  const { opensAt } = await editState(db, review.id, now);
  if (opensAt) return { kind: 'limit', opensAt };
  const limit = await hitLimit(db, `review-submit:${viewer.id}`, SENDS_PER_HOUR, 3600, now);
  if (!limit.ok) return { kind: 'rate_limited', retryAfterSec: limit.retryAfterSec };

  const edit = checked.value;
  const repliedLately = input.reply && now.getTime() - input.reply.createdAt.getTime() <= STARS_AFTER_REPLY_DAYS * DAY;
  const personFirst = repliedLately && edit.rating > review.rating ? 'stars_after_reply' : partsDown(review).length ? 'part_down' : null;
  const id = uuidv7(now.getTime());
  await db.transaction(async (tx) => {
    await tx.update(reviewEdits).set({ status: 'replaced', decidedAt: now }).where(and(eq(reviewEdits.reviewId, review.id), inArray(reviewEdits.status, OPEN)));
    await tx.delete(reviewQueue).where(and(eq(reviewQueue.reviewId, review.id), eq(reviewQueue.kind, 'edit')));
    await tx.insert(reviewEdits).values({
      id,
      reviewId: review.id,
      authorId: viewer.id,
      status: 'checking',
      reason: edit.reason,
      rating: edit.rating,
      likesText: edit.likes,
      dislikesText: edit.dislikes,
      before: wordsOf(review),
      personFirst,
      createdAt: now,
    });
    await tx.insert(reviewQueue).values({ reviewId: review.id, kind: 'edit', dueAt: new Date(now.getTime() + DESK.dueHours * 3_600_000), createdAt: now });
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'review.edit_sent', target: `review:${review.id}`, detail: { edit: id, reason: edit.reason } }, now);
  });

  const scored = {
    id: review.id,
    listing,
    viewer,
    words: { title: review.title, likes: edit.likes, dislikes: edit.dislikes, problem: review.problemText, rating: edit.rating, recommend: review.recommendScore },
    ipPrefixHash: await keys.hash('ip-prefix', input.ipPrefix),
    network: networkKind(input.network.asn, input.network.country),
    deviceHash: input.deviceId ? await keys.hash('device', input.deviceId) : null,
    formSeconds: null,
    teams: input.teams,
  };
  try {
    const status = await db.transaction(async (tx): Promise<EditStatus> => {
      const fresh = await repo.lockReview(tx, review.id);
      const [mine] = await tx.select({ status: reviewEdits.status }).from(reviewEdits).where(eq(reviewEdits.id, id)).limit(1);
      // Closed since it was sent, by a copyright notice or a report: it was written from words that are down now.
      if (!fresh || !mine || !OPEN.includes(mine.status)) return 'rejected';
      const result = await scoreReview(deps, tx, review.id, await signalsFor(deps, tx, scored));
      const to: EditStatus = result.decision === 'published' && personFirst ? 'in_review' : result.decision === 'published' ? 'published' : result.decision === 'rejected' ? 'rejected' : 'in_review';
      await tx.update(reviewEdits).set({ riskScore: result.score, reasonCodes: result.reasons.map((x) => x.code) }).where(eq(reviewEdits.id, id));
      if (to === 'published') return (await applyEdit(tx, { review: fresh, editId: id, by: null, company: listing.companyName }, now)) ? 'published' : 'rejected';
      if (to === 'rejected') {
        await closeEdit(tx, { reviewId: review.id, editId: id, status: 'rejected', by: null }, now);
        return 'rejected';
      }
      await tx.update(reviewEdits).set({ status: 'in_review' }).where(eq(reviewEdits.id, id));
      if (result.score > DESK.seniorRisk) await tx.update(reviewQueue).set({ senior: true }).where(eq(reviewQueue.reviewId, review.id));
      return 'in_review';
    });
    return { kind: 'sent', status };
  } catch (err) {
    // Left "checking" and in the queue: a person decides it.
    deps.log('error', 'edit screening failed; left for a person', { reviewId: review.id, error: String(err) });
    return { kind: 'sent', status: 'checking' };
  }
}

async function closeEdit(tx: Db, e: { reviewId: string; editId: string; status: 'published' | 'rejected'; by: string | null }, now: Date): Promise<void> {
  await tx.update(reviewEdits).set({ status: e.status, decidedBy: e.by, decidedAt: now }).where(eq(reviewEdits.id, e.editId));
  await tx.delete(reviewQueue).where(and(eq(reviewQueue.reviewId, e.reviewId), eq(reviewQueue.kind, 'edit')));
}

/** The review left "published" (hidden, removed or appealed): an edit to it can no longer go live, so it closes. */
export async function closeOpenEdit(tx: Db, reviewId: string, now: Date): Promise<void> {
  await tx.update(reviewEdits).set({ status: 'rejected', decidedAt: now }).where(and(eq(reviewEdits.reviewId, reviewId), inArray(reviewEdits.status, OPEN)));
  await tx.delete(reviewQueue).where(and(eq(reviewQueue.reviewId, reviewId), eq(reviewQueue.kind, 'edit')));
}

/**
 * The edit becomes the live review, if the review is still live. Returns false when it no longer is. `review` is the row
 * as locked by this transaction: a part taken down for copyright keeps its note, whatever the edit says.
 */
async function applyEdit(tx: Db, a: { review: ReviewRow; editId: string; by: string | null; company: string }, now: Date): Promise<boolean> {
  const [edit] = await tx.select().from(reviewEdits).where(eq(reviewEdits.id, a.editId)).limit(1);
  if (!edit) return false;
  const live = await repo.updateIfStatus(tx, a.review.id, 'published', {
    rating: edit.rating,
    likesText: a.review.likesText === COPY_NOTE ? COPY_NOTE : edit.likesText,
    dislikesText: a.review.dislikesText === COPY_NOTE ? COPY_NOTE : edit.dislikesText,
    editedAt: now,
    editAskedBy: edit.reason === 'asked' ? a.company : null,
    updatedAt: now,
  });
  await closeEdit(tx, { reviewId: a.review.id, editId: edit.id, status: live ? 'published' : 'rejected', by: a.by }, now);
  if (!live) return false;
  await audit(tx, { actorId: a.by, actorKind: a.by ? 'staff' : 'system', action: 'review.edited', target: `review:${a.review.id}`, detail: { edit: edit.id } }, now);
  await emit(tx, 'review.edited', { reviewId: a.review.id, listingId: a.review.listingId, editId: edit.id }, now);
  return true;
}

// ---- On the desk ------------------------------------------------------------------------------------

export interface HeldEdit {
  edit: EditRow;
  /** Newest first, this one included. */
  edits: EditRow[];
  reply: ReplyRow | undefined;
}

/** The edit waiting in a queue row of kind "edit". */
export async function openEditOf(db: Db, reviewId: string): Promise<HeldEdit | null> {
  const edits = await db.select().from(reviewEdits).where(eq(reviewEdits.reviewId, reviewId)).orderBy(desc(reviewEdits.createdAt));
  const edit = edits.find((e) => OPEN.includes(e.status));
  if (!edit) return null;
  return { edit, edits, reply: (await repo.repliesFor(db, [reviewId])).get(reviewId) };
}

export type EditDecision = 'publish' | 'reject';

/** A moderator holding the review publishes the edit or keeps the live version. */
export async function decideEdit(deps: Deps, who: { id: string }, publicId: string, action: EditDecision): Promise<'published' | 'rejected' | 'gone'> {
  const now = deps.now();
  const found = await repo.findByPublicId(deps.db, publicId);
  if (!found) return 'gone';
  const listing = await listingById(deps.db, found.listingId);
  return deps.db.transaction(async (tx) => {
    // The review first, then its queue row: the order the legal desk and reports take them in.
    const review = await repo.lockReview(tx, found.id);
    if (!review) return 'gone';
    const [queue] = await tx
      .select()
      .from(reviewQueue)
      .where(and(eq(reviewQueue.reviewId, review.id), eq(reviewQueue.kind, 'edit'), eq(reviewQueue.claimedBy, who.id)))
      .for('update');
    const open = queue ? await openEditOf(tx, review.id) : null;
    if (!open) return 'gone';
    await audit(tx, { actorId: who.id, actorKind: 'staff', action: 'review.edit_decided', target: `review:${review.id}`, detail: { edit: open.edit.id, action } }, now);
    if (action === 'reject') {
      await closeEdit(tx, { reviewId: review.id, editId: open.edit.id, status: 'rejected', by: who.id }, now);
      return 'rejected';
    }
    return (await applyEdit(tx, { review, editId: open.edit.id, by: who.id, company: listing?.companyName ?? '' }, now)) ? 'published' : 'rejected';
  });
}

// ---- Privacy -----------------------------------------------------------------------------------------

/** Every version this person wrote, oldest first, for their data download. */
export async function editsExport(db: Db, authorId: string): Promise<Map<string, EditRow[]>> {
  const rows = await db.select().from(reviewEdits).where(eq(reviewEdits.authorId, authorId)).orderBy(asc(reviewEdits.createdAt));
  const by = new Map<string, EditRow[]>();
  for (const r of rows) by.set(r.reviewId, [...(by.get(r.reviewId) ?? []), r]);
  return by;
}

/** Erasing an account: earlier versions go even when the live review stays, and so does any edit still waiting. */
export async function eraseEdits(tx: Db, authorId: string): Promise<void> {
  const ids = (await tx.delete(reviewEdits).where(eq(reviewEdits.authorId, authorId)).returning({ reviewId: reviewEdits.reviewId })).map((r) => r.reviewId);
  if (ids.length) await tx.delete(reviewQueue).where(and(inArray(reviewQueue.reviewId, [...new Set(ids)]), eq(reviewQueue.kind, 'edit')));
}

// ---- Emails -------------------------------------------------------------------------------------------

const reviewPath = (slug: string, publicId: string) => `/products/${slug}/reviews#r-${publicId}`;

export const editHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // C08 Your edit is live.
  'review.edited': async (deps, p) => {
    const r = await repo.findById(deps.db, String(p.reviewId));
    if (!r || !repo.isLive(r.status)) return;
    const [to, listing] = await Promise.all([recipientOf(deps, r.authorId), listingById(deps.db, r.listingId)]);
    if (listing) await notify(deps.db, r.authorId, { key: `edit:${String(p.editId)}`, kind: 'reviews', text: `Your edit to the ${listing.name} review is live.`, href: reviewPath(listing.slug, r.publicId) }, deps.now());
    if (to && listing) await sendEmail(deps, to.email, 'C08', { firstName: to.firstName, product: listing.name, reviewId: reviewRef(r.publicId), reviewPath: reviewPath(listing.slug, r.publicId) });
  },
};
