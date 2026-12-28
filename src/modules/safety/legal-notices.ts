/**
 * The steps after a legal request names reviews: asking their writers about a business's claim (L02), and a copyright
 * notice's counter-notice (L03, L04). Files and the claimant's email are kept only as long as the case needs them.
 */
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit, hitLimit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { canPutBack, canRecordCourt, type CopyPart, deadlineIn, type EvidenceType, evidenceProblem, evidenceTypeOf, lastDay, LEGAL, legalRef } from './legal-domain';
import { copyrightNotices, legalAnswers, legalRequests } from './tables';

const DAY = 86_400_000;
type NoticeRow = typeof copyrightNotices.$inferSelect;

const lockRequest = async (tx: Db, where: SQL) => (await tx.select().from(legalRequests).where(where).limit(1).for('update'))[0];
const lockNotice = async (tx: Db, requestId: string) => (await tx.select().from(copyrightNotices).where(eq(copyrightNotices.requestId, requestId)).limit(1).for('update'))[0];
const log = (tx: Db, actor: { kind: 'staff' | 'user'; id: string }, n: number, action: string, now: Date, detail?: Record<string, unknown>) =>
  audit(tx, { actorKind: actor.kind, actorId: actor.id, action: `legal.${action}`, target: legalRef(n), detail }, now);

// ---- Files --------------------------------------------------------------------------------------------

/** Clears the rows' files, and with them the keys; the stored files follow through `legal.file_dropped`. */
async function dropFiles(tx: Db, where: SQL, now: Date): Promise<number> {
  const rows = await tx.select({ id: legalAnswers.id, key: legalAnswers.fileKey }).from(legalAnswers).where(and(where, isNotNull(legalAnswers.fileKey))).for('update');
  if (!rows.length) return 0;
  await tx.update(legalAnswers).set({ fileKey: null, fileBox: null, fileType: null, fileSize: null }).where(inArray(legalAnswers.id, rows.map((r) => r.id)));
  for (const r of rows) await emit(tx, 'legal.file_dropped', { storeKey: r.key }, now);
  return rows.length;
}

/** An answered request keeps what the reviewers wrote, never their files. */
export const dropAnswerFiles = (tx: Db, requestId: string, now: Date) => dropFiles(tx, eq(legalAnswers.requestId, requestId), now);

const dropFilesOf = async (deps: Deps, publicIds: string[]): Promise<void> => {
  await deps.db.transaction((tx) => dropFiles(tx, inArray(legalAnswers.reviewId, publicIds), deps.now()));
};

// ---- Asking the reviewer (L02) ------------------------------------------------------------------------

export interface AnswerLine {
  reviewId: string;
  dueAt: Date;
  body: string | null;
  answeredAt: Date | null;
  file: { type: EvidenceType; size: number } | null;
}

export async function answersOf(db: Db, requestId: string): Promise<AnswerLine[]> {
  const rows = await db.select().from(legalAnswers).where(eq(legalAnswers.requestId, requestId)).orderBy(legalAnswers.createdAt, legalAnswers.reviewId);
  return rows.map((a) => ({ reviewId: a.reviewId, dueAt: a.dueAt, body: a.body, answeredAt: a.answeredAt, file: a.fileType && a.fileSize !== null ? { type: a.fileType, size: a.fileSize } : null }));
}

/**
 * Sends the business's claim, summed up, to the writer of each live review it names. Once per request, while it is
 * open; the decision still comes after, the usual way. Returns how many were asked.
 */
export async function askReviewers(deps: Deps, staffId: string, n: number, claim: string, live: string[]): Promise<number | 'gone'> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lockRequest(tx, eq(legalRequests.number, n));
    if (row?.kind !== 'business' || row.status !== 'open' || row.claimAskedAt) return 'gone';
    const named = live.filter((id) => row.reviewIds.includes(id));
    if (!named.length) return 0;
    const dueAt = deadlineIn(LEGAL.answerDays, now);
    await tx.update(legalRequests).set({ claim, claimAskedBy: staffId, claimAskedAt: now }).where(eq(legalRequests.id, row.id));
    for (const reviewId of named) {
      const id = uuidv7(now.getTime());
      await tx.insert(legalAnswers).values({ id, requestId: row.id, reviewId, dueAt, createdAt: now });
      await emit(tx, 'legal.claim_sent', { id }, now);
    }
    await log(tx, { kind: 'staff', id: staffId }, n, 'claim_asked', now, { reviews: named.length });
    return named.length;
  });
}

/** A claim a review's writer was asked about, for their page. */
export interface ClaimView {
  id: string;
  ref: string;
  claim: string;
  dueAt: Date;
  answeredAt: Date | null;
  /** False once the legal desk has decided. */
  open: boolean;
}

export const canAnswer = (x: Pick<ClaimView, 'open' | 'answeredAt' | 'dueAt'>, now: Date): boolean => x.open && !x.answeredAt && now.getTime() <= x.dueAt.getTime();

/** The case the link names. Without one, the oldest still waiting for the writer, so an earlier case is never hidden by a later one. */
const pick = <T extends { number: number }>(rows: T[], ref: string | undefined, waiting: (r: T) => boolean): T | undefined =>
  ref === undefined ? (rows.find(waiting) ?? rows.at(-1)) : rows.find((r) => legalRef(r.number) === ref);

export async function claimOf(db: Db, publicId: string, ref: string | undefined, now: Date): Promise<ClaimView | null> {
  const rows = await db
    .select({ id: legalAnswers.id, dueAt: legalAnswers.dueAt, answeredAt: legalAnswers.answeredAt, number: legalRequests.number, claim: legalRequests.claim, open: sql<boolean>`${legalRequests.status} <> 'answered'` })
    .from(legalAnswers)
    .innerJoin(legalRequests, eq(legalRequests.id, legalAnswers.requestId))
    .where(eq(legalAnswers.reviewId, publicId))
    .orderBy(asc(legalAnswers.createdAt), asc(legalRequests.number));
  const r = pick(rows, ref, (x) => canAnswer(x, now));
  return r ? { id: r.id, ref: legalRef(r.number), claim: r.claim, dueAt: r.dueAt, answeredAt: r.answeredAt, open: r.open } : null;
}

export type AnswerResult = { kind: 'sent' } | { kind: 'closed' } | { kind: 'limit' } | { kind: 'file'; error: string };

/**
 * The writer's side, with one optional file. The file is sealed with its own key before the answer is saved; if the
 * claim closed meanwhile, it is deleted again.
 */
export async function answerClaim(deps: Deps, viewerId: string, answerId: string, answer: string, file: File | null): Promise<AnswerResult> {
  const now = deps.now();
  const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
  const problem = bytes ? evidenceProblem(bytes) : null;
  if (problem) return { kind: 'file', error: problem };
  if (!(await hitLimit(deps.db, `legal-answer:${viewerId}`, LEGAL.formsPerHour, 3600, now)).ok) return { kind: 'limit' };
  const type = bytes ? evidenceTypeOf(bytes) : null;
  const sealed = bytes ? await deps.keys.sealFile(bytes) : null;
  const storeKey = sealed ? `legal-answer-${answerId}-${randomId(8)}` : null;
  if (sealed && storeKey) await deps.files.put(storeKey, sealed.sealed);
  const done = await deps.db
    .transaction(async (tx) => {
      const [first] = await tx.select({ requestId: legalAnswers.requestId }).from(legalAnswers).where(eq(legalAnswers.id, answerId)).limit(1);
      // The request first, then the answer: the order deciding takes them in.
      const row = first ? await lockRequest(tx, eq(legalRequests.id, first.requestId)) : undefined;
      const [a] = row ? await tx.select().from(legalAnswers).where(eq(legalAnswers.id, answerId)).limit(1).for('update') : [];
      if (!row || !a || row.status === 'answered' || a.answeredAt || now.getTime() > a.dueAt.getTime()) return false;
      await tx
        .update(legalAnswers)
        .set({ body: answer, answeredAt: now, fileKey: storeKey, fileBox: sealed?.keyBox ?? null, fileType: type, fileSize: bytes && storeKey ? bytes.length : null })
        .where(eq(legalAnswers.id, a.id));
      await log(tx, { kind: 'user', id: viewerId }, row.number, 'claim_answered', now, { review: a.reviewId, file: !!storeKey });
      return true;
    })
    .catch(async (err: unknown) => {
      if (storeKey) await deps.files.delete(storeKey);
      throw err;
    });
  if (!done && storeKey) await deps.files.delete(storeKey);
  return done ? { kind: 'sent' } : { kind: 'closed' };
}

/** A reviewer's file, for the legal desk only. Each opening is written to the audit log. */
export async function answerFile(deps: Deps, staffId: string, n: number, publicId: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: EvidenceType } | null> {
  const [a] = await deps.db
    .select({ key: legalAnswers.fileKey, box: legalAnswers.fileBox, type: legalAnswers.fileType })
    .from(legalAnswers)
    .innerJoin(legalRequests, eq(legalRequests.id, legalAnswers.requestId))
    .where(and(eq(legalRequests.number, n), eq(legalAnswers.reviewId, publicId)))
    .limit(1);
  if (!a?.key || !a.box || !a.type) return null;
  const sealed = await deps.files.get(a.key);
  if (!sealed) return null;
  const bytes = await deps.keys.openFile(sealed, a.box);
  await deps.db.transaction((tx) => log(tx, { kind: 'staff', id: staffId }, n, 'file_opened', deps.now(), { review: publicId }));
  return { bytes, type: a.type };
}

/** What L02 needs to reach the writer. Null once the claim is closed. */
export async function claimMail(db: Db, answerId: string): Promise<{ reviewId: string; claim: string; dueAt: Date; ref: string } | null> {
  const [r] = await db
    .select({ reviewId: legalAnswers.reviewId, dueAt: legalAnswers.dueAt, answeredAt: legalAnswers.answeredAt, claim: legalRequests.claim, number: legalRequests.number, status: legalRequests.status })
    .from(legalAnswers)
    .innerJoin(legalRequests, eq(legalRequests.id, legalAnswers.requestId))
    .where(eq(legalAnswers.id, answerId))
    .limit(1);
  return r && !r.answeredAt && r.status !== 'answered' ? { reviewId: r.reviewId, claim: r.claim, dueAt: r.dueAt, ref: legalRef(r.number) } : null;
}

// ---- Copyright notices (L03, L04) ---------------------------------------------------------------------

/** The notice as the legal desk sees it: the claimant's email while it is kept, and what the part said. */
export type NoticeView = Omit<NoticeRow, 'requestId' | 'claimantEmailEnc' | 'originalEnc'> & {
  email: string | null;
  original: string | null;
  /** Another notice keeps the same part down too. */
  shared: boolean;
};

/** Taken in every step that takes a part down or puts it back, so two cases about one review can't cross. */
export const lockParts = (tx: Db, reviewId: string) => tx.execute(sql`select pg_advisory_xact_lock(724002, hashtext(${reviewId}))`);

/** Another case that keeps the same part of the review down now, with what the part said. */
export async function otherDown(db: Db, x: { requestId: string; reviewId: string; part: CopyPart }): Promise<{ originalEnc: string | null } | undefined> {
  const [r] = await db
    .select({ originalEnc: copyrightNotices.originalEnc })
    .from(copyrightNotices)
    .where(
      and(eq(copyrightNotices.reviewId, x.reviewId), eq(copyrightNotices.part, x.part), ne(copyrightNotices.requestId, x.requestId), isNotNull(copyrightNotices.removedAt), isNull(copyrightNotices.restoredAt)),
    )
    .limit(1);
  return r;
}

export async function noticeView(deps: Deps, requestId: string): Promise<NoticeView | null> {
  const [r] = await deps.db.select().from(copyrightNotices).where(eq(copyrightNotices.requestId, requestId)).limit(1);
  if (!r) return null;
  const { requestId: _, claimantEmailEnc, originalEnc, ...rest } = r;
  return { ...rest, email: claimantEmailEnc ? await deps.keys.decrypt(claimantEmailEnc) : null, original: originalEnc ? await deps.keys.decrypt(originalEnc) : null, shared: !!(await otherDown(deps.db, r)) };
}

/** A notice that took part of this review down, as its writer sees it. */
export interface NoticeForWriter {
  requestId: string;
  ref: string;
  part: CopyPart;
  claimant: string;
  removedAt: Date;
  /** What the part said. Now only its writer and the legal desk see it. */
  original: string | null;
  counterAt: Date | null;
  replyBy: Date | null;
  courtAt: Date | null;
  restoredAt: Date | null;
  /** False when nothing went back. */
  restored: boolean;
  /** The case ended, but another notice on the same part keeps it down. */
  held: boolean;
  /** A counter-notice can still be sent: the claimant's email is kept to tell them. */
  open: boolean;
}

type CounterStage = Pick<NoticeForWriter, 'open' | 'counterAt' | 'courtAt' | 'restoredAt'>;
export const canCounter = (n: CounterStage): boolean => n.open && !n.counterAt && !n.courtAt && !n.restoredAt;

export async function noticeOf(deps: Deps, publicId: string, ref: string | undefined): Promise<NoticeForWriter | null> {
  const rows = await deps.db
    .select({ n: copyrightNotices, number: legalRequests.number })
    .from(copyrightNotices)
    .innerJoin(legalRequests, eq(legalRequests.id, copyrightNotices.requestId))
    .where(and(eq(copyrightNotices.reviewId, publicId), isNotNull(copyrightNotices.removedAt)))
    .orderBy(asc(copyrightNotices.removedAt), asc(legalRequests.number));
  const r = pick(rows, ref, (x) => canCounter({ ...x.n, open: !!x.n.claimantEmailEnc }));
  if (!r) return null;
  const x = r.n;
  return {
    requestId: x.requestId,
    ref: legalRef(r.number),
    part: x.part,
    claimant: x.claimant,
    removedAt: x.removedAt!,
    original: x.originalEnc ? await deps.keys.decrypt(x.originalEnc) : null,
    counterAt: x.counterAt,
    replyBy: x.replyBy,
    courtAt: x.courtAt,
    restoredAt: x.restoredAt,
    restored: x.restored,
    held: x.held,
    open: !!x.claimantEmailEnc,
  };
}

export type CounterResult = { kind: 'sent' } | { kind: 'closed' } | { kind: 'limit' };

/** The writer says the material is theirs, or that they may use it. The case is open again until it is settled. */
export async function sendCounter(deps: Deps, viewerId: string, requestId: string, counter: string): Promise<CounterResult> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `legal-counter:${viewerId}`, LEGAL.formsPerHour, 3600, now)).ok) return { kind: 'limit' };
  return deps.db.transaction(async (tx): Promise<CounterResult> => {
    const row = await lockRequest(tx, eq(legalRequests.id, requestId));
    const x = row ? await lockNotice(tx, row.id) : undefined;
    if (!row || !x?.removedAt || x.counterAt || x.courtAt || x.restoredAt || !x.claimantEmailEnc) return { kind: 'closed' };
    await tx.update(copyrightNotices).set({ counter, counterAt: now, replyBy: deadlineIn(LEGAL.claimantDays, now) }).where(eq(copyrightNotices.requestId, row.id));
    await tx.update(legalRequests).set({ endedAt: null }).where(eq(legalRequests.id, row.id));
    await log(tx, { kind: 'user', id: viewerId }, row.number, 'counter_notice', now);
    await emit(tx, 'legal.counter_sent', { id: row.id }, now);
    return { kind: 'sent' };
  });
}

/** The claimant showed a court case in time: the part stays down, and the case is the court's now. */
export async function recordCourt(deps: Deps, staffId: string, n: number, court: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lockRequest(tx, eq(legalRequests.number, n));
    const x = row ? await lockNotice(tx, row.id) : undefined;
    if (!row || !x || !canRecordCourt(x)) return false;
    await tx.update(copyrightNotices).set({ court, courtBy: staffId, courtAt: now }).where(eq(copyrightNotices.requestId, row.id));
    await tx.update(legalRequests).set({ endedAt: now }).where(eq(legalRequests.id, row.id));
    await log(tx, { kind: 'staff', id: staffId }, n, 'court_recorded', now);
    return true;
  });
}

/** Puts the original part back inside the same transaction. False when the review is gone. */
export type PutBackAct = (tx: Db, x: { reviewId: string; part: CopyPart; original: string; ref: string; now: Date }) => Promise<boolean>;

export type PutBackResult = { kind: 'ok'; restored: boolean; held: boolean } | { kind: 'early' } | { kind: 'gone' };

/**
 * No court case by the claimant's deadline: the case ends, and its writer is told on NaiView. The part goes back up,
 * unless another notice still keeps it down.
 */
export async function putBack(deps: Deps, staffId: string, n: number, act: PutBackAct): Promise<PutBackResult> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<PutBackResult> => {
    const row = await lockRequest(tx, eq(legalRequests.number, n));
    const x = row ? await lockNotice(tx, row.id) : undefined;
    if (!row || !x?.originalEnc || !canRecordCourt(x)) return { kind: 'gone' };
    if (!canPutBack(x, now)) return { kind: 'early' };
    await lockParts(tx, x.reviewId);
    const held = !!(await otherDown(tx, x));
    const restored = !held && (await act(tx, { reviewId: x.reviewId, part: x.part, original: await deps.keys.decrypt(x.originalEnc), ref: legalRef(n), now }));
    await tx.update(copyrightNotices).set({ restoredBy: staffId, restoredAt: now, restored, held }).where(eq(copyrightNotices.requestId, row.id));
    await tx.update(legalRequests).set({ endedAt: now }).where(eq(legalRequests.id, row.id));
    await log(tx, { kind: 'staff', id: staffId }, n, 'put_back', now, { restored, held });
    if ((restored || held) && row.tell) await emit(tx, 'legal.put_back', { id: row.id }, now);
    return { kind: 'ok', restored, held };
  });
}

/** What L03 and the put-back notification need to reach the writer. */
export async function noticeMail(db: Db, requestId: string): Promise<{ reviewId: string; part: CopyPart; claimant: string; ref: string; down: boolean; held: boolean } | null> {
  const [r] = await db
    .select({ n: copyrightNotices, number: legalRequests.number })
    .from(copyrightNotices)
    .innerJoin(legalRequests, eq(legalRequests.id, copyrightNotices.requestId))
    .where(eq(copyrightNotices.requestId, requestId))
    .limit(1);
  return r ? { reviewId: r.n.reviewId, part: r.n.part, claimant: r.n.claimant, ref: legalRef(r.number), down: !!r.n.removedAt && !r.n.restoredAt, held: r.n.held } : null;
}

export const legalNoticeHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'legal.file_dropped': (deps, p) => deps.files.delete(String(p.storeKey)),
  // The review or its writer's account is gone: what they wrote stays for the case, their files don't.
  'review.deleted_by_writer': (deps, p) => dropFilesOf(deps, [String(p.publicId)]),
  'review.writer_left': (deps, p) => dropFilesOf(deps, p.publicIds as string[]),
  // L04: the claimant hears that the reviewer answered, and until when they can tell us about a court case.
  'legal.counter_sent': async (deps, p) => {
    const [r] = await deps.db
      .select({ n: copyrightNotices, number: legalRequests.number, receivedAt: legalRequests.receivedAt })
      .from(copyrightNotices)
      .innerJoin(legalRequests, eq(legalRequests.id, copyrightNotices.requestId))
      .where(eq(copyrightNotices.requestId, String(p.id)))
      .limit(1);
    if (!r?.n.claimantEmailEnc || !r.n.replyBy || r.n.restoredAt) return;
    await sendEmail(deps, await deps.keys.decrypt(r.n.claimantEmailEnc), 'L04', { name: r.n.claimant, sent: emailDate(r.receivedAt), due: lastDay(r.n.replyBy), caseId: legalRef(r.number) });
  },
};

/** What the writer was asked and what they sent, for their data download. The desk's own notes and the claimant's email stay out. */
export async function legalExport(db: Db, publicIds: string[]) {
  if (!publicIds.length) return { claims: [], copyrightNotices: [] };
  const [claims, notices] = await Promise.all([
    db
      .select({ a: legalAnswers, number: legalRequests.number, claim: legalRequests.claim })
      .from(legalAnswers)
      .innerJoin(legalRequests, eq(legalRequests.id, legalAnswers.requestId))
      .where(inArray(legalAnswers.reviewId, publicIds))
      .orderBy(asc(legalAnswers.createdAt)),
    db
      .select({ n: copyrightNotices, number: legalRequests.number })
      .from(copyrightNotices)
      .innerJoin(legalRequests, eq(legalRequests.id, copyrightNotices.requestId))
      .where(and(inArray(copyrightNotices.reviewId, publicIds), isNotNull(copyrightNotices.removedAt)))
      .orderBy(asc(copyrightNotices.removedAt)),
  ]);
  return {
    claims: claims.map(({ a, number, claim }) => ({
      case: legalRef(number), review: a.reviewId, asked: a.createdAt, claim, yourAnswer: a.body, answered: a.answeredAt, file: a.fileType ? { type: a.fileType, bytes: a.fileSize } : null,
    })),
    copyrightNotices: notices.map(({ n, number }) => ({
      case: legalRef(number), review: n.reviewId, part: n.part, claimant: n.claimant, takenDown: n.removedAt, yourCounterNotice: n.counter || null, sent: n.counterAt, putBack: n.restored ? n.restoredAt : null,
    })),
  };
}

/**
 * A year after a case ends, its files and the claimant's email go; a file goes a year after we asked for it even if the
 * case never ended. What the team and the reviewers wrote stays with the request.
 */
export async function sweepLegalNotices(deps: Deps): Promise<{ legalFiles: number; claimantEmails: number }> {
  const now = deps.now();
  const cutoff = new Date(now.getTime() - LEGAL.contactDays * DAY);
  const ended = deps.db
    .select({ id: legalRequests.id })
    .from(legalRequests)
    .where(and(isNotNull(legalRequests.endedAt), lt(legalRequests.endedAt, cutoff)));
  const legalFiles = await deps.db.transaction((tx) => dropFiles(tx, or(inArray(legalAnswers.requestId, ended), lt(legalAnswers.createdAt, cutoff))!, now));
  const emails = await deps.db
    .update(copyrightNotices)
    .set({ claimantEmailEnc: null })
    .where(and(isNotNull(copyrightNotices.claimantEmailEnc), inArray(copyrightNotices.requestId, ended)))
    .returning({ id: copyrightNotices.requestId });
  return { legalFiles, claimantEmails: emails.length };
}
