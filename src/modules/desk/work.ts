/** Screen Z09: everything waiting for this person, from the queues their role works in, most urgent first. */
import { and, count, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { auditLog } from '../../platform/db/tables';
import type { Deps } from '../../platform/deps';
import { plural } from '../../platform/text';
import { draftsWaiting, FIX_FIELD_LABEL, fixesToCheck, listingsByIds } from '../catalog';
import { unreadNoCount } from '../help';
import { BAN_REASONS, banAppealList, bansWaiting, lockAppealList } from '../identity';
import { burstList } from '../invites';
import { type Decider, queuePage, REPORT_REASON_SHORT, reportCases, reviewRef } from '../reviews';
import { ASKS, grievanceList, scamReportList, topicLabel } from '../safety';
import { quarterDue, type StaffRole, teamOf } from '../staff';
import { deskList, URGENT_LABEL } from '../support';
import { reliabilitySignals } from './reliability';
import { CATALOG, DECIDERS, LOCK, GRIEVANCES, RELIABILITY, SAFETY, SUPPORT_DESK, TEAM } from './shell';
import { why } from './views';

export interface WorkItem {
  title: string;
  why: string;
  dueAt: Date | null;
  since: Date;
  href: string;
  /** Taking a review holds it for this person, so it is a form, not a link. */
  post?: boolean;
  action: string;
}

const DAY = 86_400_000;
const ASKED = new Map(ASKS);
const EACH = 20;

/** Work without a deadline counts as due a day after it came in, so it doesn't sink below everything with one. */
const urgency = (w: WorkItem) => (w.dueAt ?? new Date(w.since.getTime() + DAY)).getTime();

export async function workFor(deps: Deps, role: StaffRole, who: Decider, now: Date): Promise<WorkItem[]> {
  const has = (list: readonly StaffRole[]) => list.includes(role);
  const db = deps.db;
  const [queue, reports, bursts, locks, bansToApprove, banAppeals, grievances, scams, noAnswers, drafts, cases, fixes, team, signals] = await Promise.all([
    has(DECIDERS) ? queuePage(db, who, EACH) : [],
    has(DECIDERS) ? reportCases(db, who, 'all', now, EACH) : [],
    has(DECIDERS) ? burstList(deps) : [],
    has(LOCK) ? lockAppealList(db, 'open', EACH) : [],
    has(LOCK) ? bansWaiting(db) : [],
    has(LOCK) ? banAppealList(db, 'open', EACH) : [],
    has(GRIEVANCES) ? grievanceList(deps, 'open', EACH) : [],
    has(SAFETY) ? scamReportList(deps, 'open', EACH) : [],
    has(SAFETY) ? unreadNoCount(db) : 0,
    has(CATALOG) ? draftsWaiting(db, EACH) : [],
    has(SUPPORT_DESK) ? deskList(deps, 'open', { limit: EACH }) : [],
    has(CATALOG) ? fixesToCheck(db, now, EACH) : [],
    has(TEAM) ? teamOf(deps) : [],
    has(RELIABILITY) ? reliabilitySignals(deps) : [],
  ]);
  const products = new Map((await listingsByIds(db, [...new Set([...queue.map((q) => q.review.listingId), ...reports.map((r) => r.listingId), ...fixes.map((f) => f.listingId)])])).map((l) => [l.id, l.name]));
  const product = (id: string) => products.get(id) ?? 'a product';
  const items: WorkItem[] = [];

  for (const s of signals) items.push({ ...s, dueAt: null });
  for (const q of queue) {
    const holder = q.queue.claimedUntil && q.queue.claimedUntil >= now ? q.queue.claimedBy : null;
    if (holder && holder !== who.id) continue;
    const ref = reviewRef(q.review.publicId);
    const what = q.queue.kind === 'appeal' ? `Appeal on ${ref}` : q.queue.kind === 'edit' ? `Edit to ${ref}` : `Review ${ref}`;
    items.push({
      title: `${what} for ${product(q.review.listingId)}`,
      why: `${why(q).replace(/\.$/, '')}.${q.hasProof ? ' Proof attached.' : ''}`,
      dueAt: q.queue.dueAt,
      since: q.queue.createdAt,
      ...(holder ? { href: `/reviews/${q.review.publicId}`, action: 'Carry on deciding' } : { href: `/reviews/${q.review.publicId}/take`, post: true, action: 'Start deciding' }),
    });
  }
  for (const r of reports) {
    // A removal request waits for the reviewer's answer first.
    if (r.waitingUntil && r.waitingUntil > now && !r.answered) continue;
    items.push({
      title: `Reports on ${reviewRef(r.publicId)} for ${product(r.listingId)}`,
      why: `${plural(r.reports, 'report')}${r.business ? ' from the business' : ''}: ${REPORT_REASON_SHORT[r.reason]}.`,
      dueAt: r.dueAt,
      since: r.dueAt,
      href: `/reports/${r.publicId}`,
      action: 'Open the reports',
    });
  }
  for (const b of bursts) {
    items.push({
      title: `Review link burst for ${b.listing?.name ?? 'a product'}`,
      why: `${plural(b.reviews.length, 'review')} came through one shared link in a short time.`,
      dueAt: null,
      since: b.link.burstAt ?? now,
      href: '/review-links',
      action: 'Check the link',
    });
  }
  for (const a of locks) {
    items.push({ title: `Appeal ${a.ref} against an account lock`, why: `From ${a.name ?? 'a member'}.`, dueAt: a.dueAt, since: a.createdAt, href: `/appeals/${a.publicId}`, action: 'Open the appeal' });
  }
  // Nobody approves their own ask, or decides an appeal against a ban they asked for or approved.
  for (const b of bansToApprove.filter((x) => x.askedBy !== who.id)) {
    items.push({ title: `Ban ${b.ref} to approve`, why: `${BAN_REASONS[b.reason]}: ${b.name ?? 'a member with no name yet'}.`, dueAt: null, since: b.askedAt, href: `/bans/${b.publicId}`, action: 'Open the ban' });
  }
  for (const b of banAppeals.filter((x) => x.askedBy !== who.id && x.decidedBy !== who.id)) {
    items.push({ title: `Appeal ${b.ref} against a ban`, why: `From ${b.name ?? 'a member'}.`, dueAt: b.appealDueAt, since: b.appealedAt ?? b.askedAt, href: `/bans/${b.publicId}`, action: 'Open the appeal' });
  }
  for (const g of grievances) {
    items.push({ title: `Grievance ${g.caseId}`, why: `${topicLabel(g.topic)}.`, dueAt: g.dueAt, since: g.createdAt, href: `/grievances/${g.caseId}`, action: 'Open the grievance' });
  }
  for (const s of scams) {
    items.push({ title: `Scam report SC-${s.number}`, why: s.asked.length ? `Asked to: ${s.asked.map((k) => (ASKED.get(k) ?? k).toLowerCase()).join('; ')}.` : 'A message that used our name.', dueAt: null, since: s.createdAt, href: '/scam-reports', action: 'Open scam reports' });
  }
  if (noAnswers) {
    items.push({ title: `${plural(noAnswers, '“No” answer')} on help articles`, why: 'Readers said an article didn’t help.', dueAt: null, since: now, href: '/help-feedback', action: 'Read the feedback' });
  }
  for (const s of cases) {
    items.push({
      title: `Support case ${s.ref}: ${s.subject}`,
      why: s.urgent ? `Urgent: ${(URGENT_LABEL[s.urgent] ?? s.urgent).toLowerCase()}.` : s.manager ? 'They asked for a manager.' : s.business ? `From ${s.business}.` : 'From a reviewer.',
      dueAt: s.dueAt,
      since: s.statusAt,
      href: `/support/cases/${s.ref}`,
      action: 'Reply',
    });
  }
  for (const f of fixes) {
    const unclaimed = f.dueAt.getTime() === f.createdAt.getTime();
    items.push({
      title: `Listing fix ${f.ref} for ${product(f.listingId)}`,
      why: `${FIX_FIELD_LABEL[f.field]}. ${f.status === 'kept' ? 'The business says the page is right.' : unclaimed ? 'Nobody has claimed this listing.' : 'The business didn’t answer in time.'}`,
      dueAt: null,
      since: f.answeredAt ?? f.dueAt,
      href: `/listing-fixes/${f.ref}`,
      action: 'Check the source',
    });
  }
  // Nobody confirms their own access, so it isn't counted as theirs to do.
  const toConfirm = team.filter((l) => l.state === 'active' && !l.confirmed && l.id !== who.id).length;
  if (toConfirm) {
    items.push({
      title: `${plural(toConfirm, 'person’s access', 'people’s access')} to confirm this quarter`,
      why: 'Confirm each still needs their roles, or change or remove them.',
      dueAt: quarterDue(now),
      since: now,
      href: '/team',
      action: 'Open the team',
    });
  }
  for (const d of drafts) {
    items.push({ title: `New listing: ${d.listing.name}`, why: 'A business asked for it to be listed.', dueAt: null, since: d.request.createdAt, href: `/listings/${d.listing.slug}`, action: 'Check the listing' });
  }
  return items.sort((a, b) => urgency(a) - urgency(b));
}

// ---- Since you last looked -----------------------------------------------------------------------------

/** What others did in a role's areas, from the audit log, as one line each. */
const NEWS: [readonly StaffRole[], string, (n: number) => string][] = [
  [DECIDERS, 'review.decided', (n) => `${plural(n, 'review')} decided by others`],
  [DECIDERS, 'report.decided', (n) => `${plural(n, 'report')} decided by others`],
  [DECIDERS, 'review.appealed', (n) => `${plural(n, 'appeal')} sent by reviewers`],
  [SUPPORT_DESK, 'support.opened', (n) => plural(n, 'new support case')],
  [SUPPORT_DESK, 'support.staff_replied', (n) => `${plural(n, 'reply', 'replies')} from teammates`],
  [SUPPORT_DESK, 'support.rated', (n) => `${plural(n, 'case')} rated by customers`],
  [LOCK, 'account.locked', (n) => `${plural(n, 'account')} locked by others`],
  [LOCK, 'account.appealed', (n) => `${plural(n, 'appeal')} against a lock`],
  [LOCK, 'trust.ring_asked', (n) => `${plural(n, 'review ring')} sent for approval`],
  [LOCK, 'account.ban_asked', (n) => `${plural(n, 'ban')} sent for approval`],
  [LOCK, 'account.ban_appealed', (n) => `${plural(n, 'appeal')} against a ban`],
  [GRIEVANCES, 'safety.grievance_filed', (n) => `${plural(n, 'grievance')} filed`],
  [CATALOG, 'listing.requested', (n) => `${plural(n, 'new listing')} asked for`],
  [CATALOG, 'listing.fix_suggested', (n) => `${plural(n, 'fix', 'fixes')} suggested to listings`],
  [TEAM, 'staff.invited', (n) => `${plural(n, 'person', 'people')} invited to the desk`],
  [TEAM, 'staff.roles_changed', (n) => `${plural(n, 'role change')} by other admins`],
  [TEAM, 'staff.removed', (n) => `${plural(n, 'person', 'people')} removed from the desk`],
];

export interface Since {
  at: Date;
  lines: string[];
}

/** Counts what others did since this person's last look. Their own actions never count. */
export async function sinceLastLook(deps: Deps, role: StaffRole, memberId: string, from: { seq: number; at: Date }): Promise<Since> {
  const mine = NEWS.filter(([roles]) => roles.includes(role));
  if (!mine.length) return { at: from.at, lines: [] };
  const after = gt(auditLog.seq, from.seq);
  const rows = await deps.db
    .select({ action: auditLog.action, n: count() })
    .from(auditLog)
    .where(and(after, inArray(auditLog.action, mine.map(([, action]) => action)), or(isNull(auditLog.actorId), ne(auditLog.actorId, memberId))))
    .groupBy(auditLog.action);
  const counts = new Map(rows.map((r) => [r.action, Number(r.n)]));
  const lines = mine.flatMap(([, action, say]) => (counts.get(action) ? [say(counts.get(action)!)] : []));
  if (DECIDERS.includes(role)) {
    const [appealed] = await deps.db
      .select({ n: count() })
      .from(auditLog)
      .where(
        and(
          after,
          eq(auditLog.action, 'review.appealed'),
          sql`exists (select 1 from ${auditLog} decided where decided.target = ${auditLog.target} and decided.action = 'review.decided' and decided.actor_id = ${memberId} and decided.seq < ${auditLog.seq})`,
        ),
      );
    const n = Number(appealed?.n ?? 0);
    if (n) lines.unshift(`${n === 1 ? '1 of your decisions was' : `${n} of your decisions were`} appealed`);
  }
  return { at: from.at, lines };
}
