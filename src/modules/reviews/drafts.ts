/** Reviews saved to finish later (C11): kept 30 days after the last save, with one reminder after 3. */
import { and, eq, isNull, lt, ne } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { emit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById, listingsByIds } from '../catalog';
import { emailStopPath, recipientOf } from '../identity';
import { EMPTY_FORM, type ReviewForm } from './domain';
import { questionWords } from './questions';
import { reviewDrafts, reviews } from './tables';

const DAY = 86_400_000;
export const DRAFT = { remindDays: 3, keepDays: 30 };

export type Draft = { form: ReviewForm; seconds: number; invite: string | null; savedAt: Date };

export async function saveDraft(db: Db, authorId: string, listingId: string, d: Omit<Draft, 'savedAt'>, now: Date): Promise<void> {
  // The honesty tick is a promise about the review as sent, so it is asked again.
  const row = { form: { ...d.form, honest: false }, seconds: Math.min(Math.max(d.seconds, 0), 86_399), invite: d.invite, savedAt: now, remindedAt: null };
  await db
    .insert(reviewDrafts)
    .values({ authorId, listingId, ...row })
    .onConflictDoUpdate({ target: [reviewDrafts.authorId, reviewDrafts.listingId], set: row });
}

export async function draftOf(db: Db, authorId: string, listingId: string): Promise<Draft | null> {
  const [d] = await db.select().from(reviewDrafts).where(and(eq(reviewDrafts.authorId, authorId), eq(reviewDrafts.listingId, listingId))).limit(1);
  // A draft saved before the form gained a field still opens, with that field empty.
  return d ? { form: { ...EMPTY_FORM, ...d.form }, seconds: d.seconds, invite: d.invite, savedAt: d.savedAt } : null;
}

export async function dropDraft(db: Db, authorId: string, listingId: string): Promise<void> {
  await db.delete(reviewDrafts).where(and(eq(reviewDrafts.authorId, authorId), eq(reviewDrafts.listingId, listingId)));
}

export async function sendDraftReminders(deps: Deps): Promise<number> {
  const now = deps.now();
  const due = await deps.db
    .select({ authorId: reviewDrafts.authorId, listingId: reviewDrafts.listingId })
    .from(reviewDrafts)
    .where(and(isNull(reviewDrafts.remindedAt), lt(reviewDrafts.savedAt, new Date(now.getTime() - DRAFT.remindDays * DAY))))
    .limit(200);
  let n = 0;
  for (const d of due) {
    await deps.db.transaction(async (tx) => {
      const marked = await tx
        .update(reviewDrafts)
        .set({ remindedAt: now })
        .where(and(eq(reviewDrafts.authorId, d.authorId), eq(reviewDrafts.listingId, d.listingId), isNull(reviewDrafts.remindedAt)))
        .returning({ authorId: reviewDrafts.authorId });
      if (!marked.length) return;
      await emit(tx, 'review.draft_waiting', d, now);
      n++;
    });
  }
  return n;
}

export async function sweepDrafts(db: Db, now: Date): Promise<number> {
  return (await db.delete(reviewDrafts).where(lt(reviewDrafts.savedAt, new Date(now.getTime() - DRAFT.keepDays * DAY))).returning({ a: reviewDrafts.authorId })).length;
}

export async function draftsExport(db: Db, userId: string) {
  const rows = await db.select().from(reviewDrafts).where(eq(reviewDrafts.authorId, userId));
  const names = new Map((await listingsByIds(db, rows.map((r) => r.listingId))).map((l) => [l.id, l.name]));
  const words = await questionWords(db, [...new Set(rows.flatMap((d) => Object.keys(d.form.extras ?? {})))]);
  const named = (f: ReviewForm) => ({ ...f, extras: Object.fromEntries(Object.entries(f.extras ?? {}).map(([id, v]) => [words.get(id) ?? id, v])) });
  return rows.map((d) => ({ product: names.get(d.listingId) ?? 'A removed listing', saved: d.savedAt.toISOString(), reminded: d.remindedAt?.toISOString() ?? null, draft: named(d.form) }));
}

export async function eraseDrafts(tx: Db, userId: string): Promise<void> {
  await tx.delete(reviewDrafts).where(eq(reviewDrafts.authorId, userId));
}

const wordsIn = (f: ReviewForm) => [f.title, f.likes, f.dislikes, f.problem].join(' ').split(/\s+/).filter(Boolean).length;

export const draftHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.draft_waiting': async (deps, p) => {
    const authorId = String(p.authorId);
    const listingId = String(p.listingId);
    const [draft, listing, to] = await Promise.all([draftOf(deps.db, authorId, listingId), listingById(deps.db, listingId), recipientOf(deps, authorId)]);
    if (!draft || !listing || !to?.draftEmails || (listing.state !== 'claimed' && listing.state !== 'unclaimed')) return;
    // Sent since it was saved: nothing to finish.
    const [sent] = await deps.db
      .select({ id: reviews.id })
      .from(reviews)
      .where(and(eq(reviews.authorId, authorId), eq(reviews.listingId, listingId), ne(reviews.status, 'withdrawn')))
      .limit(1);
    if (sent) return;
    await sendEmail(deps, to.email, 'C11', {
      firstName: to.firstName,
      product: listing.name,
      words: wordsIn(draft.form),
      until: emailDate(new Date(draft.savedAt.getTime() + DRAFT.keepDays * DAY)),
      draftPath: `/products/${listing.slug}/write`,
      stopPath: await emailStopPath(deps, authorId, 'drafts'),
    });
  },
};
