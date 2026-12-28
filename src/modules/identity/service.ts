/** Identity use cases: one-time code sign-in, sessions and account details (sections 15 and 28). */
import { randomDigits, randomId, randomToken, timingSafeEqual, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps, Lang, Reader } from '../../platform/deps';
import { ipPrefix, type Viewer } from '../../platform/http/context';
import { audit, auditTrail, emit, hitLimit } from '../../platform/store';
import { displayNameFor, emailDomain, maskEmail, normalizeEmail } from '../../platform/text';
import { emailDate, sendEmail } from '../../views/email/send';
import { type Audience, CONFIRM, type DetailsOk, MSG, NEWS_WORDING, OTP, RETENTION, SESSION_DAYS, SIGN_IN_METHODS, type SignInMethod } from './domain';
import { closeLockAppeal, lockAppealsOf, sweepLockAppeals } from './appeals';
import { allNotes, notify, sweepNotes } from './notes';
import * as repo from './repo';
import type { ConfirmAction } from './tables';

const MIN = 60_000;
const DAY = 86_400_000;

export type RequestCodeResult =
  | { kind: 'sent'; challenge: string; masked: string }
  | { kind: 'error'; message: string };

/**
 * Sends a sign-in code. Answers the same way whether or not an account exists,
 * so the form can't be used to find out who has one.
 */
export async function requestCode(
  deps: Deps,
  input: { email: string; audience: Audience; nextPath: string | null; ip: string },
): Promise<RequestCodeResult> {
  const { db, keys } = deps;
  const now = deps.now();
  if (emailDomain(input.email) === deps.config.staffDomain) return { kind: 'error', message: MSG.staffEmail };
  const emailHash = await keys.hash('email', input.email);

  const networkHash = await keys.hash('ip-prefix', ipPrefix(input.ip));

  if (await repo.activePause(db, emailHash, networkHash, now)) return { kind: 'error', message: MSG.paused };

  const ipKey = `otp-send-ip:${await keys.hash('ip', input.ip)}`;
  const ipHit = await hitLimit(db, ipKey, OTP.sendsPerHourPerIp, 3600, now);
  if (!ipHit.ok) return { kind: 'error', message: MSG.ipLimit(Math.ceil(ipHit.retryAfterSec / 60)) };
  const emailHit = await hitLimit(db, `otp-send:${emailHash}:${networkHash}`, OTP.sendsPerHourPerEmail, 3600, now);
  if (!emailHit.ok) return { kind: 'error', message: MSG.sendLimit(Math.ceil(emailHit.retryAfterSec / 60)) };
  const allHit = await hitLimit(db, `otp-send-all:${emailHash}`, OTP.sendsPerHourPerEmailAll, 3600, now);
  if (!allHit.ok) return { kind: 'error', message: MSG.emailLimit(Math.ceil(allHit.retryAfterSec / 60)) };

  const id = uuidv7(now.getTime());
  const code = randomDigits(OTP.digits);
  const challenge = randomToken(32);
  const masked = maskEmail(input.email);

  await db.transaction(async (tx) => {
    await repo.cancelOpenCodes(tx, emailHash, networkHash, now);
    await repo.insertLoginCode(tx, {
      id,
      challengeHash: await keys.hash('challenge', challenge),
      emailHash,
      emailEnc: await keys.encrypt(input.email),
      emailMasked: masked,
      codeHash: await keys.hash('otp', `${id}:${code}`),
      audience: input.audience,
      nextPath: input.nextPath,
      networkHash,
      createdAt: now,
      expiresAt: new Date(now.getTime() + OTP.ttlMin * MIN),
    });
  });

  try {
    // A business sign-in proves the work address (F01); everyone else gets the plain sign-in code (A01).
    await sendEmail(deps, input.email, input.audience === 'business' ? 'F01' : 'A01', { code });
  } catch (err) {
    deps.log('error', 'sign-in code email failed', { error: String(err) });
    await repo.deleteLoginCode(db, id);
    return { kind: 'error', message: MSG.sendFailed };
  }
  return { kind: 'sent', challenge, masked };
}

export interface ChallengeView {
  masked: string;
  audience: Audience;
  resendAt: Date;
}

export async function describeChallenge(deps: Deps, challenge: string): Promise<ChallengeView | null> {
  const row = await repo.findOpenCodeByChallenge(deps.db, await deps.keys.hash('challenge', challenge));
  if (!row) return null;
  return {
    masked: row.emailMasked,
    audience: row.audience as Audience,
    resendAt: new Date(row.createdAt.getTime() + OTP.resendAfterSec * 1000),
  };
}

export async function resendCode(deps: Deps, challenge: string, ip: string): Promise<RequestCodeResult> {
  const row = await repo.findOpenCodeByChallenge(deps.db, await deps.keys.hash('challenge', challenge));
  if (!row) return { kind: 'error', message: MSG.noChallenge };
  const waitMs = row.createdAt.getTime() + OTP.resendAfterSec * 1000 - deps.now().getTime();
  if (waitMs > 0) return { kind: 'error', message: MSG.resendWait(Math.ceil(waitMs / 1000)) };
  const email = await deps.keys.decrypt(row.emailEnc);
  return requestCode(deps, { email, audience: row.audience as Audience, nextPath: row.nextPath, ip });
}

export type VerifyResult =
  | { kind: 'ok'; userId: string; isNew: boolean; needsDetails: boolean; nextPath: string | null; audience: Audience }
  | { kind: 'wrong'; message: string }
  | { kind: 'expired'; message: string }
  | { kind: 'paused'; message: string }
  | { kind: 'gone'; message: string };

export async function verifyCode(deps: Deps, challenge: string, code: string): Promise<VerifyResult> {
  const { db, keys } = deps;
  const now = deps.now();
  const row = await repo.findOpenCodeByChallenge(db, await keys.hash('challenge', challenge));
  if (!row) return { kind: 'gone', message: MSG.noChallenge };
  if (await repo.activePause(db, row.emailHash, row.networkHash, now)) return { kind: 'paused', message: MSG.paused };
  if (row.expiresAt <= now) return { kind: 'expired', message: MSG.codeExpired };

  const tries = await repo.takeTry(db, row.id, OTP.maxTries);
  if (tries === null) return { kind: 'gone', message: MSG.noChallenge };
  const expected = await keys.hash('otp', `${row.id}:${code}`);
  if (!timingSafeEqual(expected, row.codeHash)) {
    const all = await hitLimit(db, `otp-wrong:${row.emailHash}`, OTP.wrongPerHourPerEmailAll, 3600, now);
    if (tries >= OTP.maxTries || !all.ok) {
      await repo.setPause(db, row.emailHash, all.ok ? row.networkHash : repo.EVERY_NETWORK, new Date(now.getTime() + OTP.pauseMin * MIN));
      await repo.consumeCode(db, row.id, now);
      return { kind: 'paused', message: MSG.paused };
    }
    return { kind: 'wrong', message: MSG.codeWrong(OTP.maxTries - tries) };
  }

  if (!(await repo.consumeCode(db, row.id, now))) return { kind: 'gone', message: MSG.noChallenge };

  let user = await repo.findUserByEmailHash(db, row.emailHash);
  let isNew = false;
  if (!user) {
    const email = await keys.decrypt(row.emailEnc);
    user = await repo.insertUser(db, {
      id: uuidv7(now.getTime()),
      emailHash: row.emailHash,
      emailEnc: row.emailEnc,
      emailDomain: emailDomain(email),
      state: 'pending_details',
      verificationLevel: 1,
      createdAt: now,
      updatedAt: now,
    });
    isNew = true;
  }
  return {
    kind: 'ok',
    userId: user.id,
    isNew,
    needsDetails: user.state === 'pending_details',
    nextPath: row.nextPath,
    audience: row.audience as Audience,
  };
}

/** Creates a session and returns the raw token for the cookie. Only its hash is stored. */
export async function startSession(
  deps: Deps,
  userId: string,
  meta: { ipPrefix: string; userAgent: string; country?: string | null; newDevice?: boolean; secondStep?: boolean; method?: SignInMethod | null },
): Promise<string> {
  const now = deps.now();
  const token = randomToken(32);
  await deps.db.transaction(async (tx) => {
    await repo.insertSession(tx, {
      id: uuidv7(now.getTime()),
      tokenHash: await deps.keys.hash('session', token),
      userId,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + SESSION_DAYS * DAY),
      ipPrefixHash: await deps.keys.hash('ip-prefix', meta.ipPrefix),
      userAgent: summariseAgent(meta.userAgent),
      // Only a two-letter code is kept, so a city can never be stored.
      country: meta.country && /^[A-Z][A-Z0-9]$/.test(meta.country) ? meta.country : null,
      newDevice: meta.newDevice ?? false,
      secondStepAt: meta.secondStep ? now : null,
      signInMethod: meta.method ?? null,
    });
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'session.started', target: `user:${userId}` }, now);
  });
  return token;
}

export async function endSession(deps: Deps, token: string): Promise<void> {
  await repo.revokeSessionByHash(deps.db, await deps.keys.hash('session', token), deps.now());
}

/**
 * Looks up the viewer for a session token; slides the 30-day idle timeout at most once an hour. A business team's
 * limits (Y04) end it sooner, and then activity is noted every minute so the idle limit is right.
 */
export async function viewerFromToken(deps: Deps, token: string): Promise<Viewer | null> {
  const now = deps.now();
  const found = await repo.findLiveSession(deps.db, await deps.keys.hash('session', token), now);
  if (!found) return null;
  const { session, user } = found;
  const idle = now.getTime() - session.lastSeenAt.getTime();
  // A ban ends every session in the same transaction; this only stops one that slipped through.
  if (user.state === 'banned') {
    await repo.revokeSessionById(deps.db, user.id, session.id, now);
    return null;
  }
  if ((user.idleMinutes && idle > user.idleMinutes * MIN) || (user.sessionDays && now.getTime() - session.createdAt.getTime() > user.sessionDays * DAY)) {
    await repo.revokeSessionById(deps.db, user.id, session.id, now);
    return null;
  }
  if (idle > (user.idleMinutes ? MIN : 60 * MIN)) {
    const slide = now.getTime() + SESSION_DAYS * DAY;
    await repo.touchSession(deps.db, session.id, now, new Date(user.sessionDays ? Math.min(slide, session.createdAt.getTime() + user.sessionDays * DAY) : slide));
  }
  const email = await deps.keys.decrypt(user.emailEnc);
  return {
    id: user.id,
    sessionId: session.id,
    displayName: user.displayName,
    displayStyle: user.displayStyle,
    emailDomain: user.emailDomain,
    emailMasked: maskEmail(email),
    state: user.state as Viewer['state'],
    kind: user.kind as Viewer['kind'],
    verificationLevel: user.verificationLevel,
    createdAt: user.createdAt,
    companyName: user.companyName,
    deleteAt: user.deleteAt,
    profileHandle: user.profileHandle,
    secondStepAt: session.secondStepAt,
    timeZone: user.timeZone,
  };
}

export async function completeDetails(deps: Deps, userId: string, d: DetailsOk): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const done = await repo.finishDetails(tx, userId, {
      displayName: d.name,
      displayStyle: d.displayStyle,
      companyName: d.companyName,
      companyWebsite: d.companyWebsite,
      newsletter: d.newsletter,
      newsWording: d.newsletter ? NEWS_WORDING : null,
      termsAcceptedAt: now,
      updatedAt: now,
    });
    if (!done) return false;
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'account.created', target: `user:${userId}`, detail: { newsletter: d.newsletter, ...(d.newsletter ? { wording: NEWS_WORDING } : {}) } }, now);
    await emit(tx, 'account.created', { userId }, now);
    return true;
  });
}

export async function listMySessions(deps: Deps, userId: string) {
  return repo.listSessions(deps.db, userId, deps.now());
}

export async function endOtherSession(deps: Deps, userId: string, sessionId: string): Promise<void> {
  await repo.revokeSessionById(deps.db, userId, sessionId, deps.now());
}

/** "Sign out everywhere else": ends every other session and emails the person (A20). Returns how many ended. */
export async function endOtherSessions(deps: Deps, viewer: Pick<Viewer, 'id' | 'sessionId'>): Promise<number> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const count = await repo.revokeOtherSessions(tx, viewer.id, viewer.sessionId, now);
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'session.ended_others', target: `user:${viewer.id}`, detail: { count } }, now);
    if (count > 0) await emit(tx, 'account.signed_out_elsewhere', { userId: viewer.id, sessionId: viewer.sessionId, count, at: now.toISOString() }, now);
    return count;
  });
}

/** A short tag for "this browser has signed in to this account", kept in a cookie. It names nobody without the key. */
export async function deviceTag(deps: Pick<Deps, 'keys'>, userId: string): Promise<string> {
  return (await deps.keys.sign('known-device', userId)).slice(0, 12);
}

/** A browser this account never used signed in: record it, and email the person (A02) after the change is saved. */
export async function noteNewDevice(deps: Deps, userId: string, meta: { userAgent: string; country: string | null }): Promise<void> {
  const now = deps.now();
  const device = summariseAgent(meta.userAgent);
  await deps.db.transaction(async (tx) => {
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'session.new_device', target: `user:${userId}`, detail: { device, country: meta.country } }, now);
    await emit(tx, 'account.new_device', { userId, device, country: meta.country, at: now.toISOString() }, now);
  });
}

const SECURE_DAYS = 7;

/** The "Secure my account" link in A02. Signed, and good for 7 days; it can only sign this account out everywhere. */
export async function securePath(deps: Pick<Deps, 'keys'>, userId: string, at: Date): Promise<string> {
  const ms = String(at.getTime());
  return `/account/secure/${userId}.${ms}.${await deps.keys.sign('secure-account', `${userId}:${ms}`)}`;
}

export async function readSecureToken(deps: Pick<Deps, 'keys' | 'now'>, token: string): Promise<{ userId: string } | null> {
  const m = /^([0-9a-f-]{36})\.(\d{13})\.([0-9a-f]{32})$/.exec(token);
  if (!m) return null;
  const [, userId, ms, sig] = m;
  const age = deps.now().getTime() - Number(ms);
  if (age < 0 || age > SECURE_DAYS * DAY) return null;
  return (await deps.keys.verify('secure-account', `${userId}:${ms}`, sig!)) ? { userId: userId! } : null;
}

/**
 * "Secure my account" (A03): signs out every device and removes the password and every passkey, since someone who got
 * into the inbox for a moment could have added either, and both outlast the inbox. Email codes still work.
 * Two-step sign-in stays: the link only needs the inbox, and removing it here would let an inbox alone undo it. If
 * someone else turned it on, the owner recovers the account instead, which waits 72 hours (J09).
 */
export async function secureAccount(deps: Deps, userId: string): Promise<{ count: number; password: boolean; passkeys: number; twoStep: boolean }> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const count = await repo.revokeAllSessions(tx, userId, now);
    const password = !!(await repo.findUserById(tx, userId))?.passwordHash;
    if (password) await repo.updateUser(tx, userId, { passwordHash: null, passwordSetAt: null, updatedAt: now });
    const passkeys = await repo.deletePasskeysOf(tx, userId);
    const twoStep = !!(await repo.twoStepOf(tx, userId));
    await dropOpenEmailChange(tx, userId, now, 'secured', { id: userId, kind: 'user' });
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'session.secured', target: `user:${userId}`, detail: { count, password, passkeys, twoStepKept: twoStep } }, now);
    await emit(tx, 'account.secured', { userId, count, password, passkeys, twoStep, at: now.toISOString() }, now);
    return { count, password, passkeys, twoStep };
  });
}

/**
 * The end of a recovery (J09), inside the caller's transaction: every device signed out, and two-step sign-in, its
 * backup codes and every passkey removed, so the person signs in with an email code and sets them up again.
 */
export async function clearSecondStep(tx: Deps['db'], userId: string, now: Date, actor: { id: string | null; kind: 'user' | 'staff' | 'system' }): Promise<{ count: number; passkeys: number }> {
  const count = await repo.revokeAllSessions(tx, userId, now);
  await repo.deleteTwoStepOf(tx, userId);
  const passkeys = await repo.deletePasskeysOf(tx, userId);
  await repo.deletePendingOf(tx, userId);
  await dropOpenEmailChange(tx, userId, now, 'secured', actor);
  return { count, passkeys };
}

/**
 * Cancels a waiting change of email inside a bigger change: securing the account, or locking or banning it. Someone who got
 * in for a moment could have asked for one, and it must not finish after the owner took the account back.
 */
export async function dropOpenEmailChange(tx: Deps['db'], userId: string, now: Date, why: 'secured' | 'locked' | 'banned' | 'link' | 'account', actor: { id: string | null; kind: 'user' | 'staff' | 'system' }): Promise<boolean> {
  const open = await repo.findOpenEmailChange(tx, userId);
  if (!open || !(await repo.endEmailChange(tx, open.id, 'cancelled', now))) return false;
  await audit(tx, { actorId: actor.id, actorKind: actor.kind, action: 'email.change_cancelled', target: `user:${userId}`, detail: { why } }, now);
  await emit(tx, 'email_change.cancelled', { changeId: open.id }, now);
  return true;
}

/** “your password and 2 passkeys”, or '' when nothing was removed. */
export function removedWords(password: boolean, passkeys: number): string {
  const keys = passkeys ? `${passkeys} ${passkeys === 1 ? 'passkey' : 'passkeys'}` : '';
  const parts = [password ? 'your password' : '', keys].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '');
}

const REGION = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
/** The country's name, never a city. Cloudflare sends XX when it can't tell and T1 for Tor: both are 'Not known'. */
export const placeOf = (country: unknown): string => (typeof country === 'string' && /^[A-Z]{2}$/.test(country) && REGION.of(country)) || 'Not known';

/** Who an email goes to: the decrypted address and the first name to greet. Null if the account is gone. */
export async function recipientOf(
  deps: Pick<Deps, 'db' | 'keys'>,
  userId: string,
): Promise<{ email: string; firstName: string; replyEmails: boolean; reviewEmails: boolean | null; weeklyEmails: boolean; draftEmails: boolean; answerEmails: boolean; followEmails: boolean; language: Lang } | null> {
  const user = await repo.findUserById(deps.db, userId);
  if (!user) return null;
  return { email: await deps.keys.decrypt(user.emailEnc), firstName: user.displayName?.split(/\s+/)[0] || 'there', replyEmails: user.replyEmails, reviewEmails: user.reviewEmails, weeklyEmails: user.weeklyEmails, draftEmails: user.draftEmails, answerEmails: user.answerEmails, language: user.language,
    // Nobody is waiting for these: they stop with a locked account, and while a deletion runs.
    followEmails: user.followEmails && user.state === 'active' && !user.deleteAt };
}

/** Keeps the zone this person's emails write dates in. Not in the audit log: that would keep a trail of where they were. */
export const learnZone = (deps: Pick<Deps, 'db'>, userId: string, zone: string, guessed = false): Promise<void> => repo.keepZone(deps.db, userId, zone, guessed);

/** The zone and language kept for the account at this address. Null when there is no account. */
export async function memberReader(deps: Pick<Deps, 'db' | 'keys'>, email: string): Promise<Reader | null> {
  const user = await repo.findUserByEmailHash(deps.db, await emailKey(deps, email));
  return user ? { zone: user.timeZone, lang: user.language } : null;
}

/** A tick on the old buyer's guide box doesn't count: it never mentioned these emails. */
const readsNews = (user: { newsletter: boolean; newsWording: number | null }): boolean => user.newsletter && user.newsWording === NEWS_WORDING;

/** Where an issue of NaiView news goes, checked again as it is sent: null once they stopped it, or the account closed or is going. */
export async function newsAddressOf(deps: Pick<Deps, 'db' | 'keys'>, userId: string): Promise<string | null> {
  const user = await repo.findUserById(deps.db, userId);
  if (!user || user.state !== 'active' || user.kind !== 'member' || !readsNews(user) || user.deleteAt) return null;
  return deps.keys.decrypt(user.emailEnc);
}

/** What a moderator may know about a reviewer's account. Never the address itself, only its domain. */
export async function accountFacts(deps: Pick<Deps, 'db'>, userId: string): Promise<{ createdAt: Date; emailDomain: string } | null> {
  const user = await repo.findUserById(deps.db, userId);
  return user ? { createdAt: user.createdAt, emailDomain: user.emailDomain } : null;
}

/** `reviews` is null until the person chooses: their business role decides until then. */
export async function emailChoices(deps: Pick<Deps, 'db'>, userId: string): Promise<{ replies: boolean; reviews: boolean | null; weekly: boolean; drafts: boolean; answers: boolean; follows: boolean; news: boolean; language: Lang }> {
  const user = await repo.findUserById(deps.db, userId);
  return { replies: user?.replyEmails ?? true, reviews: user?.reviewEmails ?? null, weekly: user?.weeklyEmails ?? false, drafts: user?.draftEmails ?? true, answers: user?.answerEmails ?? true, follows: user?.followEmails ?? true, news: !!user && readsNews(user), language: user?.language ?? 'en' };
}

/** The hash that stands for an email everywhere, the same one an account carries, so others can match without the address. */
export async function emailKey(deps: Pick<Deps, 'keys'>, email: string): Promise<string> {
  return deps.keys.hash('email', email);
}

export async function emailKeyOf(deps: Pick<Deps, 'db'>, userId: string): Promise<string | null> {
  return (await repo.findUserById(deps.db, userId))?.emailHash ?? null;
}

/** The account an email address belongs to, for a nominee's request. Never shown to the person asking. */
export async function accountIdOf(deps: Pick<Deps, 'db' | 'keys'>, email: string): Promise<string | null> {
  return (await repo.findUserByEmailHash(deps.db, await deps.keys.hash('email', email)))?.id ?? null;
}

/** Optional emails a person can stop with one click. */
export type EmailTopic = 'replies' | 'reviews' | 'weekly' | 'drafts' | 'answers' | 'follows' | 'news';
const TOPICS: EmailTopic[] = ['replies', 'reviews', 'weekly', 'drafts', 'answers', 'follows', 'news'];
const CHOICE = { replies: 'replyEmails', reviews: 'reviewEmails', weekly: 'weeklyEmails', drafts: 'draftEmails', answers: 'answerEmails', follows: 'followEmails', news: 'newsletter' } as const;

/** A per-person link that stops one optional email without signing in. The signature is the only key. */
export async function emailStopPath(deps: Pick<Deps, 'keys'>, userId: string, topic: EmailTopic): Promise<string> {
  return `/emails/stop/${userId}.${topic}.${await deps.keys.sign('email-stop', `${userId}:${topic}`)}`;
}

export async function readStopToken(deps: Pick<Deps, 'keys'>, token: string): Promise<{ userId: string; topic: EmailTopic } | null> {
  const m = /^([0-9a-f-]{36})\.([a-z]+)\.([0-9a-f]{32})$/.exec(token);
  if (!m || !TOPICS.includes(m[2] as EmailTopic)) return null;
  const [, userId, topic, sig] = m;
  return (await deps.keys.verify('email-stop', `${userId}:${topic}`, sig!)) ? { userId: userId!, topic: topic as EmailTopic } : null;
}

export async function setEmailChoice(deps: Deps, userId: string, topic: EmailTopic, on: boolean, via: 'account' | 'link'): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const news = topic === 'news';
    await repo.updateUser(tx, userId, { [CHOICE[topic]]: on, ...(news ? { newsWording: on ? NEWS_WORDING : null } : {}), updatedAt: now });
    await audit(tx, { actorId: userId, actorKind: 'user', action: on ? 'emails.started' : 'emails.stopped', target: `user:${userId}`, detail: { topic, via, ...(news && on ? { wording: NEWS_WORDING } : {}) } }, now);
  });
}

/** The language a person's emails are written in. A save that changes nothing leaves no trace. */
export async function setEmailLanguage(deps: Deps, userId: string, language: Lang): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const [user] = await repo.lockUsers(tx, [userId]);
    if (!user || user.language === language) return;
    await repo.updateUser(tx, userId, { language, updatedAt: now });
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'emails.language', target: `user:${userId}`, detail: { language } }, now);
  });
}

/** Identity's own emails, sent from the outbox after the change is saved. */
export const identityEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'account.created': async (deps, p) => {
    const to = await recipientOf(deps, String(p.userId));
    if (to) await sendEmail(deps, to.email, 'B01', { firstName: to.firstName });
  },
  'account.new_device': async (deps, p) => {
    const to = await recipientOf(deps, String(p.userId));
    const at = new Date(String(p.at));
    await notify(deps.db, String(p.userId), { key: `sign-in:${p.at}`, kind: 'account', text: `New sign-in from ${String(p.device)}, ${placeOf(p.country)}.`, href: '/account#devices' }, deps.now());
    if (to) {
      await sendEmail(deps, to.email, 'A02', {
        firstName: to.firstName,
        when: emailDate(at),
        device: String(p.device),
        place: placeOf(p.country),
        securePath: await securePath(deps, String(p.userId), at),
        confirmPath: '/account/this-was-me',
      });
    }
  },
  'account.secured': async (deps, p) => {
    const to = await recipientOf(deps, String(p.userId));
    if (to) await sendEmail(deps, to.email, 'A03', { firstName: to.firstName, when: emailDate(new Date(String(p.at))), count: Number(p.count), removed: removedWords(p.password === true, Number(p.passkeys ?? 0)), twoStep: p.twoStep === true });
  },
  'account.signed_out_elsewhere': async (deps, p) => {
    const to = await recipientOf(deps, String(p.userId));
    const kept = (await repo.listSessions(deps.db, String(p.userId), deps.now())).find((s) => s.id === p.sessionId);
    if (to) {
      await sendEmail(deps, to.email, 'A20', {
        firstName: to.firstName,
        when: emailDate(new Date(String(p.at))),
        count: Number(p.count),
        device: kept?.userAgent ?? 'this browser',
      });
    }
  },
};

/** Readable device summary, e.g. "Chrome on Android". Never the full user-agent string. */
export function summariseAgent(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iPhone or iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'an unknown device';
  return `${browser} on ${os}`;
}

/** Deletes finished sign-in records (hourly housekeeping). Returns how many of each went. */
export async function sweepIdentity(
  deps: Deps,
): Promise<{
  codes: number;
  pauses: number;
  sessions: number;
  confirmations: number;
  passwordLinks: number;
  passwordFails: number;
  lockAppeals: number;
  passkeyChallenges: number;
  notifications: number;
  twoStep: number;
}> {
  const now = deps.now().getTime();
  const grace = new Date(now - RETENTION.spentCodeGraceMin * MIN);
  const codes = await repo.deleteSpentCodes(deps.db, grace);
  const pauses = await repo.deleteEndedPauses(deps.db, new Date(now));
  const sessions = await repo.deleteEndedSessions(deps.db, new Date(now - RETENTION.endedSessionDays * DAY));
  const confirmations = await repo.deleteSpentConfirmations(deps.db, grace);
  const pw = await repo.deleteEndedPasswordRows(deps.db, new Date(now - DAY), new Date(now));
  const lockAppeals = await sweepLockAppeals(deps.db, new Date(now));
  const passkeyChallenges = await repo.deleteOldPasskeyChallenges(deps.db, grace);
  const notifications = await sweepNotes(deps.db, new Date(now));
  // Sign-ins that waited too long for a second step, and two-step setups left for a day (J08).
  const twoStep = await repo.deleteStaleTwoStep(deps.db, new Date(now), new Date(now - DAY));
  return { codes, pauses, sessions, confirmations, passwordLinks: pw.links, passwordFails: pw.fails, lockAppeals, passkeyChallenges, notifications, twoStep };
}

// ---- Confirm it's you (section 58) ----

/** How the code email and the confirm page name each change. */
export const CONFIRM_WHAT: Record<ConfirmAction, string> = {
  'data.download': 'download your data',
  'account.delete': 'delete your account',
  'password.add': 'add a password',
  'passkey.add': 'add a passkey',
  'email.change': 'change your email',
  'vendor.handover': 'hand over a business page',
};

/** A new email is proved at the new address (A10); every other change at the account's own inbox (A23). */
async function sendConfirmCode(deps: Deps, user: repo.UserRow, action: ConfirmAction, detail: Record<string, unknown>, code: string): Promise<void> {
  if (action === 'email.change') return sendEmail(deps, await deps.keys.decrypt(String(detail.newEnc)), 'A10', { code }, user.language);
  await sendEmail(deps, await deps.keys.decrypt(user.emailEnc), 'A23', { code, what: CONFIRM_WHAT[action] });
}

type Signed = Pick<Viewer, 'id' | 'sessionId'>;

/** Sends a code for one change and returns the confirmation to show. */
export async function startConfirmation(deps: Deps, viewer: Signed, action: ConfirmAction, detail: Record<string, unknown>): Promise<{ kind: 'sent'; id: string } | { kind: 'error'; message: string }> {
  const now = deps.now();
  const user = await repo.findUserById(deps.db, viewer.id);
  if (!user) return { kind: 'error', message: MSG.sendFailed };
  const hit = await hitLimit(deps.db, `confirm-send:${viewer.id}`, CONFIRM.sendsPerHour, 3600, now);
  if (!hit.ok) return { kind: 'error', message: MSG.confirmSendLimit(Math.ceil(hit.retryAfterSec / 60)) };
  const id = uuidv7(now.getTime());
  const code = randomDigits(CONFIRM.digits);
  const row = { id, userId: viewer.id, sessionId: viewer.sessionId, action, detail, codeHash: await deps.keys.hash('confirm', `${id}:${code}`), createdAt: now, expiresAt: new Date(now.getTime() + CONFIRM.ttlMin * MIN) };
  await deps.db.transaction((tx) => repo.openConfirmation(tx, row, now));
  try {
    await sendConfirmCode(deps, user, action, detail, code);
  } catch (err) {
    deps.log('error', 'confirm code email failed', { error: String(err) });
    await repo.spendConfirmation(deps.db, id, now);
    return { kind: 'error', message: MSG.sendFailed };
  }
  return { kind: 'sent', id };
}

export interface ConfirmView {
  id: string;
  action: ConfirmAction;
  detail: Record<string, unknown>;
  masked: string;
  resendAt: Date;
}

/** The confirmation this session opened, while it can still be used or renewed. */
export async function confirmationView(deps: Deps, viewer: Signed & Pick<Viewer, 'emailMasked'>, id: string): Promise<ConfirmView | null> {
  const row = await repo.findConfirmation(deps.db, id, viewer.id, viewer.sessionId);
  if (!row) return null;
  const masked = row.action === 'email.change' ? String(row.detail.newMasked) : viewer.emailMasked;
  return { id: row.id, action: row.action, detail: row.detail, masked, resendAt: new Date(row.createdAt.getTime() + CONFIRM.resendAfterSec * 1000) };
}

export async function resendConfirmation(deps: Deps, viewer: Signed, id: string): Promise<{ kind: 'sent' } | { kind: 'error'; message: string } | { kind: 'gone' }> {
  const now = deps.now();
  const row = await repo.findConfirmation(deps.db, id, viewer.id, viewer.sessionId);
  const user = row ? await repo.findUserById(deps.db, viewer.id) : undefined;
  if (!row || !user) return { kind: 'gone' };
  const waitMs = row.createdAt.getTime() + CONFIRM.resendAfterSec * 1000 - now.getTime();
  if (waitMs > 0) return { kind: 'error', message: MSG.resendWait(Math.ceil(waitMs / 1000)) };
  const hit = await hitLimit(deps.db, `confirm-send:${viewer.id}`, CONFIRM.sendsPerHour, 3600, now);
  if (!hit.ok) return { kind: 'error', message: MSG.confirmSendLimit(Math.ceil(hit.retryAfterSec / 60)) };
  const code = randomDigits(CONFIRM.digits);
  await repo.renewConfirmation(deps.db, id, await deps.keys.hash('confirm', `${id}:${code}`), now, new Date(now.getTime() + CONFIRM.ttlMin * MIN));
  await sendConfirmCode(deps, user, row.action, row.detail, code);
  return { kind: 'sent' };
}

export type ConfirmResult = { kind: 'done' } | { kind: 'wrong' | 'expired' | 'usedUp'; message: string } | { kind: 'gone' };

/**
 * Checks the code and, when it is right, runs the change in the same transaction that spends the code: if the change
 * fails, the code still works, and two requests sent together can't both run it.
 */
export async function useConfirmation(
  deps: Deps,
  viewer: Signed,
  id: string,
  code: string,
  act: (tx: Deps['db'], c: { action: ConfirmAction; detail: Record<string, unknown> }) => Promise<void>,
): Promise<ConfirmResult> {
  const { db, keys } = deps;
  const now = deps.now();
  const row = await repo.findConfirmation(db, id, viewer.id, viewer.sessionId);
  if (!row) return { kind: 'gone' };
  if (row.expiresAt <= now) return { kind: 'expired', message: MSG.confirmExpired };
  const tries = await repo.takeConfirmTry(db, row.id, CONFIRM.maxTries);
  if (tries === null) return { kind: 'usedUp', message: MSG.confirmUsedUp };
  if (!timingSafeEqual(await keys.hash('confirm', `${row.id}:${code}`), row.codeHash)) {
    return tries >= CONFIRM.maxTries ? { kind: 'usedUp', message: MSG.confirmUsedUp } : { kind: 'wrong', message: MSG.confirmWrong(CONFIRM.maxTries - tries) };
  }
  const done = await db.transaction(async (tx) => {
    // Most of these changes write to the account, and the audit entry below comes first.
    await repo.lockUsers(tx, [viewer.id]);
    if (!(await repo.spendConfirmation(tx, row.id, now))) return false;
    // The session names the device and country in the sign-in history (X07).
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'confirm.passed', target: `user:${viewer.id}`, detail: { for: row.action, session: viewer.sessionId } }, now);
    await act(tx, { action: row.action, detail: row.detail });
    return true;
  });
  return done ? { kind: 'done' } : { kind: 'gone' };
}

// ---- Deleting an account (section 59). The privacy module runs the flow; the account's own state lives here. ----

/** Starts the wait before erasure. False when a delete was already waiting. */
/** `staffId`: the desk set it, for a nominee who sent proof. */
export async function markDeletion(tx: Deps['db'], userId: string, at: Date, keepReviews: boolean, now: Date, staffId?: string): Promise<boolean> {
  if (!(await repo.setDeletion(tx, userId, { at, keepReviews }, now))) return false;
  const actor = staffId ? { actorId: staffId, actorKind: 'staff' as const } : { actorId: userId, actorKind: 'user' as const };
  await audit(tx, { ...actor, action: 'account.delete_scheduled', target: `user:${userId}`, detail: { at: at.toISOString(), keepReviews } }, now);
  return true;
}

/** "Keep my account". False when no delete was waiting. */
export async function clearDeletion(tx: Deps['db'], userId: string, now: Date): Promise<boolean> {
  if (!(await repo.setDeletion(tx, userId, null, now))) return false;
  await audit(tx, { actorId: userId, actorKind: 'user', action: 'account.delete_cancelled', target: `user:${userId}` }, now);
  return true;
}

/** The delete waiting for this account: null when none, undefined when there is no such account. */
export async function pendingDeletion(deps: Pick<Deps, 'db'>, userId: string): Promise<{ at: Date; keepReviews: boolean } | null | undefined> {
  const user = await repo.findUserById(deps.db, userId);
  if (!user) return undefined;
  return user.deleteAt ? { at: user.deleteAt, keepReviews: user.deleteKeepReviews ?? true } : null;
}

export const deletionsDue = repo.deletionsDue;
/** Holds the account and says whether it is still due: the person may have kept it since it was listed. */
export async function holdDueAccount(tx: Db, userId: string, now: Date): Promise<boolean> {
  const [u] = await repo.lockUsers(tx, [userId]);
  return !!u?.deleteAt && u.deleteAt <= now;
}
export const remindersDue = repo.remindersDue;
export const markReminded = repo.markReminded;

/** Erases the account row and its sign-in records. The audit log keeps that it happened, under the bare id. */
export async function eraseAccount(tx: Deps['db'], user: { id: string; emailHash: string }, detail: Record<string, unknown>, now: Date): Promise<void> {
  await repo.eraseUser(tx, user);
  await audit(tx, { actorId: null, actorKind: 'system', action: 'account.erased', target: `user:${user.id}`, detail }, now);
}

/** What the account's own history says, in words, for the data download. */
const HISTORY: Record<string, string> = {
  'account.created': 'Created the account',
  'session.started': 'Signed in',
  'session.ended_others': 'Signed out everywhere else',
  'emails.started': 'Turned an email on',
  'emails.stopped': 'Turned an email off',
  'emails.language': 'Changed the language of their emails',
  'confirm.passed': 'Confirmed it was them with a code',
  'confirm.second_step': 'Confirmed it was them with their second step',
  'data.requested': 'Asked for a copy of their data',
  'data.downloaded': 'Downloaded a copy of their data',
  'account.delete_scheduled': 'Asked to delete the account',
  'account.delete_cancelled': 'Kept the account',
  'profile.shown': 'Turned the public profile on',
  'profile.hidden': 'Turned the public profile off',
  'account.signed_out_by_staff': 'NaiView support signed them out everywhere',
  'account.locked': 'The NaiView Trust team locked the account',
  'account.unlocked': 'The NaiView Trust team unlocked the account',
  'account.appealed': 'Appealed the lock',
  'account.appeal_decided': 'The NaiView Trust team decided the appeal',
  'account.banned': 'The NaiView Trust team banned the account',
  'account.ban_appealed': 'Appealed the ban',
  'account.ban_lifted': 'The NaiView Trust team lifted the ban',
  'account.ban_appeal_decided': 'The NaiView Trust team decided the appeal against the ban',
  'password.added': 'Added a password',
  'password.changed': 'Changed the password',
  'password.reset': 'Chose a new password from an email link',
  'password.removed': 'Removed the password',
  'password.paused': 'Password sign-in paused after 5 wrong tries',
  'password.found_in_leak': 'Your password was found on a list leaked from another website',
  'passkey.added': 'Added a passkey',
  'passkey.removed': 'Removed a passkey',
  'session.secured': 'Secured the account: signed out everywhere, password and passkeys removed',
  'email.change_asked': 'Asked to move the account to a new email',
  'email.change_cancelled': 'The move to a new email was cancelled',
  'email.changed': 'The account moved to a new email',
};

/** The account part of a data download: profile, choices, sign-ins and history. */
export async function accountExport(deps: Pick<Deps, 'db' | 'keys' | 'now'>, userId: string) {
  const user = await repo.findUserById(deps.db, userId);
  if (!user) return null;
  const [sessions, trail, appeals, keys, notes, twoStep] = await Promise.all([
    repo.allSessions(deps.db, userId),
    auditTrail(deps.db, `user:${userId}`, Object.keys(HISTORY), 1000),
    lockAppealsOf(deps.db, userId),
    repo.passkeysOf(deps.db, userId),
    allNotes(deps.db, userId),
    repo.twoStepOf(deps.db, userId),
  ]);
  return {
    account: {
      name: user.displayName,
      email: await deps.keys.decrypt(user.emailEnc),
      nameOnReviews: user.displayStyle === 'full' ? 'Full name' : user.displayStyle === 'initials' ? 'Initials' : 'First name and initial',
      company: user.companyName,
      companyWebsite: user.companyWebsite,
      timeZone: user.timeZone,
      emailLanguage: user.language === 'hi' ? 'Hindi' : 'English',
      memberSince: user.createdAt.toISOString(),
      termsAccepted: user.termsAcceptedAt?.toISOString() ?? null,
      emailChoices: { businessReplies: user.replyEmails, newReviewsOfMyBusiness: user.reviewEmails ?? 'by role', weeklySummaryOfMyBusiness: user.weeklyEmails, draftReminder: user.draftEmails, questionsAndAnswers: user.answerEmails, whatIFollow: user.followEmails, productNews: readsNews(user) },
      deleteOn: user.deleteAt?.toISOString() ?? null,
      publicProfile: user.profileHandle ? `/reviewers/${user.profileHandle}` : null,
      passwordSet: user.passwordSetAt?.toISOString() ?? null,
      passwordFoundInLeak: user.passwordLeakedAt?.toISOString() ?? null,
      // The app's secret and the backup codes stay out: they would let anyone holding this file sign in.
      twoStepSignIn: twoStep ? { on: twoStep.onAt.toISOString(), secondStep: twoStep.method === 'app' ? 'Authenticator app' : 'Passkey', backupCodesLeft: twoStep.codesLeft } : null,
    },
    signIns: sessions.map((s) => ({
      device: s.userAgent ?? 'A browser',
      place: placeOf(s.country),
      signedIn: s.createdAt.toISOString(),
      signedInWith: s.signInMethod ? SIGN_IN_METHODS[s.signInMethod] : null,
      lastActive: s.lastSeenAt.toISOString(),
      ended: (s.revokedAt ?? (s.expiresAt <= deps.now() ? s.expiresAt : null))?.toISOString() ?? null,
    })),
    passkeys: keys.map((k) => ({ madeOn: k.name, added: k.createdAt.toISOString(), lastUsed: k.lastUsedAt?.toISOString() ?? null })),
    notifications: notes.map((n) => ({ text: n.text, at: n.createdAt.toISOString(), read: n.readAt?.toISOString() ?? null })),
    history: trail.map((r) => ({ what: HISTORY[r.action] ?? r.action, at: r.at.toISOString() })),
    appeals,
  };
}

/** What the desk says about a person (Z02, Z03). The address is always partly hidden. */
export interface PersonLine {
  id: string;
  name: string | null;
  emailMasked: string;
  state: Viewer['state'];
  createdAt: Date;
}

export interface PersonView extends PersonLine {
  emailDomain: string;
  companyName: string | null;
  deleteAt: Date | null;
  lockReason: string | null;
  lockedAt: Date | null;
  liveSessions: number;
  lastSeenAt: Date | null;
  /** A move to a new email that waits: only the new domain, as for the current address. */
  emailMove: { toDomain: string; dueAt: Date } | null;
  hasPassword: boolean;
}

const lineOf = async (deps: Pick<Deps, 'keys'>, u: repo.UserRow): Promise<PersonLine> => ({
  id: u.id,
  name: u.displayName,
  emailMasked: maskEmail(await deps.keys.decrypt(u.emailEnc)),
  state: u.state as Viewer['state'],
  createdAt: u.createdAt,
});

/** By the exact address, or by part of the name. Addresses are stored encrypted, so part of one can't be searched. */
export async function findPeople(deps: Deps, q: string): Promise<PersonLine[]> {
  const t = q.trim();
  if (t.includes('@')) {
    const email = normalizeEmail(t);
    const u = email ? await repo.findUserByEmailHash(deps.db, await emailKey(deps, email)) : undefined;
    return u ? [await lineOf(deps, u)] : [];
  }
  if ((t.match(/\p{L}/gu) ?? []).length < 2) return [];
  return Promise.all((await repo.usersByName(deps.db, t, 20)).map((u) => lineOf(deps, u)));
}

export interface Teammate {
  id: string;
  name: string | null;
  /** The part before the @: everyone on a team shares the domain. */
  local: string;
  lastSeenAt: Date | null;
}

/** How a business's team page names its people. */
export async function teammates(deps: Pick<Deps, 'db' | 'keys'>, ids: string[]): Promise<Map<string, Teammate>> {
  const rows = await repo.usersSeen(deps.db, ids);
  const out = new Map<string, Teammate>();
  for (const { user: u, lastSeenAt } of rows) out.set(u.id, { id: u.id, name: u.displayName, local: (await deps.keys.decrypt(u.emailEnc)).split('@')[0]!, lastSeenAt });
  return out;
}

export async function personFor(deps: Deps, id: string): Promise<PersonView | null> {
  const u = await repo.findUserById(deps.db, id);
  if (!u) return null;
  const s = await repo.sessionStats(deps.db, id, deps.now());
  const move = await repo.findOpenEmailChange(deps.db, id);
  return {
    ...(await lineOf(deps, u)),
    emailDomain: u.emailDomain,
    companyName: u.companyName,
    deleteAt: u.deleteAt,
    lockReason: u.lockReason,
    lockedAt: u.lockedAt,
    liveSessions: s.live,
    lastSeenAt: s.lastSeenAt,
    emailMove: move ? { toDomain: move.newEmailDomain, dueAt: move.dueAt } : null,
    hasPassword: !!u.passwordHash,
  };
}

export interface StaffAct {
  userId: string;
  by: string;
  reason: string;
}

/** Ends every session of a member, for a stolen phone or a shared computer. They sign in again with a code. */
export async function signOutEverywhere(deps: Deps, a: StaffAct): Promise<number | null> {
  const now = deps.now();
  if (!(await repo.findUserById(deps.db, a.userId))) return null;
  return deps.db.transaction(async (tx) => {
    const n = await repo.revokeAllSessions(tx, a.userId, now);
    await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'account.signed_out_by_staff', target: `user:${a.userId}`, detail: { reason: a.reason, sessions: n } }, now);
    return n;
  });
}

/**
 * Locks a member account: sessions end, and after signing in again they see only the reason and their data page,
 * where they can still download or delete everything. Their published reviews stay unless the desk removes them.
 */
async function lockIn(tx: Db, a: StaffAct, now: Date): Promise<void> {
  await repo.updateUser(tx, a.userId, { state: 'suspended', lockReason: a.reason, lockedAt: now, lockedBy: a.by, updatedAt: now });
  const n = await repo.revokeAllSessions(tx, a.userId, now);
  await dropOpenEmailChange(tx, a.userId, now, 'locked', { id: a.by, kind: 'staff' });
  await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'account.locked', target: `user:${a.userId}`, detail: { reason: a.reason, sessions: n } }, now);
  await emit(tx, 'account.locked', { userId: a.userId }, now);
}

const lockable = (u: repo.UserRow | undefined): u is repo.UserRow => !!u && u.state !== 'suspended' && u.state !== 'banned';

export async function lockAccount(deps: Deps, a: StaffAct): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [u] = await repo.lockUsers(tx, [a.userId]);
    if (!lockable(u)) return false;
    await lockIn(tx, a, now);
    return true;
  });
}

/** Holds these accounts for the rest of the caller's transaction, before it takes a lock that must come later (see lockUsers). */
export const holdAccounts = async (tx: Db, userIds: string[]): Promise<void> => void (await repo.lockUsers(tx, userIds));

/** Locks each account named that isn't locked already, inside the caller's transaction (O04: a review ring). */
export async function lockAccounts(tx: Db, by: string, userIds: string[], reason: string, now: Date): Promise<number> {
  const open = (await repo.lockUsers(tx, userIds)).filter(lockable);
  for (const u of open) await lockIn(tx, { userId: u.id, by, reason }, now);
  return open.length;
}

export async function unlockAccount(deps: Deps, a: StaffAct): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [u] = await repo.lockUsers(tx, [a.userId]);
    if (u?.state !== 'suspended') return false;
    await repo.updateUser(tx, a.userId, { state: u.displayName ? 'active' : 'pending_details', lockReason: null, lockedAt: null, lockedBy: null, updatedAt: now });
    const appeal = u.lockedAt ? await closeLockAppeal(tx, a.userId, u.lockedAt, a.by, now) : false;
    await audit(tx, { actorId: a.by, actorKind: 'staff', action: 'account.unlocked', target: `user:${a.userId}`, detail: { reason: a.reason, appealClosed: appeal } }, now);
    await emit(tx, 'account.unlocked', { userId: a.userId }, now);
    return true;
  });
}

/** The name a public profile shows: the account's own name style, the one chosen in the account details. */
const profileName = (u: Pick<repo.UserRow, 'displayName' | 'displayStyle'>) => displayNameFor(u.displayName ?? '', u.displayStyle);

/**
 * Turns the public profile on or off (B07). Off by default. Each time it goes on it gets a new address, so a link
 * shared before it was turned off never works again.
 */
/** Name changes in a day. A typo takes one; more looks like someone trying names on. */
const NAME_CHANGES_PER_DAY = 5;

/**
 * Changes the name and how it shows on reviews from now on (K05). Reviews already sent keep the name they went out
 * with. The audit log records that the name changed, not the name.
 */
export async function saveName(deps: Deps, userId: string, name: string, displayStyle: DetailsOk['displayStyle']): Promise<'saved' | 'same' | 'busy'> {
  const now = deps.now();
  const before = await repo.findUserById(deps.db, userId);
  if (!before || (before.displayName === name && before.displayStyle === displayStyle)) return 'same';
  if (!(await hitLimit(deps.db, `name:${userId}`, NAME_CHANGES_PER_DAY, 86_400, now)).ok) return 'busy';
  await deps.db.transaction(async (tx) => {
    await repo.updateUser(tx, userId, { displayName: name, displayStyle, updatedAt: now });
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'account.name_changed', target: `user:${userId}`, detail: { nameChanged: before.displayName !== name, style: displayStyle } }, now);
    // The public profile lists the reviews written under the current name, so its pages change with it.
    if (before.profileHandle) await emit(tx, 'profile.changed', { userId }, now);
  });
  return 'saved';
}

export async function setPublicProfile(deps: Deps, userId: string, on: boolean): Promise<string | null> {
  const now = deps.now();
  const handle = on ? randomId(10).toLowerCase() : null;
  await deps.db.transaction(async (tx) => {
    await repo.updateUser(tx, userId, { profileHandle: handle, updatedAt: now });
    await audit(tx, { actorId: userId, actorKind: 'user', action: on ? 'profile.shown' : 'profile.hidden', target: `user:${userId}` }, now);
    await emit(tx, 'profile.changed', { userId }, now);
  });
  return handle;
}

/** Whose profile an address is, while it is on and the account is in good standing. */
export async function profileByHandle(deps: Pick<Deps, 'db'>, handle: string): Promise<{ userId: string; name: string; since: Date } | null> {
  if (!/^[0-9a-z]{10}$/.test(handle)) return null;
  const u = await repo.findUserByProfileHandle(deps.db, handle);
  return u && u.state === 'active' && u.displayName ? { userId: u.id, name: profileName(u), since: u.createdAt } : null;
}

/** Profiles of these authors that are on, with the name each shows, for linking review cards to them. */
export async function profilesOf(deps: Pick<Deps, 'db'>, ids: string[]): Promise<Map<string, { handle: string; name: string }>> {
  if (!ids.length) return new Map();
  const rows = await repo.usersWithProfile(deps.db, ids);
  return new Map(rows.filter((u) => u.state === 'active' && u.displayName).map((u) => [u.id, { handle: u.profileHandle!, name: profileName(u) }]));
}

/** What the account page says the profile would show. */
export const profileNameOf = (v: Pick<Viewer, 'displayName' | 'displayStyle'>): string => profileName(v);
