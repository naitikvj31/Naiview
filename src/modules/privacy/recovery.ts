/**
 * Account recovery (J09). Someone who got a sign-in code by email but lost every second step answers a question about
 * their own activity, then waits 72 hours while the account's email and its signed-in devices can stop it. After the
 * wait two-step sign-in and every passkey go. Business owners, and anyone who answers wrong twice, go to a person, who
 * can start the wait or turn it down, never skip it.
 */
import { and, eq, inArray, lte } from 'drizzle-orm';
import { randomId, randomToken, uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import { audit, emit, hitLimit } from '../../platform/store';
import { zoneFor } from '../../platform/zone';
import { emailDate, sendEmail } from '../../views/email/send';
import { firstListings, listingsByIds } from '../catalog';
import { clearSecondStep, notify, placeOf, recipientOf, secureAccount } from '../identity';
import { latestReviewedListing } from '../reviews';
import { openCase, staffReply } from '../support';
import { teamsOf } from '../vendors';
import { dueFrom, type Lost, NONE, questionChoices, RECOVERY, RECOVERY_MSG } from './recovery-domain';
import { recoveries } from './tables';

export type Recovery = typeof recoveries.$inferSelect;
const OPEN = ['asking', 'person', 'waiting'] as const;
const MIN = 60_000;
/** A finished recovery's page still shows for a week in the browser that asked. */
const SHOW_DAYS = 7;

const tokenHash = (deps: Pick<Deps, 'keys'>, token: string) => deps.keys.hash('recovery', token);

export type Started = { kind: 'started'; token: string } | { kind: 'limited' };

/** Where the right product sits must not be guessable, so the shuffle uses the system's random source. */
const fairRandom = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

export async function startRecovery(deps: Deps, p: { userId: string; lost: Exclude<Lost, 'email'>; device: string; country: string | null }): Promise<Started> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `recovery:${p.userId}`, RECOVERY.perDay, 86_400, now)).ok) return { kind: 'limited' };
  // Locking comes first and doesn't wait for the answer: whoever else is in is out now.
  if (p.lost === 'taken') await secureAccount(deps, p.userId);
  const token = randomToken(32);
  const hash = await tokenHash(deps, token);
  const [open] = await deps.db.select().from(recoveries).where(and(eq(recoveries.userId, p.userId), inArray(recoveries.state, [...OPEN]))).limit(1);
  if (open) {
    // A recovery already open: this browser follows it from now on. It doesn't start the wait again.
    await deps.db.update(recoveries).set({ tokenHash: hash }).where(eq(recoveries.id, open.id));
    return { kind: 'started', token };
  }
  const latest = await latestReviewedListing(deps.db, p.userId);
  const [right] = latest ? await listingsByIds(deps.db, [latest]) : [];
  const others = (await firstListings(deps.db, 40)).map((l) => ({ id: l.id, label: l.name }));
  const choices = questionChoices(right ? { id: right.id, label: right.name } : null, others, fairRandom);
  const owner = (await teamsOf(deps, p.userId)).some((t) => t.role === 'owner' && t.status === 'active');
  await deps.db.transaction(async (tx) => {
    const id = uuidv7(now.getTime());
    const ref = `R-${randomId(6, '0123456789')}`;
    await tx.insert(recoveries).values({
      id, ref, userId: p.userId, lost: p.lost, state: 'asking', owner, choices, answer: right?.id ?? NONE, tokenHash: hash, device: p.device, country: p.country, createdAt: now,
    });
    await audit(tx, { actorId: p.userId, actorKind: 'user', action: 'account.recovery_asked', target: `user:${p.userId}`, detail: { ref, lost: p.lost, owner } }, now);
  });
  return { kind: 'started', token };
}

/** The recovery this browser follows. One still asking ends after 30 minutes; a finished one shows for a week. */
export async function recoveryByToken(deps: Pick<Deps, 'db' | 'keys' | 'now'>, token: string): Promise<Recovery | null> {
  const [row] = await deps.db.select().from(recoveries).where(eq(recoveries.tokenHash, await tokenHash(deps, token))).limit(1);
  if (!row) return null;
  const now = deps.now().getTime();
  if (row.state === 'asking' && now - row.createdAt.getTime() > RECOVERY.askMinutes * MIN) return null;
  if (row.endedAt && now - row.endedAt.getTime() > SHOW_DAYS * 86_400_000) return null;
  return row;
}

export type Answered = { kind: 'waiting' | 'person' } | { kind: 'error'; field: 'answer' | 'files'; message: string } | { kind: 'gone' };

export async function answerRecovery(deps: Deps, row: Recovery, answer: string, files: File[]): Promise<Answered> {
  if (row.state !== 'asking') return { kind: 'gone' };
  if (!row.choices.some((c) => c.id === answer)) return { kind: 'error', field: 'answer', message: RECOVERY_MSG.pick };
  if (row.owner && !files.length) return { kind: 'error', field: 'files', message: RECOVERY_MSG.file };
  const right = answer === row.answer;
  if (row.owner) return toPerson(deps, row, right, files);
  if (right) return (await startWait(deps, row.id, { id: row.userId, kind: 'user' }, 'asking')) ? { kind: 'waiting' } : { kind: 'gone' };
  const wrong = row.wrong + 1;
  if (wrong < RECOVERY.wrongMax) {
    const moved = await deps.db.update(recoveries).set({ wrong }).where(and(eq(recoveries.id, row.id), eq(recoveries.wrong, row.wrong), eq(recoveries.state, 'asking'))).returning({ id: recoveries.id });
    return moved.length ? { kind: 'error', field: 'answer', message: RECOVERY_MSG.wrongOnce } : { kind: 'gone' };
  }
  return toPerson(deps, row, false, []);
}

const LOST_WORDS: Record<Recovery['lost'], string> = {
  second_step: 'their passkey or authenticator app, and their backup codes',
  taken: 'control of the account: they said someone else is using it',
};

/** A person takes over. The case is opened in the person's name, so replies reach the account's email. */
async function toPerson(deps: Deps, row: Recovery, right: boolean, files: File[]): Promise<Answered> {
  const now = deps.now();
  const moved = await deps.db
    .update(recoveries)
    .set({ state: 'person', wrong: right ? row.wrong : RECOVERY.wrongMax })
    .where(and(eq(recoveries.id, row.id), eq(recoveries.state, 'asking')))
    .returning({ id: recoveries.id });
  if (!moved.length) return { kind: 'gone' };
  const body = [
    `Recovery ${row.ref} needs a person. They lost ${LOST_WORDS[row.lost]}.`,
    `Activity question: ${right ? 'answered right' : 'answered wrong twice'}.`,
    row.owner ? 'They own a business on NaiView and attached proof of it.' : 'They don’t own a business on NaiView.',
    'Open them under People on the desk to start the 72-hour wait or turn it down. Never read codes to anyone.',
  ].join(' ');
  const opened = await openCase(deps, row.userId, { as: 'reviewer', vendorId: null, topic: 'account', productId: null, subject: `Account recovery ${row.ref}`, body, urgent: null }, files);
  if (opened.kind === 'invalid') {
    const msg = opened.errors.find((e) => e.field === 'files')?.message;
    // Only the files can be wrong here; the person picks again with the same answer.
    await deps.db.update(recoveries).set({ state: 'asking', wrong: row.wrong }).where(eq(recoveries.id, row.id));
    return { kind: 'error', field: 'files', message: msg ?? RECOVERY_MSG.file };
  }
  await deps.db.transaction(async (tx) => {
    if (opened.kind === 'opened') await tx.update(recoveries).set({ caseRef: opened.ref }).where(eq(recoveries.id, row.id));
    await audit(tx, { actorId: row.userId, actorKind: 'user', action: 'account.recovery_to_person', target: `user:${row.userId}`, detail: { ref: row.ref, right, owner: row.owner, case: opened.kind === 'opened' ? opened.ref : null } }, now);
  });
  return { kind: 'person' };
}

/** Starts the 72-hour wait. From the asking browser after a right answer, or by a person on the desk. */
async function startWait(deps: Deps, id: string, by: { id: string; kind: 'user' | 'staff' }, from: 'asking' | 'person', reason?: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(recoveries)
      .set({ state: 'waiting', dueAt: dueFrom(now) })
      .where(and(eq(recoveries.id, id), eq(recoveries.state, from)))
      .returning();
    if (!row) return false;
    await audit(tx, { actorId: by.id, actorKind: by.kind, action: 'account.recovery_waiting', target: `user:${row.userId}`, detail: { ref: row.ref, ...(reason ? { reason } : {}) } }, now);
    await emit(tx, 'account.recovery_started', { id: row.id }, now);
    return true;
  });
}

/** Ends an open recovery: the account's own email or device stopped it, the asker cancelled, or a person turned it down. */
async function endRecovery(deps: Deps, id: string, state: 'stopped' | 'declined', by: { id: string | null; kind: 'user' | 'staff' }, how: string, reason?: string): Promise<Recovery | null> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(recoveries)
      .set({ state, endedAt: now, endedBy: how })
      .where(and(eq(recoveries.id, id), inArray(recoveries.state, state === 'declined' ? ['person'] : [...OPEN])))
      .returning();
    if (!row) return null;
    await audit(tx, { actorId: by.id ?? row.userId, actorKind: by.kind, action: `account.recovery_${state}`, target: `user:${row.userId}`, detail: { ref: row.ref, how, ...(reason ? { reason } : {}) } }, now);
    return row;
  });
}

export const cancelRecovery = (deps: Deps, row: Recovery) => endRecovery(deps, row.id, 'stopped', { id: row.userId, kind: 'user' }, 'asker');

// ---- Stop recovery: the link in A13 and the account's notification ----

async function stopPath(deps: Pick<Deps, 'keys'>, id: string): Promise<string> {
  return `/signin/recover/stop/${id}.${await deps.keys.sign('recovery-stop', id)}`;
}

/** The open recovery a stop link names, or null. */
export async function readStop(deps: Pick<Deps, 'db' | 'keys'>, token: string): Promise<Recovery | null> {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{32})$/.exec(token);
  if (!m || !(await deps.keys.verify('recovery-stop', m[1]!, m[2]!))) return null;
  const [row] = await deps.db.select().from(recoveries).where(eq(recoveries.id, m[1]!)).limit(1);
  return row ?? null;
}

export const stopRecovery = (deps: Deps, row: Recovery) => endRecovery(deps, row.id, 'stopped', { id: null, kind: 'user' }, 'link');

// ---- The desk (Z03): a person starts the wait or turns it down ----

export interface DeskRecovery {
  id: string;
  ref: string;
  lost: Recovery['lost'];
  state: Recovery['state'];
  owner: boolean;
  wrong: number;
  caseRef: string | null;
  createdAt: Date;
  dueAt: Date | null;
}

export async function openRecoveryOf(deps: Pick<Deps, 'db'>, userId: string): Promise<DeskRecovery | null> {
  const [r] = await deps.db.select().from(recoveries).where(and(eq(recoveries.userId, userId), inArray(recoveries.state, [...OPEN]))).limit(1);
  return r ? { id: r.id, ref: r.ref, lost: r.lost, state: r.state, owner: r.owner, wrong: r.wrong, caseRef: r.caseRef, createdAt: r.createdAt, dueAt: r.dueAt } : null;
}

/** For the desk's act(): true when it changed something. */
export async function deskStartWait(deps: Deps, a: { userId: string; by: string; reason: string }): Promise<boolean> {
  const open = await openRecoveryOf(deps, a.userId);
  return !!open && open.state === 'person' && startWait(deps, open.id, { id: a.by, kind: 'staff' }, 'person', a.reason);
}

/** The reason goes to the person as a reply on their case, which emails them. */
export async function deskDecline(deps: Deps, a: { userId: string; by: string; reason: string }): Promise<boolean> {
  const open = await openRecoveryOf(deps, a.userId);
  if (!open || open.state !== 'person' || !(await endRecovery(deps, open.id, 'declined', { id: a.by, kind: 'staff' }, 'desk', a.reason))) return false;
  if (open.caseRef) await staffReply(deps, a.by, open.caseRef, `We couldn’t confirm recovery ${open.ref}, so the account stays as it is. ${a.reason}`, 'solved');
  return true;
}

// ---- After the wait ----

export async function finishRecoveries(deps: Deps): Promise<number> {
  const now = deps.now();
  const due = await deps.db.select({ id: recoveries.id }).from(recoveries).where(and(eq(recoveries.state, 'waiting'), lte(recoveries.dueAt, now))).limit(100);
  let n = 0;
  for (const { id } of due) {
    await deps.db.transaction(async (tx) => {
      const [row] = await tx
        .update(recoveries)
        .set({ state: 'done', endedAt: now, endedBy: 'wait' })
        .where(and(eq(recoveries.id, id), eq(recoveries.state, 'waiting')))
        .returning();
      if (!row) return;
      const cleared = await clearSecondStep(tx, row.userId, now, { id: null, kind: 'system' });
      await audit(tx, { actorId: null, actorKind: 'system', action: 'account.recovered', target: `user:${row.userId}`, detail: { ref: row.ref, ...cleared } }, now);
      await emit(tx, 'account.recovered', { id: row.id }, now);
      n++;
    });
  }
  return n;
}

/** Erasing an account takes its recoveries with it. */
export async function forgetRecoveries(tx: Deps['db'], userId: string): Promise<void> {
  await tx.delete(recoveries).where(eq(recoveries.userId, userId));
}

// ---- Emails: A13 when the wait starts, A14 when it ends ----

async function rowOf(deps: Deps, id: unknown): Promise<Recovery | null> {
  const [row] = await deps.db.select().from(recoveries).where(eq(recoveries.id, String(id))).limit(1);
  return row ?? null;
}

export const recoveryHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'account.recovery_started': async (deps, p) => {
    const row = await rowOf(deps, p.id);
    if (!row?.dueAt || row.state !== 'waiting') return;
    const zone = zoneFor(row.country);
    const path = await stopPath(deps, row.id);
    await notify(deps.db, row.userId, { key: `A13:${row.id}`, kind: 'account', text: `Someone asked to recover your account. Unless it’s stopped, it ends on ${emailDate(row.dueAt, zone)}.`, href: path }, deps.now());
    const to = await recipientOf(deps, row.userId);
    if (!to) return;
    await sendEmail(deps, to.email, 'A13', {
      firstName: to.firstName, when: emailDate(row.createdAt, zone), device: row.device, place: placeOf(row.country), due: emailDate(row.dueAt, zone), stopPath: path, taken: row.lost === 'taken',
    });
  },
  'account.recovered': async (deps, p) => {
    const row = await rowOf(deps, p.id);
    if (!row || row.state !== 'done') return;
    await notify(deps.db, row.userId, { key: `A14:${row.id}`, kind: 'account', text: 'Recovery is complete. Turn on two-step sign-in again.', href: '/account/two-step' }, deps.now());
    const to = await recipientOf(deps, row.userId);
    if (to) await sendEmail(deps, to.email, 'A14', { firstName: to.firstName });
  },
};
