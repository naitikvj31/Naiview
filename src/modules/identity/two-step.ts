/**
 * Two-step sign-in (J08): a passkey or an authenticator app, asked after an email code or a password on a browser the
 * account hasn't used, plus 10 backup codes. Signing in with a passkey is already two steps, so it isn't asked again.
 */
import { and, count, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { randomBytes, randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { zoneFor } from '../../platform/zone';
import { emailDate, sendEmail } from '../../views/email/send';
import type { SignInMethod } from './domain';
import { notify } from './notes';
import type { Where } from './passwords';
import { placeOf, recipientOf, securePath, summariseAgent } from './service';
import { backupCodes, passkeys, pendingSignIns, sessions, twoStep, users } from './tables';
import {
  base32,
  codeKind,
  fromBase32,
  makeBackupCodes,
  matchStep,
  otpauthUri,
  readBackupCode,
  spacedKey,
  TWO_STEP,
  TWO_STEP_MSG,
  type TwoStepMethod,
} from './two-step-domain';

const MIN = 60_000;
type Signed = Pick<Viewer, 'id' | 'sessionId'>;

export interface TwoStepView {
  on: boolean;
  method: TwoStepMethod | null;
  codesLeft: number;
  passkeys: number;
  /** An unfinished setup: the app added but not proved, or the codes not saved yet. */
  setup: { method: TwoStepMethod; proved: boolean } | null;
}

async function rowOf(db: Db, userId: string) {
  const [row] = await db.select().from(twoStep).where(eq(twoStep.userId, userId)).limit(1);
  return row;
}

async function codesLeft(db: Db, userId: string): Promise<number> {
  const [r] = await db.select({ n: count() }).from(backupCodes).where(and(eq(backupCodes.userId, userId), isNull(backupCodes.usedAt)));
  return r?.n ?? 0;
}

async function passkeyCount(db: Db, userId: string): Promise<number> {
  const [r] = await db.select({ n: count() }).from(passkeys).where(eq(passkeys.userId, userId));
  return r?.n ?? 0;
}

export async function twoStepView(deps: Pick<Deps, 'db'>, userId: string): Promise<TwoStepView> {
  const [row, left, keys] = await Promise.all([rowOf(deps.db, userId), codesLeft(deps.db, userId), passkeyCount(deps.db, userId)]);
  const on = !!row?.onAt;
  return {
    on,
    method: on ? row!.method : null,
    codesLeft: on ? left : 0,
    passkeys: keys,
    setup: row && !row.onAt ? { method: row.method, proved: !!row.newCodesEnc } : null,
  };
}

/** When two-step sign-in was turned on, or null when it's off. */
export async function twoStepSince(db: Db, userId: string): Promise<Date | null> {
  return (await rowOf(db, userId))?.onAt ?? null;
}

/** Which of these people have two-step sign-in on. */
export async function twoStepUsers(db: Db, userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = await db.select({ id: twoStep.userId }).from(twoStep).where(and(inArray(twoStep.userId, userIds), isNotNull(twoStep.onAt)));
  return new Set(rows.map((r) => r.id));
}

/**
 * Marks a browser that gave this account's second step. It changes each time two-step sign-in is turned on, so every
 * browser, even one used before, gives the second step once after that.
 */
export async function browserTag(deps: Pick<Deps, 'keys'>, userId: string, since: Date): Promise<string> {
  return (await deps.keys.sign('two-step-browser', `${userId}:${since.getTime()}`)).slice(0, 16);
}

const codeHash = (deps: Pick<Deps, 'keys'>, userId: string, code: string) => deps.keys.hash('backup-code', `${userId}:${code}`);

/** Starts adding an authenticator app: a new secret, kept until a code from the app proves it was saved there. */
export async function startApp(deps: Deps, viewer: Signed): Promise<'started' | 'on'> {
  const now = deps.now();
  const row = await rowOf(deps.db, viewer.id);
  if (row?.onAt) return 'on';
  const secretEnc = await deps.keys.encrypt(base32(randomBytes(TWO_STEP.secretBytes)));
  const fresh = { method: 'app' as const, secretEnc, lastStep: 0, wrongCodes: 0, pausedUntil: null, newCodesEnc: null, newCodesAt: null, onAt: null, createdAt: now };
  await deps.db
    .insert(twoStep)
    .values({ userId: viewer.id, ...fresh })
    .onConflictDoUpdate({ target: twoStep.userId, set: fresh });
  return 'started';
}

/** The key and QR text of an app being added, or null when no app setup is open. */
export async function appSetup(deps: Pick<Deps, 'db' | 'keys'>, viewer: Signed): Promise<{ key: string; uri: string } | null> {
  const row = await rowOf(deps.db, viewer.id);
  if (!row || row.onAt || row.method !== 'app' || !row.secretEnc || row.newCodesEnc) return null;
  const [user] = await deps.db.select({ emailEnc: users.emailEnc }).from(users).where(eq(users.id, viewer.id)).limit(1);
  const b32 = await deps.keys.decrypt(row.secretEnc);
  return { key: spacedKey(b32), uri: otpauthUri(b32, user ? await deps.keys.decrypt(user.emailEnc) : 'NaiView') };
}

/** A code from the new app proves it holds the secret. Then the backup codes are made, to show before it turns on. */
export async function confirmApp(deps: Deps, viewer: Signed, input: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const row = await rowOf(deps.db, viewer.id);
  if (!row || row.onAt || row.method !== 'app' || !row.secretEnc) return { ok: false, message: TWO_STEP_MSG.pendingGone };
  const code = input.replace(/\s/g, '');
  if (!code) return { ok: false, message: TWO_STEP_MSG.appCodeEmpty };
  const step = await matchStep(fromBase32(await deps.keys.decrypt(row.secretEnc)), code, deps.now().getTime(), row.lastStep);
  if (step === null) return { ok: false, message: TWO_STEP_MSG.codeWrong };
  const newCodesEnc = await deps.keys.encrypt(JSON.stringify(makeBackupCodes()));
  await deps.db.update(twoStep).set({ lastStep: step, newCodesEnc, newCodesAt: deps.now() }).where(eq(twoStep.userId, viewer.id));
  return { ok: true };
}

/** Chooses passkeys as the second step. The person needs one already; the backup codes come next. */
export async function startPasskeyMethod(deps: Deps, viewer: Signed): Promise<'started' | 'on' | 'no-passkey'> {
  const now = deps.now();
  const row = await rowOf(deps.db, viewer.id);
  if (row?.onAt) return 'on';
  if (!(await passkeyCount(deps.db, viewer.id))) return 'no-passkey';
  const newCodesEnc = await deps.keys.encrypt(JSON.stringify(makeBackupCodes()));
  const fresh = { method: 'passkey' as const, secretEnc: null, lastStep: 0, wrongCodes: 0, pausedUntil: null, newCodesEnc, newCodesAt: now, onAt: null, createdAt: now };
  await deps.db
    .insert(twoStep)
    .values({ userId: viewer.id, ...fresh })
    .onConflictDoUpdate({ target: twoStep.userId, set: fresh });
  return 'started';
}

/**
 * True while new codes can still be shown or saved. Codes replacing the old ones were made just after a second step,
 * so they expire soon: a session left open later can't read them and keep a way in.
 */
const codesOpen = (row: { newCodesEnc: string | null; newCodesAt: Date | null; onAt: Date | null }, now: Date) =>
  !!row.newCodesEnc && (!row.onAt || (!!row.newCodesAt && now.getTime() - row.newCodesAt.getTime() <= TWO_STEP.newCodesMin * MIN));

/** The backup codes waiting to be saved: at the end of setup, or new ones replacing the old. */
export async function setupCodes(deps: Pick<Deps, 'db' | 'keys' | 'now'>, viewer: Signed): Promise<{ method: TwoStepMethod; codes: string[]; renewing: boolean } | null> {
  const row = await rowOf(deps.db, viewer.id);
  if (!row?.newCodesEnc || !codesOpen(row, deps.now())) return null;
  return { method: row.method, codes: JSON.parse(await deps.keys.decrypt(row.newCodesEnc)) as string[], renewing: !!row.onAt };
}

/**
 * The person saved the codes shown. At the end of setup this turns two-step sign-in on; when it's on already, the new
 * codes replace the old. Only the codes' hashes are kept from now on.
 */
export async function saveCodes(deps: Deps, viewer: Signed, where: Where): Promise<'on' | 'codes' | 'gone' | 'no-passkey'> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(twoStep).where(eq(twoStep.userId, viewer.id)).for('update');
    if (!row?.newCodesEnc || !codesOpen(row, now)) return 'gone';
    if (!row.onAt && row.method === 'passkey' && !(await passkeyCount(tx, viewer.id))) return 'no-passkey';
    const codes = JSON.parse(await deps.keys.decrypt(row.newCodesEnc)) as string[];
    await tx.delete(backupCodes).where(eq(backupCodes.userId, viewer.id));
    await tx.insert(backupCodes).values(await Promise.all(codes.map(async (c) => ({ id: uuidv7(now.getTime()), userId: viewer.id, codeHash: await codeHash(deps, viewer.id, c), createdAt: now }))));
    if (row.onAt) {
      await tx.update(twoStep).set({ newCodesEnc: null, newCodesAt: null }).where(eq(twoStep.userId, viewer.id));
      await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'two_step.codes_renewed', target: `user:${viewer.id}` }, now);
      return 'codes';
    }
    await tx.update(twoStep).set({ newCodesEnc: null, newCodesAt: null, onAt: now, wrongCodes: 0, pausedUntil: null }).where(eq(twoStep.userId, viewer.id));
    // A code from the app was just given. Choosing passkeys proved nothing new, so it doesn't count as a second step.
    if (row.method === 'app') await tx.update(sessions).set({ secondStepAt: now }).where(eq(sessions.id, viewer.sessionId));
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'two_step.on', target: `user:${viewer.id}`, detail: { method: row.method } }, now);
    await emit(tx, 'account.two_step_on', { userId: viewer.id, method: row.method, device: summariseAgent(where.userAgent), country: where.country, at: now.toISOString() }, now);
    return 'on';
  });
}

/** Turns it off: the app's secret and the backup codes go. The caller has just checked a second step. */
export async function turnOff(deps: Deps, viewer: Signed, where: Where): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const gone = await tx.delete(twoStep).where(eq(twoStep.userId, viewer.id)).returning({ method: twoStep.method, onAt: twoStep.onAt });
    await tx.delete(backupCodes).where(eq(backupCodes.userId, viewer.id));
    if (!gone[0]?.onAt) return false;
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'two_step.off', target: `user:${viewer.id}`, detail: { method: gone[0].method } }, now);
    await emit(tx, 'account.two_step_off', { userId: viewer.id, device: summariseAgent(where.userAgent), country: where.country, at: now.toISOString() }, now);
    return true;
  });
}

/** Stops a setup, or new codes not saved yet. Nothing changed, so nobody is told. */
export async function cancelSetup(deps: Pick<Deps, 'db'>, userId: string): Promise<void> {
  await deps.db.delete(twoStep).where(and(eq(twoStep.userId, userId), isNull(twoStep.onAt)));
  await deps.db.update(twoStep).set({ newCodesEnc: null, newCodesAt: null }).where(eq(twoStep.userId, userId));
}

/** Ten new backup codes to show. The old ones keep working until the person says they saved these. */
export async function startNewCodes(deps: Deps, viewer: Signed): Promise<boolean> {
  const newCodesEnc = await deps.keys.encrypt(JSON.stringify(makeBackupCodes()));
  const rows = await deps.db
    .update(twoStep)
    .set({ newCodesEnc, newCodesAt: deps.now() })
    .where(and(eq(twoStep.userId, viewer.id), isNotNull(twoStep.onAt)))
    .returning({ u: twoStep.userId });
  return rows.length > 0;
}

export type CheckResult = { kind: 'ok'; via: 'app' | 'backup'; left: number } | { kind: 'error'; message: string };

/** Checks a second step typed by the person: six digits from the app, or a backup code, which then can't be used again. */
export async function checkCode(deps: Deps, userId: string, input: string): Promise<CheckResult> {
  const now = deps.now();
  const row = await rowOf(deps.db, userId);
  if (!row?.onAt) return { kind: 'error', message: TWO_STEP_MSG.pendingGone };
  const kind = codeKind(input);
  if (!kind) return { kind: 'error', message: row.method === 'app' ? TWO_STEP_MSG.codeEmpty : 'Enter one of your backup codes, or use your passkey.' };

  if (kind === 'backup') {
    const limit = await hitLimit(deps.db, `backup-code:${userId}`, TWO_STEP.backupTriesPerHour, 3600, now);
    if (!limit.ok) return { kind: 'error', message: TWO_STEP_MSG.backupLimit };
    const hash = await codeHash(deps, userId, readBackupCode(input)!);
    const used = await deps.db
      .update(backupCodes)
      .set({ usedAt: now })
      .where(and(eq(backupCodes.userId, userId), eq(backupCodes.codeHash, hash), isNull(backupCodes.usedAt)))
      .returning({ id: backupCodes.id });
    if (!used.length) return { kind: 'error', message: TWO_STEP_MSG.backupWrong };
    return { kind: 'ok', via: 'backup', left: await codesLeft(deps.db, userId) };
  }

  if (row.method !== 'app' || !row.secretEnc) return { kind: 'error', message: 'Your second step is a passkey. Use it, or one of your backup codes.' };
  if (row.pausedUntil && row.pausedUntil > now) return { kind: 'error', message: TWO_STEP_MSG.paused };
  const step = await matchStep(fromBase32(await deps.keys.decrypt(row.secretEnc)), input.replace(/\s/g, ''), now.getTime(), row.lastStep);
  // Taking the step only if no newer one was taken meanwhile: two tabs can't both use one code.
  const taken =
    step !== null &&
    (await deps.db.update(twoStep).set({ lastStep: step, wrongCodes: 0 }).where(and(eq(twoStep.userId, userId), lt(twoStep.lastStep, step))).returning({ u: twoStep.userId })).length > 0;
  if (taken) return { kind: 'ok', via: 'app', left: await codesLeft(deps.db, userId) };
  const [after] = await deps.db
    .update(twoStep)
    .set({ wrongCodes: sql`${twoStep.wrongCodes} + 1` })
    .where(eq(twoStep.userId, userId))
    .returning({ wrong: twoStep.wrongCodes });
  if ((after?.wrong ?? 0) >= TWO_STEP.maxWrong) {
    await deps.db.update(twoStep).set({ wrongCodes: 0, pausedUntil: new Date(now.getTime() + TWO_STEP.pauseMin * MIN) }).where(eq(twoStep.userId, userId));
    await audit(deps.db, { actorId: userId, actorKind: 'user', action: 'two_step.paused', target: `user:${userId}` }, now);
    return { kind: 'error', message: TWO_STEP_MSG.paused };
  }
  return { kind: 'error', message: TWO_STEP_MSG.codeWrong };
}

/**
 * Records that this session gave a second step just now, for one change (section 58). The audit row is what the sign-in
 * history (X07) shows; `act` says what it was for.
 */
export async function markSecondStep(deps: Pick<Deps, 'db' | 'now'>, viewer: Signed, via: 'app' | 'backup' | 'passkey', act: string): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await tx.update(sessions).set({ secondStepAt: now }).where(eq(sessions.id, viewer.sessionId));
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'confirm.second_step', target: `user:${viewer.id}`, detail: { via, for: act, session: viewer.sessionId } }, now);
  });
}

/** True when the session gave a second step within the last `minutes`. */
export const steppedWithin = (viewer: Pick<Viewer, 'secondStepAt'>, now: Date, minutes: number): boolean =>
  !!viewer.secondStepAt && now.getTime() - viewer.secondStepAt.getTime() <= minutes * MIN;

/** A backup code was spent: say so, with how many are left (A19). */
export async function noteBackupUsed(deps: Deps, userId: string, left: number, where: Where): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'two_step.backup_used', target: `user:${userId}`, detail: { left } }, now);
    await emit(tx, 'account.backup_code_used', { userId, left, device: summariseAgent(where.userAgent), country: where.country, at: now.toISOString() }, now);
  });
}

// ---- A sign-in waiting for its second step ----

/** Holds a sign-in that passed its first step. Returns the token for this browser's cookie; only its hash is kept. */
export async function startPending(deps: Deps, p: { userId: string; audience: string; nextPath: string | null; signInMethod: SignInMethod }): Promise<string> {
  const now = deps.now();
  const token = randomToken(32);
  await deps.db.insert(pendingSignIns).values({
    id: uuidv7(now.getTime()),
    tokenHash: await deps.keys.hash('pending-sign-in', token),
    userId: p.userId,
    audience: p.audience,
    nextPath: p.nextPath,
    signInMethod: p.signInMethod,
    createdAt: now,
    expiresAt: new Date(now.getTime() + TWO_STEP.pendingMin * MIN),
  });
  return token;
}

export interface PendingView {
  id: string;
  userId: string;
  audience: string;
  nextPath: string | null;
  method: TwoStepMethod;
  signInMethod: SignInMethod | null;
  passkeys: number;
  codesLeft: number;
}

export async function readPending(deps: Pick<Deps, 'db' | 'keys' | 'now'>, token: string): Promise<PendingView | null> {
  const [p] = await deps.db
    .select()
    .from(pendingSignIns)
    .where(and(eq(pendingSignIns.tokenHash, await deps.keys.hash('pending-sign-in', token)), gt(pendingSignIns.expiresAt, deps.now())))
    .limit(1);
  if (!p) return null;
  const [row, keys, left] = await Promise.all([rowOf(deps.db, p.userId), passkeyCount(deps.db, p.userId), codesLeft(deps.db, p.userId)]);
  if (!row?.onAt) return null;
  return { id: p.id, userId: p.userId, audience: p.audience, nextPath: p.nextPath, method: row.method, signInMethod: p.signInMethod, passkeys: keys, codesLeft: left };
}

/** One more try at the second step; false once the sign-in has had its tries, and then it ends. */
export async function takePendingTry(db: Db, id: string): Promise<boolean> {
  const rows = await db
    .update(pendingSignIns)
    .set({ tries: sql`${pendingSignIns.tries} + 1` })
    .where(and(eq(pendingSignIns.id, id), lt(pendingSignIns.tries, TWO_STEP.pendingTries)))
    .returning({ id: pendingSignIns.id });
  if (rows.length) return true;
  await endPending(db, id);
  return false;
}

/** Ends the waiting sign-in; true if it was still there, so only one request can finish it. */
export async function endPending(db: Db, id: string): Promise<boolean> {
  return (await db.delete(pendingSignIns).where(eq(pendingSignIns.id, id)).returning({ id: pendingSignIns.id })).length > 0;
}

/** Ends this browser's waiting sign-ins for the account, after it signed in another way, such as a passkey. */
export async function endPendingFor(db: Db, userId: string): Promise<void> {
  await db.delete(pendingSignIns).where(eq(pendingSignIns.userId, userId));
}

// ---- Emails: A17 on, A18 off, A19 backup code used ----

async function tell(deps: Deps, p: Record<string, unknown>, kind: 'A17' | 'A18' | 'A19'): Promise<void> {
  const userId = String(p.userId);
  const at = new Date(String(p.at));
  const text =
    kind === 'A17' ? 'Two-step sign-in was turned on.' : kind === 'A18' ? 'Two-step sign-in was turned off.' : `A backup code was used to sign in. ${Number(p.left)} left.`;
  await notify(deps.db, userId, { key: `${kind}:${p.at}`, kind: 'account', text, href: '/account/two-step' }, deps.now());
  const to = await recipientOf(deps, userId);
  if (!to) return;
  const country = typeof p.country === 'string' ? p.country : null;
  const base = { firstName: to.firstName, when: emailDate(at, zoneFor(country)), device: String(p.device), place: placeOf(country), securePath: await securePath(deps, userId, at) };
  if (kind === 'A17') await sendEmail(deps, to.email, 'A17', { ...base, method: p.method === 'passkey' ? 'passkey' : 'app' });
  else if (kind === 'A18') await sendEmail(deps, to.email, 'A18', base);
  else await sendEmail(deps, to.email, 'A19', { ...base, left: Number(p.left ?? 0) });
}

export const twoStepEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'account.two_step_on': (deps, p) => tell(deps, p, 'A17'),
  'account.two_step_off': (deps, p) => tell(deps, p, 'A18'),
  'account.backup_code_used': (deps, p) => tell(deps, p, 'A19'),
};
