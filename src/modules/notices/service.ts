/** Announcing a change to the terms, the privacy notice or the subprocessors, and emailing the people it concerns. */
import { and, asc, count, desc, eq, gt, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { randomId, randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { EDGE_TAG } from '../../platform/http/context';
import { audit, emit, emitMany, hitLimit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { activeUserIdsAfter, recipientOf } from '../identity';
import { type Announce, DOC_NAME, DOC_PATH, dayLabel, earliestDay, NOTICE, SUBPROCESSORS_PATH, utcDay } from './domain';
import { announcements, followers } from './tables';

const DAY = 86_400_000;

export type DeskNotice = typeof announcements.$inferSelect;

const log = (tx: Db, staffId: string, ref: string, action: string, now: Date, detail?: Record<string, unknown>) =>
  audit(tx, { actorKind: 'staff', actorId: staffId, action: `notices.${action}`, target: `notice:${ref}`, detail }, now);

export async function announce(deps: Deps, staffId: string, v: Announce): Promise<string> {
  const now = deps.now();
  const ref = `PN-${randomId(6).toUpperCase()}`;
  const sub = v.kind === 'subprocessor' ? { company: v.company, purpose: v.purpose, data: v.data, region: v.region } : {};
  await deps.db.transaction(async (tx) => {
    await tx.insert(announcements).values({ id: uuidv7(now.getTime()), ref, kind: v.kind, changes: v.kind === 'subprocessor' ? [] : v.changes, ...sub, effectiveOn: v.effectiveOn, status: 'waiting', createdBy: staffId, createdAt: now });
    await log(tx, staffId, ref, 'announced', now, { kind: v.kind, effectiveOn: v.effectiveOn });
  });
  return ref;
}

async function lock(tx: Db, ref: string) {
  const [row] = await tx.select().from(announcements).where(eq(announcements.ref, ref)).limit(1).for('update');
  return row;
}

/**
 * A second person approves. The date must still be 30 days away, counted from today: a change approved late can't
 * shorten the notice, so it is withdrawn and announced again with a later date.
 */
export async function approveNotice(deps: Deps, staffId: string, ref: string): Promise<'approved' | 'same' | 'late' | 'gone'> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, ref);
    if (row?.status !== 'waiting') return 'gone';
    if (row.createdBy === staffId) return 'same';
    if (row.effectiveOn < earliestDay(now)) return 'late';
    await tx.update(announcements).set({ status: 'approved', decidedBy: staffId, decidedAt: now }).where(eq(announcements.id, row.id));
    await log(tx, staffId, ref, 'approved', now, { kind: row.kind, effectiveOn: row.effectiveOn });
    await emit(tx, 'notices.approved', { ref }, now);
    return 'approved';
  });
}

/** Either person can withdraw it while it waits. Once approved the emails are on their way, so it stays. */
export async function withdrawNotice(deps: Deps, staffId: string, ref: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await lock(tx, ref);
    if (row?.status !== 'waiting') return false;
    await tx.update(announcements).set({ status: 'withdrawn', decidedBy: staffId, decidedAt: now }).where(eq(announcements.id, row.id));
    await log(tx, staffId, ref, 'withdrawn', now);
    return true;
  });
}

/** The newest first, for the desk. */
export const noticeList = (deps: Pick<Deps, 'db'>): Promise<DeskNotice[]> => deps.db.select().from(announcements).orderBy(desc(announcements.createdAt)).limit(30);

/** For Approvals. */
export const noticesWaiting = (db: Db) =>
  db
    .select({ ref: announcements.ref, kind: announcements.kind, company: announcements.company, effectiveOn: announcements.effectiveOn, by: announcements.createdBy, at: announcements.createdAt })
    .from(announcements)
    .where(eq(announcements.status, 'waiting'));

/** Approved changes to one page that haven't taken effect yet, soonest first. */
export async function upcomingChanges(db: Db, doc: 'terms' | 'privacy', now: Date): Promise<{ effectiveOn: string; changes: string[] }[]> {
  return db
    .select({ effectiveOn: announcements.effectiveOn, changes: announcements.changes })
    .from(announcements)
    .where(and(eq(announcements.kind, doc), eq(announcements.status, 'approved'), gt(announcements.effectiveOn, utcDay(now))))
    .orderBy(asc(announcements.effectiveOn));
}

export interface Subprocessor {
  company: string;
  purpose: string;
  data: string;
  region: string;
  effectiveOn: string;
}

/** Approved subprocessors: `coming` until their date, then `added`. */
export async function announcedSubprocessors(db: Db, now: Date): Promise<{ coming: Subprocessor[]; added: Subprocessor[] }> {
  const rows = await db
    .select({ company: announcements.company, purpose: announcements.purpose, data: announcements.data, region: announcements.region, effectiveOn: announcements.effectiveOn })
    .from(announcements)
    .where(and(eq(announcements.kind, 'subprocessor'), eq(announcements.status, 'approved')))
    .orderBy(asc(announcements.effectiveOn));
  const list = rows.map((r) => ({ company: r.company ?? '', purpose: r.purpose ?? '', data: r.data ?? '', region: r.region ?? '', effectiveOn: r.effectiveOn }));
  const today = utcDay(now);
  return { coming: list.filter((s) => s.effectiveOn > today), added: list.filter((s) => s.effectiveOn <= today) };
}

/**
 * Runs with every outbox delivery: queues the next small batch of each approved announcement, one event per person,
 * and moves the cursor past them. Small batches keep other emails from waiting behind a notice to every account.
 */
export async function sendNotices(deps: Deps): Promise<{ policyEmails: number; subprocessorEmails: number }> {
  const now = deps.now();
  const counts = { policyEmails: 0, subprocessorEmails: 0 };
  const open = await deps.db.select({ ref: announcements.ref }).from(announcements).where(and(eq(announcements.status, 'approved'), isNull(announcements.sentAt)));
  for (const { ref } of open) {
    await deps.db.transaction(async (tx) => {
      const a = await lock(tx, ref);
      if (a?.status !== 'approved' || a.sentAt) return;
      const sub = a.kind === 'subprocessor';
      const ids = sub
        ? (
            await tx
              .select({ id: followers.id })
              .from(followers)
              .where(and(isNotNull(followers.confirmedAt), a.sentThrough ? gt(followers.id, a.sentThrough) : undefined))
              .orderBy(followers.id)
              .limit(NOTICE.batch)
          ).map((f) => f.id)
        : await activeUserIdsAfter(tx, a.sentThrough, NOTICE.batch);
      await emitMany(tx, sub ? 'notices.subprocessor_due' : 'notices.policy_due', ids.map((id) => ({ ref, to: id })), now);
      const done = ids.length < NOTICE.batch;
      await tx
        .update(announcements)
        .set({ sentThrough: ids.at(-1) ?? a.sentThrough, sent: a.sent + ids.length, sentAt: done ? now : null })
        .where(eq(announcements.id, a.id));
      if (done) await audit(tx, { actorKind: 'system', actorId: null, action: 'notices.sent', target: `notice:${ref}`, detail: { people: a.sent + ids.length } }, now);
      counts[sub ? 'subprocessorEmails' : 'policyEmails'] += ids.length;
    });
  }
  return counts;
}

/** Addresses nobody confirmed in time. */
export async function sweepNotices(deps: Deps): Promise<{ unconfirmedFollowers: number }> {
  const gone = await deps.db
    .delete(followers)
    .where(and(isNull(followers.confirmedAt), lt(followers.createdAt, new Date(deps.now().getTime() - NOTICE.confirmDays * DAY))))
    .returning({ id: followers.id });
  return { unconfirmedFollowers: gone.length };
}

const followHash = (deps: Pick<Deps, 'keys'>, email: string) => deps.keys.hash('follow-email', email);
const tokenHash = (deps: Pick<Deps, 'keys'>, token: string) => deps.keys.hash('follow-confirm', token);

/**
 * Someone asks to follow new subprocessors. Every answer but the connection limit looks the same, and the same work
 * is done for a new, waiting or confirmed address, so neither the page nor its timing shows which it was. The email
 * itself goes from the outbox, where the handler decides.
 */
export async function follow(deps: Deps, ip: string, email: string): Promise<'limited' | 'asked'> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `notices-follow:${await deps.keys.hash('ip', ip)}`, NOTICE.perIpHour, 3600, now)).ok) return 'limited';
  const hash = await followHash(deps, email);
  if (!(await hitLimit(deps.db, `notices-follow-to:${hash}`, NOTICE.perAddressDay, 86_400, now)).ok) return 'asked';
  const enc = await deps.keys.encrypt(email);
  await deps.db.transaction(async (tx) => {
    await tx.insert(followers).values({ id: uuidv7(now.getTime()), emailHash: hash, emailEnc: enc, createdAt: now }).onConflictDoNothing({ target: followers.emailHash });
    // A waiting address gets 3 days from its newest link; a confirmed one keeps its date. One statement either way.
    const [row] = await tx
      .update(followers)
      .set({ createdAt: sql`case when ${followers.confirmedAt} is null then ${now.toISOString()}::timestamptz else ${followers.createdAt} end` })
      .where(eq(followers.emailHash, hash))
      .returning({ id: followers.id });
    await emit(tx, 'notices.follow_link', { to: row!.id }, now);
  });
  return 'asked';
}

/** A confirm link that still works: its address is waiting, and the link is under 3 days old. */
async function pendingByToken(deps: Deps, db: Db, token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [row] = await db
    .select({ id: followers.id })
    .from(followers)
    .where(and(eq(followers.tokenHash, await tokenHash(deps, token)), isNull(followers.confirmedAt), gt(followers.createdAt, new Date(deps.now().getTime() - NOTICE.confirmDays * DAY))))
    .limit(1);
  return row ?? null;
}

export const confirmLinkWorks = async (deps: Deps, token: string): Promise<boolean> => !!(await pendingByToken(deps, deps.db, token));

export async function confirmFollow(deps: Deps, token: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const row = await pendingByToken(deps, tx, token);
    if (!row) return false;
    await tx.update(followers).set({ confirmedAt: now, tokenHash: null }).where(eq(followers.id, row.id));
    await audit(tx, { actorKind: 'system', actorId: null, action: 'notices.follow_confirmed', target: `follower:${row.id}` }, now);
    return true;
  });
}

/** In every B17: stops it without signing in. The signature is the only key. */
async function stopPath(deps: Pick<Deps, 'keys'>, followerId: string): Promise<string> {
  return `${SUBPROCESSORS_PATH}/stop/${followerId}.${await deps.keys.sign('follow-stop', followerId)}`;
}

export async function readStop(deps: Pick<Deps, 'keys'>, token: string): Promise<string | null> {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{32})$/.exec(token);
  return m && (await deps.keys.verify('follow-stop', m[1]!, m[2]!)) ? m[1]! : null;
}

/** Deletes the address. A second click, or an old link, changes nothing. */
export async function stopFollowing(deps: Deps, followerId: string): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const gone = await tx.delete(followers).where(eq(followers.id, followerId)).returning({ id: followers.id });
    if (gone.length) await audit(tx, { actorKind: 'system', actorId: null, action: 'notices.follow_stopped', target: `follower:${followerId}` }, now);
  });
}

const approved = async (deps: Deps, ref: string) => {
  const [a] = await deps.db.select().from(announcements).where(eq(announcements.ref, ref)).limit(1);
  return a?.status === 'approved' ? a : null;
};

export const noticeHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // The terms and privacy pages are cached at the edge: the notice shows before the first email lands.
  'notices.approved': (deps) => deps.edge.purge([EDGE_TAG.policies]),
  'notices.policy_due': async (deps, p) => {
    const a = await approved(deps, String(p.ref));
    if (!a || a.kind === 'subprocessor') return;
    const to = await recipientOf(deps, String(p.to));
    if (!to) return;
    await sendEmail(deps, to.email, 'B16', { firstName: to.firstName, doc: DOC_NAME[a.kind], date: dayLabel(a.effectiveOn), changes: a.changes, docPath: DOC_PATH[a.kind] });
  },
  'notices.subprocessor_due': async (deps, p) => {
    const a = await approved(deps, String(p.ref));
    if (a?.kind !== 'subprocessor') return;
    const [f] = await deps.db.select().from(followers).where(and(eq(followers.id, String(p.to)), isNotNull(followers.confirmedAt))).limit(1);
    if (!f) return;
    await sendEmail(deps, await deps.keys.decrypt(f.emailEnc), 'B17', {
      company: a.company ?? '',
      purpose: a.purpose ?? '',
      data: a.data ?? '',
      region: a.region ?? '',
      date: dayLabel(a.effectiveOn),
      stopPath: await stopPath(deps, f.id),
    });
  },
  // The link is made here, not in the request, so the raw token is never stored and a confirmed address costs the
  // request the same as a new one.
  'notices.follow_link': async (deps, p) => {
    const token = randomToken();
    const [f] = await deps.db
      .update(followers)
      .set({ tokenHash: await tokenHash(deps, token) })
      .where(and(eq(followers.id, String(p.to)), isNull(followers.confirmedAt), gt(followers.createdAt, new Date(deps.now().getTime() - NOTICE.confirmDays * DAY))))
      .returning({ emailEnc: followers.emailEnc });
    if (!f) return;
    await sendEmail(deps, await deps.keys.decrypt(f.emailEnc), 'B21', { path: `${SUBPROCESSORS_PATH}/confirm/${token}`, days: String(NOTICE.confirmDays) });
  },
};

/** Confirmed followers, for the desk. */
export async function followerCount(db: Db): Promise<number> {
  const [r] = await db.select({ n: count() }).from(followers).where(isNotNull(followers.confirmedAt));
  return Number(r?.n ?? 0);
}
