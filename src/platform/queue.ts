/**
 * The outbox as the desk sees it (section 81): counts by topic, and what a person may do with an event that stopped.
 * Payloads are never read here: some hold addresses, tokens and words people wrote.
 */
import { and, asc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import type { Db } from './db/client';
import { ATTEMPTS_LIMIT, MAX_ATTEMPTS, outbox } from './db/tables';
import { cleanErrorText } from './safe-error';
import { audit } from './store';

/** Counting stops here, so the page costs the same however long a queue gets. */
export const QUEUE = { countTo: 5000, listed: 50, retryAtOnce: 200, noteMin: 10, noteMax: 300 } as const;

/** Its handler records each person before it sends, so a retry never emails anyone twice. */
const SENDS_ONCE = ['news.due'];

/** Events that must happen in the end, so nobody can drop them. */
const KEEP: Record<string, string> = {
  'proof.dropped': 'It deletes a private file.',
  'privacy.copy_dropped': 'It deletes a private file.',
  'support.file_dropped': 'It deletes a private file.',
  'dispute.file_dropped': 'It deletes a private file.',
  'legal.file_dropped': 'It deletes a private file.',
  'listing.logo_dropped': 'It deletes a logo nobody should see any more.',
  'review.deleted_by_writer': 'It deletes private files.',
  'review.writer_left': 'It deletes private files.',
  'privacy.copy_asked': 'Someone is waiting for a copy of their data.',
};
export const mustRun = (topic: string): string | null => KEEP[topic] ?? null;

const live = sql`${outbox.sentAt} is null and ${outbox.attempts} < ${ATTEMPTS_LIMIT}`;
const dead = sql`${outbox.sentAt} is null and ${outbox.attempts} >= ${ATTEMPTS_LIMIT}`;
/** Null is an event that stopped before this was noted: it may have sent something. */
const repeats = sql`${outbox.mailSent} is distinct from 0 and ${outbox.topic} not in (${sql.join(SENDS_ONCE.map((t) => sql`${t}`), sql`, `)})`;

interface TopicLine {
  topic: string;
  waiting: number;
  retrying: number;
  stopped: number;
  /** Stopped events whose retry may send an email again. */
  mayRepeat: number;
  oldest: Date;
  lastError: string | null;
}

export interface QueueState {
  topics: TopicLine[];
  waiting: number;
  retrying: number;
  stopped: number;
  /** The oldest event still being tried. */
  oldest: Date | null;
  /** There are more than we count. */
  more: { waiting: boolean; stopped: boolean };
}

export async function queueState(db: Db): Promise<QueueState> {
  const cols = { topic: outbox.topic, createdAt: outbox.createdAt, attempts: outbox.attempts, lastError: outbox.lastError };
  const w = db.select(cols).from(outbox).where(live).orderBy(asc(outbox.createdAt)).limit(QUEUE.countTo + 1).as('w');
  const s = db.select({ ...cols, repeats: sql<boolean>`${repeats}`.as('repeats') }).from(outbox).where(dead).orderBy(asc(outbox.topic), asc(outbox.createdAt)).limit(QUEUE.countTo + 1).as('s');
  const [waiting, stopped] = await Promise.all([
    db
      .select({
        topic: w.topic,
        n: sql<number>`count(*)::int`,
        retrying: sql<number>`(count(*) filter (where ${w.attempts} > 0))::int`,
        oldest: sql<Date>`min(${w.createdAt})`.mapWith(outbox.createdAt),
        lastError: sql<string | null>`(array_agg(${w.lastError} order by ${w.createdAt} desc) filter (where ${w.lastError} is not null))[1]`,
      })
      .from(w)
      .groupBy(w.topic),
    db
      .select({
        topic: s.topic,
        n: sql<number>`count(*)::int`,
        mayRepeat: sql<number>`(count(*) filter (where ${s.repeats}))::int`,
        oldest: sql<Date>`min(${s.createdAt})`.mapWith(outbox.createdAt),
        lastError: sql<string | null>`(array_agg(${s.lastError} order by ${s.createdAt} desc) filter (where ${s.lastError} is not null))[1]`,
      })
      .from(s)
      .groupBy(s.topic),
  ]);
  const topics = new Map<string, TopicLine>();
  for (const r of stopped) topics.set(r.topic, { topic: r.topic, waiting: 0, retrying: 0, stopped: r.n, mayRepeat: r.mayRepeat, oldest: r.oldest, lastError: r.lastError && cleanErrorText(r.lastError) });
  for (const r of waiting) {
    const t = topics.get(r.topic);
    topics.set(r.topic, {
      topic: r.topic,
      waiting: r.n,
      retrying: r.retrying,
      stopped: t?.stopped ?? 0,
      mayRepeat: t?.mayRepeat ?? 0,
      oldest: t && t.oldest < r.oldest ? t.oldest : r.oldest,
      lastError: t?.lastError ?? (r.lastError && cleanErrorText(r.lastError)),
    });
  }
  const total = (rows: { n: number }[]) => rows.reduce((t, r) => t + r.n, 0);
  return {
    topics: [...topics.values()].sort((a, b) => b.stopped - a.stopped || b.waiting - a.waiting || a.topic.localeCompare(b.topic)),
    waiting: Math.min(total(waiting), QUEUE.countTo),
    retrying: waiting.reduce((t, r) => t + r.retrying, 0),
    stopped: Math.min(total(stopped), QUEUE.countTo),
    oldest: waiting.reduce<Date | null>((o, r) => (o && o < r.oldest ? o : r.oldest), null),
    more: { waiting: total(waiting) > QUEUE.countTo, stopped: total(stopped) > QUEUE.countTo },
  };
}

/** For the desk's menu and My work, on every admin page: two short index reads. Counts to 100. */
export async function queuePulse(db: Db): Promise<{ stopped: number; stoppedSince: Date | null; oldest: Date | null }> {
  const first = db.select({ at: outbox.createdAt }).from(outbox).where(dead).limit(100).as('d');
  const [[s], [o]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int`, since: sql<Date | null>`min(${first.at})`.mapWith(outbox.createdAt) }).from(first),
    db.select({ at: outbox.createdAt }).from(outbox).where(live).orderBy(asc(outbox.createdAt)).limit(1),
  ]);
  return { stopped: s?.n ?? 0, stoppedSince: s?.since ?? null, oldest: o?.at ?? null };
}

export interface StoppedEvent {
  id: string;
  createdAt: Date;
  lastError: string | null;
  /** A retry may send an email again. */
  mayRepeat: boolean;
}

/** The oldest events of one topic that stopped. */
export async function stoppedEvents(db: Db, topic: string): Promise<StoppedEvent[]> {
  const rows = await db
    .select({ id: outbox.id, createdAt: outbox.createdAt, lastError: outbox.lastError, mayRepeat: sql<boolean>`${repeats}` })
    .from(outbox)
    .where(and(dead, eq(outbox.topic, topic)))
    .orderBy(asc(outbox.createdAt))
    .limit(QUEUE.listed);
  return rows.map((r) => ({ ...r, lastError: r.lastError && cleanErrorText(r.lastError) }));
}

/** How many of one topic stopped, and how many of those may repeat an email. Counts to 5,000. */
export async function stoppedCount(db: Db, topic: string): Promise<{ n: number; mayRepeat: number }> {
  const s = db.select({ repeats: sql<boolean>`${repeats}`.as('repeats') }).from(outbox).where(and(dead, eq(outbox.topic, topic))).limit(QUEUE.countTo).as('s');
  const [row] = await db.select({ n: sql<number>`count(*)::int`, mayRepeat: sql<number>`(count(*) filter (where ${s.repeats}))::int` }).from(s);
  return { n: row?.n ?? 0, mayRepeat: row?.mayRepeat ?? 0 };
}

/** One more try, not eight: each failed try of a handler that emails several people can repeat the first ones. */
const again = { attempts: MAX_ATTEMPTS - 1, claimedUntil: null };

const lockStopped = (tx: Db, where: SQL) =>
  tx
    .select({ id: outbox.id, topic: outbox.topic, createdAt: outbox.createdAt, mayRepeat: sql<boolean>`${repeats}` })
    .from(outbox)
    .where(and(dead, isNull(outbox.sentAt), where))
    .orderBy(asc(outbox.createdAt))
    .limit(QUEUE.retryAtOnce)
    .for('update', { skipLocked: true });

/** `repeatOk` is the person's yes to an email that may go twice. */
export async function retryEvent(db: Db, by: string, topic: string, id: string, repeatOk: boolean, now: Date): Promise<'done' | 'gone' | 'repeat'> {
  return db.transaction(async (tx) => {
    const [e] = await lockStopped(tx, and(eq(outbox.id, id), eq(outbox.topic, topic))!);
    if (!e) return 'gone';
    if (e.mayRepeat && !repeatOk) return 'repeat';
    await tx.update(outbox).set(again).where(eq(outbox.id, e.id));
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'reliability.event_retried', target: `event:${e.id}`, detail: { topic, mayRepeat: e.mayRepeat } }, now);
    return 'done';
  });
}

/** Up to 200 at a time, oldest first. Without `repeatOk`, those that may repeat an email stay. */
export async function retryTopic(db: Db, by: string, topic: string, repeatOk: boolean, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await lockStopped(tx, repeatOk ? eq(outbox.topic, topic) : and(eq(outbox.topic, topic), sql`not (${repeats})`)!);
    if (!rows.length) return 0;
    await tx.update(outbox).set(again).where(inArray(outbox.id, rows.map((r) => r.id)));
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'reliability.topic_retried', target: `topic:${topic}`, detail: { events: rows.length, mayRepeat: rows.filter((r) => r.mayRepeat).length } }, now);
    return rows.length;
  });
}

/** The event is deleted with whatever it held; the audit log keeps its topic, its date and the note. */
export async function dropEvent(db: Db, by: string, topic: string, id: string, note: string, now: Date): Promise<'done' | 'gone' | 'kept'> {
  if (mustRun(topic)) return 'kept';
  return db.transaction(async (tx) => {
    const [e] = await lockStopped(tx, and(eq(outbox.id, id), eq(outbox.topic, topic))!);
    if (!e) return 'gone';
    await tx.delete(outbox).where(eq(outbox.id, e.id));
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'reliability.event_dropped', target: `event:${e.id}`, detail: { topic, from: e.createdAt.toISOString(), note } }, now);
    return 'done';
  });
}
