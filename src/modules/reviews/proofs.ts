/**
 * Proof of use (section 9): a file only the deciding moderator can open, deleted the moment they decide.
 * Each file is encrypted with its own key. The key lives in the proof's row and the file in the file store, so once the
 * row is gone the file can't be read by anyone; the file itself follows through the outbox, retried until it works.
 */
import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import { randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { emit, hitLimit } from '../../platform/store';
import { PROOF, proofTypeOf } from './domain';
import { reviewProofs } from './tables';

export type ProofRow = typeof reviewProofs.$inferSelect;

/** The file waiting with a review this person is still writing. */
const draftOf = (authorId: string, listingId: string) => and(eq(reviewProofs.authorId, authorId), eq(reviewProofs.listingId, listingId), isNull(reviewProofs.reviewId));

export async function draftProof(db: Db, authorId: string, listingId: string): Promise<ProofRow | undefined> {
  return (await db.select().from(reviewProofs).where(draftOf(authorId, listingId)).limit(1))[0];
}

/** Products this member added proof for in a review they haven't sent yet, newest first. */
export async function draftProofListingIds(db: Db, authorId: string): Promise<string[]> {
  return (await db.select({ id: reviewProofs.listingId }).from(reviewProofs).where(and(eq(reviewProofs.authorId, authorId), isNull(reviewProofs.reviewId))).orderBy(desc(reviewProofs.createdAt)).limit(50)).map((r) => r.id);
}

export async function proofFor(db: Db, reviewId: string): Promise<ProofRow | undefined> {
  return (await db.select().from(reviewProofs).where(eq(reviewProofs.reviewId, reviewId)).limit(1))[0];
}

/** Checks and stores a file, replacing the one added before. Returns what is wrong with it, or null. */
export async function saveDraftProof(deps: Deps, who: { authorId: string; listingId: string }, file: File): Promise<string | null> {
  const now = deps.now();
  if (file.size > PROOF.maxBytes) return 'This file is over 5 MB. Add a smaller one.';
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = proofTypeOf(bytes);
  if (!contentType) return 'We can open only PDF, JPG, PNG and WebP files.';
  if (contentType === 'application/pdf' && new TextDecoder('latin1').decode(bytes).includes('/Encrypt')) {
    return 'This PDF asks for a password, so we can’t open it. Add a screenshot of it instead.';
  }
  if (!(await hitLimit(deps.db, `proof:${who.authorId}`, PROOF.filesPerHour, 3600, now)).ok) return 'You’ve added a lot of files. Try again in an hour.';

  const { sealed, keyBox } = await deps.keys.sealFile(bytes);
  const storeKey = randomToken(24);
  await deps.files.put(storeKey, sealed);
  try {
    await deps.db.transaction(async (tx) => {
      await dropProofs(tx, draftOf(who.authorId, who.listingId), now);
      await tx.insert(reviewProofs).values({ id: uuidv7(now.getTime()), ...who, reviewId: null, contentType, size: bytes.length, storeKey, keyBox, createdAt: now });
    });
  } catch (err) {
    await deps.files.delete(storeKey);
    throw err;
  }
  return null;
}

/** Hands the waiting file to the review that was just sent. Returns whether there was one. */
export async function attachProof(tx: Db, who: { authorId: string; listingId: string; reviewId: string }): Promise<boolean> {
  const rows = await tx.update(reviewProofs).set({ reviewId: who.reviewId }).where(draftOf(who.authorId, who.listingId)).returning({ id: reviewProofs.id });
  return rows.length > 0;
}

/** Deletes the rows, and with them the keys; the files follow through `proof.dropped`. Run inside a transaction. */
async function dropProofs(tx: Db, where: ReturnType<typeof and>, now: Date): Promise<number> {
  const gone = await tx.delete(reviewProofs).where(where).returning({ storeKey: reviewProofs.storeKey });
  for (const { storeKey } of gone) await emit(tx, 'proof.dropped', { storeKey }, now);
  return gone.length;
}

export const dropDraftProof = (deps: Deps, authorId: string, listingId: string) =>
  deps.db.transaction((tx) => dropProofs(tx, draftOf(authorId, listingId), deps.now()));

export const dropProofOf = (tx: Db, reviewId: string, now: Date) => dropProofs(tx, eq(reviewProofs.reviewId, reviewId), now);

export async function readProof(deps: Deps, proof: ProofRow): Promise<Uint8Array<ArrayBuffer> | null> {
  const sealed = await deps.files.get(proof.storeKey);
  return sealed ? deps.keys.openFile(sealed, proof.keyBox) : null;
}

export const proofHandlers = {
  'proof.dropped': (deps: Deps, p: Record<string, unknown>) => deps.files.delete(String(p.storeKey)),
};

/** Files from forms nobody sent, and any file still here after 30 days, decided or not. */
export async function sweepProofs(deps: Deps): Promise<number> {
  const now = deps.now();
  const before = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
  const old = or(and(isNull(reviewProofs.reviewId), lt(reviewProofs.createdAt, before(PROOF.draftHours))), lt(reviewProofs.createdAt, before(PROOF.maxDays * 24)));
  return deps.db.transaction((tx) => dropProofs(tx, old, now));
}
