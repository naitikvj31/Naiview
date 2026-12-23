/** In-app notifications (R05). A module adds one where it sends the matching email; the person reads them under Your account. */
import { and, asc, count, desc, eq, isNull, lt } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import { notifications } from './tables';

export type NoteKind = 'reviews' | 'account';
export type NoteRow = typeof notifications.$inferSelect;
const NOTES = { keepDays: 180, shown: 50 } as const;

export interface Note {
  /** Unique per person: the same key again adds nothing. */
  key: string;
  kind: NoteKind;
  text: string;
  href: string;
}

export async function notify(db: Db, userId: string, n: Note, now: Date): Promise<void> {
  await db.insert(notifications).values({ id: uuidv7(now.getTime()), userId, ...n, createdAt: now }).onConflictDoNothing();
}

export async function notesFor(db: Db, userId: string, kind: NoteKind | null): Promise<NoteRow[]> {
  return db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), kind ? eq(notifications.kind, kind) : undefined))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(NOTES.shown);
}

export async function unreadNotes(db: Db, userId: string): Promise<number> {
  const [r] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(r?.n ?? 0);
}

export async function readAllNotes(db: Db, userId: string, now: Date): Promise<number> {
  return (await db.update(notifications).set({ readAt: now }).where(and(eq(notifications.userId, userId), isNull(notifications.readAt))).returning({ id: notifications.id })).length;
}

/** For the data download: every notification still kept, oldest first. */
export async function allNotes(db: Db, userId: string): Promise<NoteRow[]> {
  return db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(asc(notifications.createdAt));
}

export async function sweepNotes(db: Db, now: Date): Promise<number> {
  return (await db.delete(notifications).where(lt(notifications.createdAt, new Date(now.getTime() - NOTES.keepDays * 86_400_000))).returning({ id: notifications.id })).length;
}
