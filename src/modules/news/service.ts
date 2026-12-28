/** NaiView news (M01, M03): writing an issue, a second person's approval, and its emails, a batch at a time. */
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import { type Deps, MailUnsure } from '../../platform/deps';
import { EDGE_TAG } from '../../platform/http/context';
import { audit, emit, emitMany } from '../../platform/store';
import { num } from '../../platform/text';
import { previewEmail, sendDraft, type EmailDraft } from '../../views/email/send';
import { emailStopPath, newsAddressOf, newsReadersAfter } from '../identity';
import { decisionTally } from '../reviews';
import { isOfficial, legalTally } from '../safety';
import { type Issue, issueMonths, issueWhat, monthLabel, NEWS, type Period, periodById, type ReportNumbers, reportPath, smallCount } from './domain';
import { issues, sends } from './tables';

const DAY = 86_400_000;

export type DeskIssue = typeof issues.$inferSelect;

const log = (tx: Db, staffId: string, ref: string, action: string, now: Date, detail?: Record<string, unknown>) =>
  audit(tx, { actorKind: 'staff', actorId: staffId, action: `news.${action}`, target: `news:${ref}`, detail }, now);

/** One newsletter a month: null when the month already has one waiting or sent. */
export async function writeIssue(deps: Deps, staffId: string, v: Issue): Promise<string | null> {
  const now = deps.now();
  const ref = `NL-${randomId(6).toUpperCase()}`;
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(issues)
      .values({ id: uuidv7(now.getTime()), ref, kind: 'newsletter', month: v.month, lead: v.lead, items: v.items, path: v.path, status: 'waiting', createdBy: staffId, createdAt: now })
      .onConflictDoNothing()
      .returning({ ref: issues.ref });
    if (!row) return null;
    await log(tx, staffId, ref, 'written', now, { month: v.month });
    return ref;
  });
}

/** One report a half-year, once it has ended: null when it already has one waiting or published. */
export async function startReport(deps: Deps, staffId: string, period: Period): Promise<string | null> {
  const now = deps.now();
  const ref = `TR-${randomId(6).toUpperCase()}`;
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(issues)
      .values({ id: uuidv7(now.getTime()), ref, kind: 'report', period: period.id, status: 'waiting', createdBy: staffId, createdAt: now })
      .onConflictDoNothing()
      .returning({ ref: issues.ref });
    if (!row) return null;
    await log(tx, staffId, ref, 'started', now, { period: period.id });
    return ref;
  });
}

/** A half-year's numbers, from the decisions people made and the legal requests that came in. */
export async function countPeriod(db: Db, p: Period): Promise<ReportNumbers> {
  const decided = await decisionTally(db, p.from, p.to);
  const requests = await legalTally(db, p.from, p.to);
  return {
    checked: decided.checked,
    removed: decided.removed,
    fake: decided.reasons.find(([r]) => r === 'fake')?.[1] ?? 0,
    orders: requests.filter(([k]) => isOfficial(k)).reduce((a, [, n]) => a + n, 0),
    reasons: decided.reasons,
    requests,
  };
}

async function lock(tx: Db, ref: string) {
  const [row] = await tx.select().from(issues).where(eq(issues.ref, ref)).limit(1).for('update');
  return row;
}

export type ApproveResult = 'approved' | 'same' | 'late' | 'gone';

/**
 * A second person approves. A newsletter whose month has passed is withdrawn and written again instead. A report is
 * counted now and its numbers kept, so the page never changes once it is up.
 */
export async function approveIssue(deps: Deps, staffId: string, ref: string): Promise<ApproveResult> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, ref);
    if (row?.status !== 'waiting') return 'gone';
    if (row.createdBy === staffId) return 'same';
    if (row.month && !issueMonths(now).includes(row.month)) return 'late';
    const period = row.period ? periodById(row.period) : null;
    const numbers = period ? await countPeriod(tx, period) : null;
    await tx.update(issues).set({ status: 'approved', decidedBy: staffId, decidedAt: now, numbers }).where(eq(issues.id, row.id));
    const counts = numbers ? { checked: numbers.checked, removed: numbers.removed, fake: numbers.fake, orders: numbers.orders } : {};
    await log(tx, staffId, ref, 'approved', now, { kind: row.kind, ...(row.month ? { month: row.month } : { period: row.period }), ...counts });
    await emit(tx, 'news.approved', { ref }, now);
    return 'approved';
  });
}

/** Either person can withdraw it while it waits. Once approved its emails are on their way, and a report is public. */
export async function withdrawIssue(deps: Deps, staffId: string, ref: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, ref);
    if (row?.status !== 'waiting') return false;
    await tx.update(issues).set({ status: 'withdrawn', decidedBy: staffId, decidedAt: now }).where(eq(issues.id, row.id));
    await log(tx, staffId, ref, 'withdrawn', now);
    return true;
  });
}

/** The newest first, for the desk. */
export const issueList = (db: Db, kind: DeskIssue['kind']): Promise<DeskIssue[]> => db.select().from(issues).where(eq(issues.kind, kind)).orderBy(desc(issues.createdAt)).limit(30);

/** For Approvals. */
export const issuesWaiting = (db: Db) =>
  db
    .select({ ref: issues.ref, kind: issues.kind, month: issues.month, period: issues.period, by: issues.createdBy, at: issues.createdAt })
    .from(issues)
    .where(eq(issues.status, 'waiting'));

export interface PublishedReport {
  period: Period;
  numbers: ReportNumbers;
  publishedAt: Date;
}

const published = (r: { period: string | null; numbers: ReportNumbers | null; at: Date | null }): PublishedReport[] => {
  const period = r.period ? periodById(r.period) : null;
  return period && r.numbers && r.at ? [{ period, numbers: r.numbers, publishedAt: r.at }] : [];
};

const REPORT_COLS = { period: issues.period, numbers: issues.numbers, at: issues.decidedAt };
const isPublished = and(eq(issues.kind, 'report'), eq(issues.status, 'approved'));

/** Approved reports, the latest half-year first. */
export async function publishedReports(db: Db): Promise<PublishedReport[]> {
  return (await db.select(REPORT_COLS).from(issues).where(isPublished).orderBy(desc(issues.period))).flatMap(published);
}

/** One approved report. Before approval there is none, so its page is a 404. */
export async function publishedReport(db: Db, periodId: string): Promise<PublishedReport | null> {
  const [row] = await db.select(REPORT_COLS).from(issues).where(and(isPublished, eq(issues.period, periodId))).limit(1);
  return row ? (published(row)[0] ?? null) : null;
}

/** Shown in the preview where each reader's own unsubscribe link goes. */
const SAMPLE_STOP = '/emails/stop/your-own-link';

const newsletterDraft = (i: Pick<Issue, 'month' | 'lead' | 'items' | 'path'>, stopPath: string): EmailDraft => ({
  key: 'M01',
  values: { stopPath, month: monthLabel(i.month), lead: i.lead, items: i.items, path: i.path },
});

const reportDraft = (p: Period, n: ReportNumbers, stopPath: string): EmailDraft => ({
  key: 'M03',
  values: { stopPath, period: p.label, checked: num(n.checked), removed: num(n.removed), fake: smallCount(n.fake), orders: smallCount(n.orders), path: reportPath(p.id) },
});

/** The words readers will get, for the desk to read before it goes. */
export const newsletterPreview = (deps: Pick<Deps, 'config'>, i: Issue) => previewEmail(deps, newsletterDraft(i, SAMPLE_STOP));
export const reportPreview = (deps: Pick<Deps, 'config'>, p: Period, n: ReportNumbers) => previewEmail(deps, reportDraft(p, n, SAMPLE_STOP));

function draftFor(i: DeskIssue, stopPath: string): EmailDraft | null {
  if (i.kind === 'newsletter') return i.month && i.lead && i.items && i.path ? newsletterDraft({ month: i.month, lead: i.lead, items: i.items, path: i.path }, stopPath) : null;
  const period = i.period ? periodById(i.period) : null;
  return period && i.numbers ? reportDraft(period, i.numbers, stopPath) : null;
}

/**
 * Runs with every outbox delivery, like policy notices: queues the next batch of each approved issue, one event per
 * reader, and moves the cursor past them. Small batches keep other emails from waiting behind one to every reader.
 */
export async function sendNews(deps: Deps): Promise<{ newsEmails: number }> {
  const now = deps.now();
  let queued = 0;
  const open = await deps.db.select({ ref: issues.ref }).from(issues).where(and(eq(issues.status, 'approved'), isNull(issues.queuedAt)));
  for (const { ref } of open) {
    await deps.db.transaction(async (tx) => {
      const i = await lock(tx, ref);
      if (i?.status !== 'approved' || i.queuedAt) return;
      const ids = await newsReadersAfter(tx, i.sentThrough, NEWS.batch);
      await emitMany(tx, 'news.due', ids.map((to) => ({ ref, to })), now);
      const done = ids.length < NEWS.batch;
      await tx
        .update(issues)
        .set({ sentThrough: ids.at(-1) ?? i.sentThrough, queued: i.queued + ids.length, queuedAt: done ? now : null })
        .where(eq(issues.id, i.id));
      if (done) await audit(tx, { actorKind: 'system', actorId: null, action: 'news.queued', target: `news:${ref}`, detail: { people: i.queued + ids.length } }, now);
      queued += ids.length;
    });
  }
  return { newsEmails: queued };
}

export const newsHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // The transparency pages are cached at the edge: a new report shows at once.
  'news.approved': async (deps, p) => {
    const [i] = await deps.db.select({ kind: issues.kind }).from(issues).where(eq(issues.ref, String(p.ref))).limit(1);
    if (i?.kind === 'report') await deps.edge.purge([EDGE_TAG.transparency]);
  },
  // Checked again as it goes: someone who stopped news or closed their account since the batch was queued gets none.
  'news.due': async (deps, p) => {
    const [i] = await deps.db.select().from(issues).where(eq(issues.ref, String(p.ref))).limit(1);
    if (i?.status !== 'approved') return;
    const userId = String(p.to);
    const to = await newsAddressOf(deps, userId);
    const draft = to ? draftFor(i, await emailStopPath(deps, userId, 'news')) : null;
    if (!to || !draft) return;
    // The record is saved before the email goes, so a crash or a lost connection can cost one person an issue but never
    // sends it twice. Only an email that surely didn't go gives the record back, so the outbox's retry can send it.
    const [fresh] = await deps.db.insert(sends).values({ issueId: i.id, userId, sentAt: deps.now() }).onConflictDoNothing().returning({ userId: sends.userId });
    if (!fresh) return;
    try {
      await sendDraft(deps, to, draft);
    } catch (err) {
      if (err instanceof MailUnsure) {
        deps.log('warn', 'news email may not have gone', { ref: i.ref, error: err.message });
        return;
      }
      await deps.db.delete(sends).where(and(eq(sends.issueId, i.id), eq(sends.userId, userId)));
      throw err;
    }
    await deps.db.update(issues).set({ sent: sql`${issues.sent} + 1` }).where(eq(issues.id, i.id));
  },
};

/** Records of who got which issue, once no retry can need them. */
export async function sweepNews(deps: Deps): Promise<{ newsSends: number }> {
  const gone = await deps.db
    .delete(sends)
    .where(lt(sends.sentAt, new Date(deps.now().getTime() - NEWS.keepSendsDays * DAY)))
    .returning({ userId: sends.userId });
  return { newsSends: gone.length };
}

/** For the data download: the issues sent to this person that we still have a record of. */
export async function newsExport(db: Db, userId: string): Promise<{ email: string; sentAt: string }[]> {
  const rows = await db
    .select({ month: issues.month, period: issues.period, at: sends.sentAt })
    .from(sends)
    .innerJoin(issues, eq(issues.id, sends.issueId))
    .where(eq(sends.userId, userId))
    .orderBy(desc(sends.sentAt));
  return rows.map((r) => ({ email: issueWhat(r), sentAt: r.at.toISOString() }));
}

/** With the account: the records of what we sent it. */
export async function forgetNewsReader(tx: Db, userId: string): Promise<void> {
  await tx.delete(sends).where(eq(sends.userId, userId));
}
