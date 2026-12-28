/** Legal requests (Y07): logged, decided, approved by a second person, and counted for the transparency report. */
import { and, asc, count, desc, eq, gte, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { Db } from '../../platform/db/client';
import { audit, emit } from '../../platform/store';
import { namesOf } from '../staff';
import { canLift, type CopyPart, type DecideValues, DECISIONS, decisionName, dueOf, type LegalDecision, type LegalKind, LEGAL_KINDS, legalRef, type LogValues, needsSecond, reportQuarter } from './legal-domain';
import { type AnswerLine, answersOf, dropAnswerFiles, lockParts, type NoticeView, noticeView, otherDown } from './legal-notices';
import { copyrightNotices, legalRequests } from './tables';

type Row = typeof legalRequests.$inferSelect;
export type LegalRequest = Omit<Row, 'createdBy'>;
const viewOf = ({ createdBy: _, ...r }: Row): LegalRequest => r;
/** The orders K13 is about: the IT Rules' 36 hours. */
const HOURS_36 = new Set<LegalKind>(['court', 'gov']);

const log = (tx: Db, staffId: string, n: number, action: string, now: Date, detail?: Record<string, unknown>) =>
  audit(tx, { actorKind: 'staff', actorId: staffId, action: `legal.${action}`, target: legalRef(n), detail }, now);

export async function logLegal(deps: Deps, staffId: string, v: LogValues): Promise<number> {
  const now = deps.now();
  const emailEnc = v.copy ? await deps.keys.encrypt(v.copy.email) : null;
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(legalRequests)
      .values({ id: uuidv7(), kind: v.kind, sender: v.sender, about: v.about, ask: v.ask, reviewIds: v.reviews, receivedAt: v.receivedAt, dueAt: dueOf(v.kind, v.receivedAt), createdBy: staffId, createdAt: now })
      .returning({ id: legalRequests.id, number: legalRequests.number });
    if (v.copy) await tx.insert(copyrightNotices).values({ requestId: row!.id, reviewId: v.reviews[0]!, part: v.copy.part, claimant: v.copy.claimant, claimantEmailEnc: emailEnc, words: v.copy.words });
    await log(tx, staffId, row!.number, 'logged', now, { kind: v.kind, reviews: v.reviews.length, ...(v.copy ? { part: v.copy.part } : {}) });
    if (HOURS_36.has(v.kind)) await emit(tx, 'legal.logged', { id: row!.id, by: staffId }, now);
    return row!.number;
  });
}

/** A request in the list, with the claimant's deadline once a counter-notice came. */
export type LegalLine = LegalRequest & { replyBy: Date | null };

/** Cases still running, soonest deadline first; ended ones newest first. */
export async function legalList(deps: Deps, show: 'active' | 'answered', limit = 100): Promise<LegalLine[]> {
  const active = show === 'active';
  const rows = await deps.db
    .select({ r: legalRequests, replyBy: copyrightNotices.replyBy })
    .from(legalRequests)
    .leftJoin(copyrightNotices, eq(copyrightNotices.requestId, legalRequests.id))
    .where(active ? isNull(legalRequests.endedAt) : isNotNull(legalRequests.endedAt))
    .orderBy(active ? asc(sql`coalesce(${copyrightNotices.replyBy}, ${legalRequests.dueAt})`) : desc(legalRequests.endedAt))
    .limit(limit);
  return rows.map(({ r, replyBy }) => ({ ...viewOf(r), replyBy }));
}

export async function legalCounts(deps: Deps): Promise<{ active: number; answered: number }> {
  const [r] = await deps.db
    .select({ active: sql<number>`count(*) filter (where ${legalRequests.endedAt} is null)`, ended: sql<number>`count(*) filter (where ${legalRequests.endedAt} is not null)` })
    .from(legalRequests);
  return { active: Number(r?.active ?? 0), answered: Number(r?.ended ?? 0) };
}

export interface LegalFile {
  x: LegalRequest;
  createdBy: string;
  names: Map<string, string>;
  /** What each named review's writer sent back, once the desk asked them (L02). */
  answers: AnswerLine[];
  notice: NoticeView | null;
}

export async function legalByNumber(deps: Deps, n: number): Promise<LegalFile | null> {
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const [row] = await deps.db.select().from(legalRequests).where(eq(legalRequests.number, n)).limit(1);
  if (!row) return null;
  const [answers, notice] = await Promise.all([answersOf(deps.db, row.id), row.kind === 'copyright' ? noticeView(deps, row.id) : null]);
  const ids = [row.createdBy, row.decidedBy, row.approvedBy, row.liftAskedBy, row.liftedBy, row.claimAskedBy, notice?.courtBy, notice?.restoredBy].filter((v): v is string => !!v);
  return { x: viewOf(row), createdBy: row.createdBy, names: await namesOf(deps, [...new Set(ids)]), answers, notice };
}

/** Locked, so two people can't decide or approve the same request at once. */
async function lock(tx: Db, n: number): Promise<Row | undefined> {
  const [row] = await tx.select().from(legalRequests).where(eq(legalRequests.number, n)).limit(1).for('update');
  return row;
}

/** Removing, hiding or sharing waits for a second person; the rest is answered now. */
export async function decideLegal(deps: Deps, staffId: string, n: number, v: DecideValues): Promise<'waiting' | 'answered' | 'gone'> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, n);
    if (row?.status !== 'open') return 'gone';
    const status = needsSecond(v.decision) ? 'waiting' : 'answered';
    const answered = status === 'answered' ? now : null;
    await tx
      .update(legalRequests)
      .set({ status, decision: v.decision, numberChecked: v.numberChecked, tell: v.tell, gag: v.gag, note: v.note, decidedBy: staffId, decidedAt: now, answeredAt: answered, endedAt: answered })
      .where(eq(legalRequests.id, row.id));
    if (answered) await dropAnswerFiles(tx, row.id, now);
    await log(tx, staffId, n, 'decided', now, { decision: v.decision, told: v.tell, waiting: status === 'waiting' });
    return status;
  });
}

/**
 * Carries out an approved decision on the reviews named, inside the approval's transaction. `part` is set for a
 * copyright notice: only that part comes down, and what it said comes back to be kept encrypted. `down` says an
 * earlier notice already took it down.
 */
export type LegalAct = (
  tx: Db,
  x: { decision: LegalDecision; reviewIds: string[]; part: CopyPart | null; tell: boolean; ref: string; sender: string; receivedAt: Date; now: Date },
) => Promise<{ changed: number; original?: string; down?: boolean }>;

export type ApproveResult = { kind: 'ok'; decision: LegalDecision; removed: number; part: CopyPart | null; shared: boolean } | { kind: 'gone' } | { kind: 'same-person' };

/** The second person. Whoever decided can't approve their own decision; the database refuses it too. */
export async function approveLegal(deps: Deps, staffId: string, n: number, act: LegalAct): Promise<ApproveResult> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<ApproveResult> => {
    const row = await lock(tx, n);
    if (row?.status !== 'waiting' || !row.decision) return { kind: 'gone' };
    if (row.decidedBy === staffId) return { kind: 'same-person' };
    const [notice] = row.kind === 'copyright' ? await tx.select().from(copyrightNotices).where(eq(copyrightNotices.requestId, row.id)).limit(1) : [];
    const part = row.decision === 'remove' ? (notice?.part ?? null) : null;
    if (notice) await lockParts(tx, notice.reviewId);
    const done = await act(tx, { decision: row.decision, reviewIds: row.reviewIds, part, tell: row.tell, ref: legalRef(n), sender: row.sender, receivedAt: row.receivedAt, now });
    // Down already for another notice: this one now holds it down too, with its own copy of what the part said.
    const first = notice && done.down ? await otherDown(tx, notice) : undefined;
    const originalEnc = part && done.original ? await deps.keys.encrypt(done.original) : (first?.originalEnc ?? null);
    if (originalEnc) {
      await tx.update(copyrightNotices).set({ originalEnc, removedAt: now }).where(eq(copyrightNotices.requestId, row.id));
      if (row.tell) await emit(tx, 'legal.part_removed', { id: row.id }, now);
    }
    await tx.update(legalRequests).set({ status: 'answered', approvedBy: staffId, answeredAt: now, endedAt: now, removed: done.changed }).where(eq(legalRequests.id, row.id));
    await dropAnswerFiles(tx, row.id, now);
    await log(tx, staffId, n, 'approved', now, { decision: row.decision, removed: done.changed, ...(part ? { part } : {}) });
    return { kind: 'ok', decision: row.decision, removed: done.changed, part, shared: !!first };
  });
}

/** The second person disagrees: it goes back to open, and the next decision starts fresh. */
export async function sendBackLegal(deps: Deps, staffId: string, n: number): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, n);
    if (row?.status !== 'waiting') return false;
    await tx
      .update(legalRequests)
      .set({ status: 'open', decision: null, numberChecked: false, tell: true, gag: '', note: '', decidedBy: null, decidedAt: null })
      .where(eq(legalRequests.id, row.id));
    await log(tx, staffId, n, 'sent_back', now, { decision: row.decision });
    return true;
  });
}

/** Asks to lift an approved India-only hide. Nothing changes until a second person approves. */
export async function askLift(deps: Deps, staffId: string, n: number, note: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, n);
    if (!row || !canLift(row) || row.liftAskedBy) return false;
    await tx.update(legalRequests).set({ liftNote: note, liftAskedBy: staffId, liftAskedAt: now }).where(eq(legalRequests.id, row.id));
    await log(tx, staffId, n, 'lift_asked', now);
    return true;
  });
}

export type LiftAct = (tx: Db, x: { reviewIds: string[]; tell: boolean; ref: string; now: Date }) => Promise<number>;

/** The second person lifts it: the reviews show in India again, in the same transaction. */
export async function approveLift(deps: Deps, staffId: string, n: number, act: LiftAct): Promise<{ kind: 'ok'; lifted: number } | { kind: 'gone' } | { kind: 'same-person' }> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, n);
    if (!row || !canLift(row) || !row.liftAskedBy) return { kind: 'gone' } as const;
    if (row.liftAskedBy === staffId) return { kind: 'same-person' } as const;
    const lifted = await act(tx, { reviewIds: row.reviewIds, tell: row.tell, ref: legalRef(n), now });
    await tx.update(legalRequests).set({ liftedBy: staffId, liftedAt: now, lifted }).where(eq(legalRequests.id, row.id));
    await log(tx, staffId, n, 'lifted', now, { lifted });
    return { kind: 'ok', lifted } as const;
  });
}

/** The second person disagrees: the ask goes, and the hide stays. */
export async function dropLift(deps: Deps, staffId: string, n: number): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, n);
    if (!row || !canLift(row) || !row.liftAskedBy) return false;
    await tx.update(legalRequests).set({ liftNote: '', liftAskedBy: null, liftAskedAt: null }).where(eq(legalRequests.id, row.id));
    await log(tx, staffId, n, 'lift_sent_back', now);
    return true;
  });
}

export interface LegalQuarter {
  name: string;
  total: number;
  kinds: [string, number][];
  decisions: [string, number][];
  removed: number;
  hidden: number;
  /** Parts of reviews taken down after a copyright notice. */
  parts: number;
  late: number;
}

/** Taking down part of a review for a copyright notice is counted apart from removing whole reviews. */
const DECISION_LABELS = [...DECISIONS.map(([d]) => decisionName(d)), decisionName('remove', 'copyright')];

/** This quarter's numbers for the transparency report: every request received counts, answered or not. */
export async function legalQuarter(deps: Deps): Promise<LegalQuarter> {
  const now = deps.now();
  const q = reportQuarter(now);
  const rows = await deps.db
    .select({ kind: legalRequests.kind, decision: legalRequests.decision, status: legalRequests.status, dueAt: legalRequests.dueAt, answeredAt: legalRequests.answeredAt, removed: legalRequests.removed })
    .from(legalRequests)
    .where(and(gte(legalRequests.receivedAt, q.from), lt(legalRequests.receivedAt, q.to)));
  const late = rows.filter((r) => (r.answeredAt ?? now).getTime() > r.dueAt.getTime()).length;
  return {
    name: q.name,
    total: rows.length,
    kinds: LEGAL_KINDS.map(([k, name]): [string, number] => [name, rows.filter((r) => r.kind === (k as LegalKind)).length]).filter(([, n]) => n > 0),
    decisions: DECISION_LABELS.map((name): [string, number] => [name, rows.filter((r) => r.status === 'answered' && r.decision && decisionName(r.decision, r.kind) === name).length]).filter(([, n]) => n > 0),
    // One column holds how many reviews a decision changed: taken down for a removal, hidden for a hide, and for a
    // copyright notice, a part taken down.
    removed: rows.reduce((a, r) => a + (r.decision === 'remove' && r.kind !== 'copyright' ? r.removed : 0), 0),
    hidden: rows.reduce((a, r) => a + (r.decision === 'hide_in' ? r.removed : 0), 0),
    parts: rows.reduce((a, r) => a + (r.decision === 'remove' && r.kind === 'copyright' ? r.removed : 0), 0),
    late,
  };
}

/** Requests received in a half-year, by kind, for its transparency report (M03). Answered or not, every one counts. */
export async function legalTally(db: Db, from: Date, to: Date): Promise<[LegalKind, number][]> {
  const rows = await db
    .select({ kind: legalRequests.kind, n: count() })
    .from(legalRequests)
    .where(and(gte(legalRequests.receivedAt, from), lt(legalRequests.receivedAt, to)))
    .groupBy(legalRequests.kind);
  return LEGAL_KINDS.map(([k]): [LegalKind, number] => [k, rows.find((r) => r.kind === k)?.n ?? 0]).filter(([, n]) => n > 0);
}

/** What waits for a second person (Z05): decisions to approve, and asks to show hidden reviews in India again. */
interface LegalWaiting {
  number: number;
  kind: LegalKind;
  what: LegalDecision | 'lift';
  by: string;
  at: Date;
}

export async function legalWaiting(db: Db): Promise<LegalWaiting[]> {
  const rows = await db
    .select({
      number: legalRequests.number,
      kind: legalRequests.kind,
      status: legalRequests.status,
      decision: legalRequests.decision,
      decidedBy: legalRequests.decidedBy,
      decidedAt: legalRequests.decidedAt,
      liftAskedBy: legalRequests.liftAskedBy,
      liftAskedAt: legalRequests.liftAskedAt,
    })
    .from(legalRequests)
    .where(or(eq(legalRequests.status, 'waiting'), and(isNotNull(legalRequests.liftAskedBy), isNull(legalRequests.liftedBy))))
    .orderBy(asc(legalRequests.number));
  return rows.flatMap((r): LegalWaiting[] => {
    if (r.status === 'waiting' && r.decision && r.decidedBy && r.decidedAt) return [{ number: r.number, kind: r.kind, what: r.decision, by: r.decidedBy, at: r.decidedAt }];
    if (r.liftAskedBy && r.liftAskedAt) return [{ number: r.number, kind: r.kind, what: 'lift', by: r.liftAskedBy, at: r.liftAskedAt }];
    return [];
  });
}
