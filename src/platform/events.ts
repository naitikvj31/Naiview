/**
 * Outbox delivery (section 12). Services write events in their own transaction with `emit`;
 * this drains them to handlers after each write request and on a schedule in production.
 * Handlers must be safe to run twice: a crash between "handled" and "marked sent" repeats the event. When one handler
 * fails, the ones before it are counted, so a retry runs only the rest.
 */
import { and, asc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from './db/client';
import { type Deps, MailUnsure } from './deps';
import { ATTEMPTS_LIMIT, MAX_ATTEMPTS, outbox } from './db/tables';
import { safeError } from './safe-error';
import { inZone } from './zone';

export type Handler = (deps: Deps, payload: Record<string, unknown>) => Promise<void>;

const CLAIM_MS = 60_000;
/** Delivered events are kept a week for debugging. Events that failed MAX_ATTEMPTS times stay until a person acts. */
const SENT_KEEP_MS = 7 * 86_400_000;

/** Deletes delivered events older than a week. Returns how many went. */
export async function sweepSentEvents(db: Db, now: Date): Promise<number> {
  const gone = await db
    .delete(outbox)
    .where(lt(outbox.sentAt, new Date(now.getTime() - SENT_KEEP_MS)))
    .returning({ one: sql<number>`1` });
  return gone.length;
}

/** Counts the emails a handler sends, or may have sent, so the desk can say whether a retry would repeat any. */
function countingMail(deps: Deps): { deps: Deps; sent: () => number } {
  let n = 0;
  const mailer: Deps['mailer'] = {
    async send(m) {
      try {
        await deps.mailer.send(m);
        n++;
      } catch (err) {
        if (err instanceof MailUnsure) n++;
        throw err;
      }
    },
  };
  return { deps: { ...deps, mailer }, sent: () => n };
}

export class EventBus {
  private readonly handlers = new Map<string, Handler[]>();

  on(topic: string, handler: Handler): this {
    this.handlers.set(topic, [...(this.handlers.get(topic) ?? []), handler]);
    return this;
  }

  /** Runs up to `limit` waiting events. Returns how many were handled. */
  async drain(deps: Deps, limit = 50): Promise<number> {
    const { db } = deps;
    const now = deps.now();
    const waiting = db
      .select({ id: outbox.id })
      .from(outbox)
      .where(and(isNull(outbox.sentAt), sql`${outbox.attempts} < ${ATTEMPTS_LIMIT}`, or(isNull(outbox.claimedUntil), lt(outbox.claimedUntil, now))))
      .orderBy(asc(outbox.createdAt))
      .limit(limit)
      .for('update', { skipLocked: true });
    const claimed = await db
      .update(outbox)
      .set({ claimedUntil: new Date(now.getTime() + CLAIM_MS) })
      .where(sql`${outbox.id} in (${waiting})`)
      .returning();
    claimed.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    let done = 0;
    for (const ev of claimed) {
      const handlers = this.handlers.get(ev.topic) ?? [];
      let at = ev.handled;
      let mail = countingMail(deps);
      try {
        // An event is handled in whichever request comes next, so that reader's zone must not reach its emails.
        for (; at < handlers.length; at++) {
          mail = countingMail(deps);
          const { deps: counted } = mail;
          await inZone('UTC', () => handlers[at]!(counted, ev.payload));
        }
        await db.update(outbox).set({ sentAt: deps.now(), claimedUntil: null }).where(eq(outbox.id, ev.id));
        done++;
      } catch (err) {
        const message = safeError(err);
        // Stopped at the same handler as last time: what it sent then counts too.
        const mailSent = Math.max(mail.sent(), at === ev.handled ? (ev.mailSent ?? 0) : 0);
        await db
          .update(outbox)
          .set({ attempts: ev.attempts + 1, handled: at, lastError: message, mailSent, claimedUntil: null })
          .where(eq(outbox.id, ev.id));
        deps.log(ev.attempts + 1 >= MAX_ATTEMPTS ? 'error' : 'warn', 'event handler failed', { topic: ev.topic, event: ev.id, attempt: ev.attempts + 1, error: message });
      }
    }
    return done;
  }

  /** Drains until nothing is left (tests and the scheduled job). */
  async drainAll(deps: Deps, max = 20): Promise<number> {
    let total = 0;
    for (let i = 0; i < max; i++) {
      const n = await this.drain(deps);
      total += n;
      if (n === 0) break;
    }
    return total;
  }
}
