/**
 * Passwords (section 43; screens P01, P04, P05): sign in with one, reset it by email, and add, change or remove it.
 * Codes keep working whatever happens here, so a forgotten or paused password never locks anyone out.
 */
import { randomToken, uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { hashPassword, verifyPassword } from '../../platform/password';
import { audit, emit, hitLimit } from '../../platform/store';
import { emailDomain, maskEmail } from '../../platform/text';
import { zoneFor } from '../../platform/zone';
import { emailDate, sendEmail } from '../../views/email/send';
import { checkNewPassword, PASSWORD, PW_MSG } from './domain';
import { notify } from './notes';
import * as repo from './repo';
import { placeOf, recipientOf, securePath, type StaffAct, startConfirmation, summariseAgent } from './service';

const MIN = 60_000;
const HOUR = 3600;
const PHC = /^\$argon2id\$/;

/** Where a change came from, for the email that tells the person about it. */
export interface Where {
  userAgent: string;
  country: string | null;
}

type Signed = Pick<Viewer, 'id' | 'sessionId'>;
type Fail = { kind: 'error'; message: string };

const told = (userId: string, where: Where, at: Date, extra: Record<string, unknown> = {}) => ({
  userId,
  at: at.toISOString(),
  device: summariseAgent(where.userAgent),
  country: where.country,
  ...extra,
});

/** When the password was set, and whether a sign-in has since found it in a known leak. */
export async function passwordFacts(deps: Pick<Deps, 'db'>, userId: string): Promise<{ setAt: Date | null; leaked: boolean }> {
  const u = await repo.findUserById(deps.db, userId);
  const setAt = u?.passwordSetAt ?? null;
  return { setAt, leaked: !!(setAt && u?.passwordLeakedAt) };
}

/**
 * After a password sign-in, the leak check a new password gets: the lists grow, so a password that passed when chosen
 * can turn up later. The first time it does, the person gets A08 and a warning until they change it. It runs after
 * the response, so sign-in is no slower, and the password stays in memory.
 */
export async function checkSignInLeak(deps: Deps, userId: string, pw: string, setAt: Date | null): Promise<void> {
  if (!setAt || !(await deps.leaks.leaked(pw))) return;
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    if (!(await repo.markPasswordLeaked(tx, userId, setAt, now))) return;
    await audit(tx, { actorId: null, actorKind: 'system', action: 'password.found_in_leak', target: `user:${userId}` }, now);
    await emit(tx, 'account.password_leaked', { userId, at: now.toISOString() }, now);
  });
}

const windowStart = (now: Date) => new Date(now.getTime() - PASSWORD.pauseMin * MIN);

/** After 3 wrong passwords for an email, the next try needs the person check. */
export async function needsHumanForPassword(deps: Deps, email: string): Promise<boolean> {
  const row = await repo.passwordFailsFor(deps.db, await deps.keys.hash('email', email));
  return !!row && row.firstAt > windowStart(deps.now()) && row.count >= PASSWORD.failsBeforeHuman;
}

/**
 * Counts a wrong password against an email, and pauses password sign-in at the 5th. The owner is emailed only when
 * the account has a password: anyone can type wrong passwords for an address with none.
 */
async function wrongPassword(deps: Deps, emailHash: string, user: repo.UserRow | undefined, where: Where): Promise<'wrong' | 'paused'> {
  const now = deps.now();
  const count = await repo.addPasswordFail(deps.db, emailHash, now, windowStart(now));
  if (count < PASSWORD.failsBeforePause) return 'wrong';
  await deps.db.transaction(async (tx) => {
    await repo.pausePassword(tx, emailHash, new Date(now.getTime() + PASSWORD.pauseMin * MIN), now);
    if (user?.passwordHash) {
      await audit(tx, { actorId: null, actorKind: 'system', action: 'password.paused', target: `user:${user.id}` }, now);
      await emit(tx, 'account.password_paused', told(user.id, where, now), now);
    }
  });
  return 'paused';
}

const isPaused = (row: { pausedUntil: Date | null } | undefined, now: Date) => !!row?.pausedUntil && row.pausedUntil > now;

export type PasswordSignIn = { kind: 'ok'; userId: string; needsDetails: boolean; setAt: Date | null } | { kind: 'wrong' | 'paused'; message: string };

/** The same answer, and the same work, whether or not the email has an account or a password. */
export async function signInWithPassword(deps: Deps, input: { email: string; password: string } & Where): Promise<PasswordSignIn> {
  const now = deps.now();
  const emailHash = await deps.keys.hash('email', input.email);
  if (isPaused(await repo.passwordFailsFor(deps.db, emailHash), now)) return { kind: 'paused', message: PW_MSG.paused };
  const user = emailDomain(input.email) === deps.config.staffDomain ? undefined : await repo.findUserByEmailHash(deps.db, emailHash);
  if (verifyPassword(input.password, user?.passwordHash ?? null) && user) {
    await repo.clearPasswordFails(deps.db, emailHash);
    return { kind: 'ok', userId: user.id, needsDetails: user.state === 'pending_details', setAt: user.passwordSetAt };
  }
  return (await wrongPassword(deps, emailHash, user, input)) === 'paused' ? { kind: 'paused', message: PW_MSG.paused } : { kind: 'wrong', message: PW_MSG.wrong };
}

/** Why a new password can't be used, or null. The leak check runs last: it is the only one that leaves NaiView. */
async function refusal(deps: Deps, user: repo.UserRow, pw: string): Promise<string | null> {
  const rule = checkNewPassword(pw, { email: await deps.keys.decrypt(user.emailEnc), name: user.displayName, company: user.companyName });
  if (rule) return rule;
  if (user.passwordHash && verifyPassword(pw, user.passwordHash)) return PW_MSG.same;
  const leaked = await deps.leaks.leaked(pw);
  if (leaked === null) return PW_MSG.leakUnknown;
  if (!leaked) return null;
  await repo.countLeakBlock(deps.db, deps.now());
  return PW_MSG.leaked;
}

/**
 * Adding a first password waits for an email code (section 58): otherwise someone holding a stolen session could
 * add one and keep a way in after every device is signed out. The hash waits in the confirmation until then.
 */
export async function startAddPassword(deps: Deps, viewer: Signed, pw: string): Promise<{ kind: 'sent'; id: string } | Fail> {
  const user = await repo.findUserById(deps.db, viewer.id);
  if (!user) return { kind: 'error', message: PW_MSG.empty };
  if (user.passwordHash) return { kind: 'error', message: 'You already have a password. Change it below.' };
  const bad = await refusal(deps, user, pw);
  if (bad) return { kind: 'error', message: bad };
  return startConfirmation(deps, viewer, 'password.add', { hash: hashPassword(pw) });
}

/** Runs inside the confirmation's transaction, once the code is right. */
export async function addConfirmedPassword(tx: Deps['db'], userId: string, detail: Record<string, unknown>, where: Where, now: Date): Promise<void> {
  const hash = detail.hash;
  if (typeof hash !== 'string' || !PHC.test(hash)) throw new Error('password confirmation without a hash');
  await repo.updateUser(tx, userId, { passwordHash: hash, passwordSetAt: now, passwordLeakedAt: null, updatedAt: now });
  await audit(tx, { actorId: userId, actorKind: 'user', action: 'password.added', target: `user:${userId}` }, now);
  await emit(tx, 'account.password_added', told(userId, where, now), now);
}

/** The current password proves it's the owner, and wrong ones count towards the same pause as sign-in. */
async function checkCurrent(deps: Deps, user: repo.UserRow, current: string, where: Where): Promise<string | null> {
  if (!user.passwordHash) return 'This account has no password.';
  if (isPaused(await repo.passwordFailsFor(deps.db, user.emailHash), deps.now())) return PW_MSG.paused;
  if (verifyPassword(current, user.passwordHash)) return null;
  return (await wrongPassword(deps, user.emailHash, user, where)) === 'paused' ? PW_MSG.paused : PW_MSG.currentWrong;
}

export type ChangeResult = { kind: 'ok'; signedOut: number } | { kind: 'error'; field: 'current' | 'password'; message: string };

/** A new password signs out every other device, and the person is emailed (A05). */
export async function changePassword(deps: Deps, viewer: Signed, input: { current: string; password: string } & Where): Promise<ChangeResult> {
  const user = await repo.findUserById(deps.db, viewer.id);
  if (!user) return { kind: 'error', field: 'current', message: PW_MSG.currentWrong };
  const wrong = await checkCurrent(deps, user, input.current, input);
  if (wrong) return { kind: 'error', field: 'current', message: wrong };
  const bad = await refusal(deps, user, input.password);
  if (bad) return { kind: 'error', field: 'password', message: bad };
  const hash = hashPassword(input.password);
  const now = deps.now();
  const signedOut = await deps.db.transaction(async (tx) => {
    await repo.updateUser(tx, user.id, { passwordHash: hash, passwordSetAt: now, passwordLeakedAt: null, updatedAt: now });
    const n = await repo.revokeOtherSessions(tx, user.id, viewer.sessionId, now);
    await audit(tx, { actorId: user.id, actorKind: 'user', action: 'password.changed', target: `user:${user.id}`, detail: { signedOut: n } }, now);
    await emit(tx, 'account.password_changed', told(user.id, input, now), now);
    return n;
  });
  return { kind: 'ok', signedOut };
}

export async function removePassword(deps: Deps, viewer: Signed, input: { current: string } & Where): Promise<{ kind: 'ok' } | Fail> {
  const user = await repo.findUserById(deps.db, viewer.id);
  if (!user) return { kind: 'error', message: PW_MSG.currentWrong };
  const wrong = await checkCurrent(deps, user, input.current, input);
  if (wrong) return { kind: 'error', message: wrong };
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await repo.updateUser(tx, user.id, { passwordHash: null, passwordSetAt: null, passwordLeakedAt: null, updatedAt: now });
    await audit(tx, { actorId: user.id, actorKind: 'user', action: 'password.removed', target: `user:${user.id}` }, now);
    await emit(tx, 'account.password_removed', told(user.id, input, now), now);
  });
  return { kind: 'ok' };
}

/**
 * Sends a reset link when the email has an account, and answers the same either way. The link goes out from the
 * outbox after the page is sent, so the answer takes as long whether or not there was one to send.
 */
export async function requestPasswordReset(deps: Deps, input: { email: string; network: string }): Promise<{ kind: 'sent' } | Fail> {
  const now = deps.now();
  const net = await hitLimit(deps.db, `pw-reset-net:${await deps.keys.hash('ip-prefix', input.network)}`, PASSWORD.resetsPerHourPerNetwork, HOUR, now);
  const emailHash = await deps.keys.hash('email', input.email);
  const mine = await hitLimit(deps.db, `pw-reset:${emailHash}`, PASSWORD.resetsPerHourPerEmail, HOUR, now);
  if (!net.ok || !mine.ok) return { kind: 'error', message: PW_MSG.resetLimit };
  if (emailDomain(input.email) === deps.config.staffDomain) return { kind: 'sent' };
  const user = await repo.findUserByEmailHash(deps.db, emailHash);
  if (!user) return { kind: 'sent' };
  const token = randomToken(32);
  await deps.db.transaction(async (tx) => {
    const id = uuidv7(now.getTime());
    await repo.openPasswordReset(tx, { id, userId: user.id, tokenHash: await deps.keys.hash('pw-reset', token), createdAt: now, expiresAt: new Date(now.getTime() + PASSWORD.resetMin * MIN) }, now);
    await emit(tx, 'account.password_reset_asked', { userId: user.id, token: await deps.keys.encrypt(token) }, now);
  });
  return { kind: 'sent' };
}

/**
 * Support sends the same reset link the person could ask for themselves (Z02), to their own address. Staff never see
 * or set a password. False when there is no password to reset, the account is locked or banned, or too many links went out.
 */
export async function sendResetByStaff(deps: Deps, a: StaffAct): Promise<boolean> {
  const now = deps.now();
  const user = await repo.findUserById(deps.db, a.userId);
  if (!user?.passwordHash || user.state === 'suspended' || user.state === 'banned') return false;
  if (!(await hitLimit(deps.db, `pw-reset:${user.emailHash}`, PASSWORD.resetsPerHourPerEmail, HOUR, now)).ok) return false;
  const token = randomToken(32);
  await deps.db.transaction(async (tx) => {
    await repo.openPasswordReset(tx, { id: uuidv7(now.getTime()), userId: user.id, tokenHash: await deps.keys.hash('pw-reset', token), createdAt: now, expiresAt: new Date(now.getTime() + PASSWORD.resetMin * MIN) }, now);
    await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'password.reset_sent_by_staff', target: `user:${user.id}`, detail: { reason: a.reason } }, now);
    await emit(tx, 'account.password_reset_asked', { userId: user.id, token: await deps.keys.encrypt(token) }, now);
  });
  return true;
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The reset link's account, while the link still works. */
export async function resetFor(deps: Deps, token: string): Promise<{ id: string; user: repo.UserRow; masked: string } | null> {
  if (!TOKEN.test(token)) return null;
  const row = await repo.livePasswordReset(deps.db, await deps.keys.hash('pw-reset', token), deps.now());
  const user = row ? await repo.findUserById(deps.db, row.userId) : undefined;
  return row && user ? { id: row.id, user, masked: maskEmail(await deps.keys.decrypt(user.emailEnc)) } : null;
}

export type ResetResult = { kind: 'done'; signedOut: number } | { kind: 'gone' } | Fail;

/** Sets the new password, ends every session, and lets password sign-in start again if it was paused. */
export async function resetPassword(deps: Deps, token: string, input: { password: string } & Where): Promise<ResetResult> {
  const found = await resetFor(deps, token);
  if (!found) return { kind: 'gone' };
  const { user } = found;
  const bad = await refusal(deps, user, input.password);
  if (bad) return { kind: 'error', message: bad };
  const hash = hashPassword(input.password);
  const now = deps.now();
  const n = await deps.db.transaction(async (tx) => {
    if (!(await repo.spendPasswordReset(tx, found.id, now))) return null;
    await repo.updateUser(tx, user.id, { passwordHash: hash, passwordSetAt: now, passwordLeakedAt: null, updatedAt: now });
    const ended = await repo.revokeAllSessions(tx, user.id, now);
    await repo.clearPasswordFails(tx, user.emailHash);
    await audit(tx, { actorId: user.id, actorKind: 'user', action: 'password.reset', target: `user:${user.id}`, detail: { signedOut: ended } }, now);
    await emit(tx, user.passwordHash ? 'account.password_changed' : 'account.password_added', told(user.id, input, now), now);
    return ended;
  });
  return n === null ? { kind: 'gone' } : { kind: 'done', signedOut: n };
}

const SEEN_NOTE = { A04: 'You added a password to your account.', A05: 'Your password was changed.', A22: 'Your password was removed. You sign in with an email code.' } as const;

async function sendSeen(deps: Deps, p: Record<string, unknown>, kind: 'A04' | 'A05' | 'A22', extra: Record<string, string> = {}): Promise<void> {
  const userId = String(p.userId);
  await notify(deps.db, userId, { key: `${kind}:${p.at}`, kind: 'account', text: SEEN_NOTE[kind], href: '/account/password' }, deps.now());
  const to = await recipientOf(deps, userId);
  if (!to) return;
  const at = new Date(String(p.at));
  await sendEmail(deps, to.email, kind, {
    firstName: to.firstName,
    when: emailDate(at, zoneFor(typeof p.country === 'string' ? p.country : null)),
    device: String(p.device),
    place: placeOf(p.country),
    securePath: await securePath(deps, userId, at),
    ...extra,
  });
}

export const passwordEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'account.password_added': (deps, p) => sendSeen(deps, p, 'A04'),
  'account.password_changed': (deps, p) => sendSeen(deps, p, 'A05'),
  'account.password_removed': (deps, p) => sendSeen(deps, p, 'A22', { method: 'Your password', remaining: 'an email code' }),
  'account.password_paused': async (deps, p) => {
    const to = await recipientOf(deps, String(p.userId));
    const at = new Date(String(p.at));
    await notify(deps.db, String(p.userId), { key: `A07:${p.at}`, kind: 'account', text: 'Password sign-in is paused after 5 wrong tries. Email codes still work.', href: '/account/password' }, deps.now());
    if (to) {
      await sendEmail(deps, to.email, 'A07', { firstName: to.firstName, when: emailDate(at, zoneFor(typeof p.country === 'string' ? p.country : null)), device: String(p.device), place: placeOf(p.country) });
    }
  },
  'account.password_leaked': async (deps, p) => {
    const userId = String(p.userId);
    await notify(deps.db, userId, { key: `A08:${p.at}`, kind: 'account', text: 'Your password is on a list of leaked passwords. Change it today.', href: '/account/password' }, deps.now());
    const to = await recipientOf(deps, userId);
    if (to) await sendEmail(deps, to.email, 'A08', { firstName: to.firstName });
  },
  'account.password_reset_asked': async (deps, p) => {
    const to = await recipientOf(deps, String(p.userId));
    if (to) await sendEmail(deps, to.email, 'A06', { resetPath: `/signin/reset/${await deps.keys.decrypt(String(p.token))}` });
  },
};
