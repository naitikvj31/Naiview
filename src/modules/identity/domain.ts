/** Sign-in rules and every message a person can see (section 28). Pure: no database, no HTTP. */
import type { FieldError } from '../../platform/forms';
import { charCount, isFreeEmailDomain, looksLikePhoneAttempt, normalizeDomain, normalizeEmail, num } from '../../platform/text';

export const OTP = {
  digits: 6,
  ttlMin: 10,
  maxTries: 5,
  pauseMin: 15,
  resendAfterSec: 30,
  /** Per email and network, so a stranger elsewhere can't use up someone's codes. */
  sendsPerHourPerEmail: 5,
  /** Per email from everywhere together: stops inbox flooding. */
  sendsPerHourPerEmailAll: 15,
  /** Wrong codes per email from everywhere together, before sign-in pauses on every network. */
  wrongPerHourPerEmailAll: 20,
  sendsPerHourPerIp: 20,
  verifiesPerMinutePerIp: 10,
} as const;

export const SESSION_DAYS = 30;

/** Confirm it's you (section 58): a fresh email code before a data download or an account delete. */
export const CONFIRM = { digits: 6, ttlMin: 10, maxTries: 5, resendAfterSec: 30, sendsPerHour: 5 } as const;

/**
 * How long finished sign-in records are kept (sections 13 and 28). Codes go once used or expired;
 * the hour of grace only covers a request that is still finishing. Ended sessions are kept 30 days
 * for support questions ("why was I signed out?"), then deleted: they can never be used again.
 */
export const RETENTION = { spentCodeGraceMin: 60, endedSessionDays: 30 } as const;

/** The account page's sign-in history (X07): this many days, at most this many rows. */
export const SIGN_IN_HISTORY = { days: 7, rows: 20 } as const;

/**
 * The wording of the NaiView news box. News goes only to people who ticked this one: raise it when the box promises
 * something else, so nobody gets emails they didn't agree to. 1 was the monthly buyer's guide.
 */
export const NEWS_WORDING = 2;

export type Audience = 'member' | 'business';

export const MSG = {
  emailEmpty: 'Enter your email address.',
  emailBad: 'Check the email address. It should look like name@company.com.',
  phoneNotYet: 'Codes by text message aren’t switched on yet. Use your email address for now.',
  personalEmailNote:
    'This is a personal email. You can continue, but to claim a business page you will need an email at your company’s domain, or a DNS check.',
  sendLimit: (minutes: number) => `You have asked for 5 codes in the last hour. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
  emailLimit: (minutes: number) => `Too many codes were sent to this email in the last hour. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
  ipLimit: (minutes: number) => `Too many codes were asked for from this connection. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
  sendFailed: 'We couldn’t send the email just now. Try again in a minute.',
  humanFailed: 'The check didn’t pass. Try it again, then send.',
  codeSent: (masked: string) => `We sent a 6-digit code to ${masked}. It works for 10 minutes.`,
  codeShort: 'Enter all 6 digits of the code.',
  codeWrong: (left: number) =>
    `That code isn’t right. Check the newest email from NaiView and try again. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
  codeExpired: 'This code has expired. Codes work for 10 minutes. Tap Resend code to get a new one.',
  staffEmail: 'NaiView team addresses can’t have a member account, so staff never review products or own a listing. Use another email.',
  paused: 'Too many wrong codes. For your safety, sign-in is paused for 15 minutes. You can still browse and read reviews.',
  resendWait: (sec: number) => `Resend code in 0:${String(sec).padStart(2, '0')}`,
  resent: (masked: string) => `New code sent to ${masked}. Use the newest code; older ones no longer work.`,
  noChallenge: 'That sign-in step has ended. Enter your email again and we’ll send a new code.',
  nameEmpty: 'Enter your name.',
  nameShort: 'Your name needs at least 2 letters.',
  nameLong: 'Keep your name under 60 characters.',
  companyEmpty: 'Enter your company name as customers know it.',
  websiteEmpty: 'Enter your company website, like yourcompany.com.',
  websiteBad: 'That doesn’t look like a website address. Try something like yourcompany.com.',
  displayEmpty: 'Choose how your name shows on reviews.',
  terms: 'To create an account, agree to the Terms and Privacy Policy.',
  age: 'You must be 18 or older to use NaiView.',
  several: (n: number) => `Fix ${n} things to create your account:`,
  welcomeNew: (first: string) => `Welcome to NaiView, ${first}. Your account is ready.`,
  welcomeBack: 'Welcome back. You are signed in.',
  signedOut: 'You are signed out.',
  signedOutOthers: 'You are signed out everywhere else. We emailed you to confirm.',
  emailsSaved: 'Your email choices are saved.',
  profileOn: 'Your public profile is on.',
  profileOff: 'Your public profile is off. Its link no longer works.',
  confirmSendLimit: (minutes: number) => `We’ve sent you 5 codes in the last hour. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
  confirmWrong: (left: number) => `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
  confirmUsedUp: 'That was the 5th wrong code, so this one stopped working. Tap Resend code for a new one.',
  confirmExpired: 'This code has expired. Codes work for 10 minutes. Tap Resend code for a new one.',
} as const;

export type SignInInput =
  | { ok: true; email: string; personalNote: boolean }
  | { ok: false; error: string };

export function parseSignInInput(raw: string, audience: Audience): SignInInput {
  const v = raw.trim();
  if (!v) return { ok: false, error: MSG.emailEmpty };
  if (!v.includes('@') && looksLikePhoneAttempt(v)) return { ok: false, error: MSG.phoneNotYet };
  const email = normalizeEmail(v);
  if (!email) return { ok: false, error: MSG.emailBad };
  const domain = email.slice(email.lastIndexOf('@') + 1);
  return { ok: true, email, personalNote: audience === 'business' && isFreeEmailDomain(domain) };
}

export function parseCode(raw: string): string | null {
  const d = raw.replace(/\D/g, '');
  return d.length === OTP.digits ? d : null;
}

export interface DetailsInput {
  name: string;
  displayStyle: string;
  companyName: string;
  companyWebsite: string;
  terms: boolean;
  adult: boolean;
  newsletter: boolean;
}

export interface DetailsOk {
  name: string;
  displayStyle: 'full' | 'first_initial' | 'initials';
  companyName: string | null;
  companyWebsite: string | null;
  newsletter: boolean;
}

/** The name and how it shows on reviews: when the account is made, and when it changes later (K05). */
export function checkName(input: { name: string; displayStyle: string }): { name: string; style: DetailsOk['displayStyle'] | null; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const name = input.name.trim().replace(/\s+/g, ' ');
  const letters = (name.match(/\p{L}/gu) ?? []).length;
  if (!name) errors.push({ field: 'name', message: MSG.nameEmpty });
  else if (letters < 2) errors.push({ field: 'name', message: MSG.nameShort });
  else if ([...name].length > 60) errors.push({ field: 'name', message: MSG.nameLong });

  const style = ['full', 'first_initial', 'initials'].includes(input.displayStyle) ? (input.displayStyle as DetailsOk['displayStyle']) : null;
  if (!style) errors.push({ field: 'display', message: MSG.displayEmpty });
  return { name, style, errors };
}

export function validateDetails(input: DetailsInput, audience: Audience): { ok: true; value: DetailsOk } | { ok: false; errors: FieldError[] } {
  const { name, style, errors } = checkName(input);

  let companyName: string | null = null;
  let companyWebsite: string | null = null;
  if (audience === 'business') {
    companyName = input.companyName.trim().replace(/\s+/g, ' ') || null;
    if (!companyName) errors.push({ field: 'company', message: MSG.companyEmpty });
    if (!input.companyWebsite.trim()) errors.push({ field: 'website', message: MSG.websiteEmpty });
    else {
      companyWebsite = normalizeDomain(input.companyWebsite);
      if (!companyWebsite) errors.push({ field: 'website', message: MSG.websiteBad });
    }
  }
  if (!input.terms) errors.push({ field: 'terms', message: MSG.terms });
  if (!input.adult) errors.push({ field: 'adult', message: MSG.age });

  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { name, displayStyle: style!, companyName, companyWebsite, newsletter: input.newsletter } };
}

/** Password rules (section 43, after NIST SP 800-63B-4). No mixing rules and no forced changes. */
export const PASSWORD = {
  min: 15,
  max: 128,
  failsBeforeHuman: 3,
  failsBeforePause: 5,
  /** Wrong tries count inside this window, and the pause lasts as long. */
  pauseMin: 15,
  resetMin: 30,
  resetsPerHourPerEmail: 3,
  resetsPerHourPerNetwork: 20,
  /** Tries from one network in 15 minutes before it waits: each try costs real work, so this stops a flood first. */
  triesPerNetwork: 30,
} as const;

export const PW_MSG = {
  empty: 'Enter a password.',
  short: `Use at least ${PASSWORD.min} characters. A few words with spaces work well.`,
  long: `Use ${PASSWORD.max} characters or fewer.`,
  personal: 'Leave out your name, email, company and “NaiView”. They’re the first things a guesser tries.',
  leaked: 'This password is in a known data leak, so others may try it. Choose another one.',
  leakUnknown: 'We couldn’t check this password against known leaks just now. Try again in a minute.',
  same: 'Choose a password different from your current one.',
  wrong: 'That email and password don’t match.',
  currentWrong: 'That isn’t your current password.',
  paused: 'There were 5 wrong passwords for this email, so password sign-in is paused for 15 minutes. You can still sign in with a code.',
  networkLimit: (minutes: number) => `Too many passwords were tried from this connection. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or sign in with a code.`,
  resetLimit: 'We’ve sent enough reset links for now. Try again in an hour, or sign in with a code.',
};

/** Parts of a person a guesser tries first. Short parts are skipped: “Al” inside a phrase means nothing. */
function personalParts(p: { email: string; name: string | null; company: string | null }): string[] {
  const local = p.email.split('@')[0] ?? '';
  const words = [local, ...local.split(/[._+-]/), ...(p.name ?? '').split(/\s+/), ...(p.company ?? '').split(/\s+/), (p.company ?? '').replace(/\s+/g, ''), 'naiview'];
  return [...new Set(words.map((w) => w.normalize('NFKC').toLowerCase()).filter((w) => [...w].length >= 4))];
}

/** Checks a new password's own rules. The leak check and "not the current one" need the server. */
export function checkNewPassword(pw: string, person: { email: string; name: string | null; company: string | null }): string | null {
  if (!pw) return PW_MSG.empty;
  const n = [...pw.normalize('NFKC')].length;
  if (n < PASSWORD.min) return PW_MSG.short;
  if (n > PASSWORD.max) return PW_MSG.long;
  const flat = pw.normalize('NFKC').toLowerCase();
  const squeezed = flat.replace(/\s+/g, '');
  if (personalParts(person).some((w) => flat.includes(w) || squeezed.includes(w))) return PW_MSG.personal;
  return null;
}

/** Appeals against a locked account (O03, J10): one per lock, within 30 days, decided in 5 working days. */
export const LOCK_APPEAL = { days: 30, decideWorkingDays: 5, min: 20, max: 1000, answerMin: 20, answerMax: 1200, perDay: 3 } as const;

export const lockAppealRef = (publicId: string): string => `AP-${publicId.toUpperCase()}`;

export function checkLockAppeal(body: string): FieldError[] {
  const n = charCount(body);
  if (n < LOCK_APPEAL.min) return [{ field: 'body', message: `Tell us what we got wrong, in at least ${LOCK_APPEAL.min} characters.` }];
  if (n > LOCK_APPEAL.max) return [{ field: 'body', message: `Keep it under ${num(LOCK_APPEAL.max)} characters.` }];
  return [];
}

export function checkLockAnswer(outcome: string, answer: string): FieldError[] {
  const errors: FieldError[] = [];
  if (outcome !== 'unlocked' && outcome !== 'kept') errors.push({ field: 'outcome', message: 'Choose Unlock or Keep locked.' });
  const n = charCount(answer);
  if (n < LOCK_APPEAL.answerMin || n > LOCK_APPEAL.answerMax) errors.push({ field: 'answer', message: `Write ${LOCK_APPEAL.answerMin} to ${num(LOCK_APPEAL.answerMax)} characters.` });
  return errors;
}

/** Why an account is banned (B14), in the words the desk shows. The email's words for each are in views/email. */
export const BAN_REASONS = {
  fake: 'Fake reviews',
  ring: 'Part of a review ring',
  abuse: 'Threats or abuse',
  impersonation: 'Pretending to be someone else',
  repeated: 'Kept breaking the rules',
} as const;
export type BanReason = keyof typeof BAN_REASONS;

/** Banning a member account (B14): the asker's note, and the one appeal, which uses the lock appeal's limits. */
export const BAN = { noteMin: 20, noteMax: 1000, appealDays: LOCK_APPEAL.days, decideWorkingDays: LOCK_APPEAL.decideWorkingDays, keepDays: 365 } as const;

export const banRef = (publicId: string): string => `BN-${publicId.toUpperCase()}`;

export function checkBanAsk(reason: string, note: string): { ok: true; reason: BanReason; note: string } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (!Object.hasOwn(BAN_REASONS, reason)) errors.push({ field: 'banReason', message: 'Choose why.' });
  const n = charCount(note);
  if (n < BAN.noteMin || n > BAN.noteMax) errors.push({ field: 'banNote', message: `Write ${BAN.noteMin} to ${num(BAN.noteMax)} characters on what you found. You have ${num(n)}.` });
  return errors.length ? { ok: false, errors } : { ok: true, reason: reason as BanReason, note };
}

export function checkBanAnswer(outcome: string, answer: string): FieldError[] {
  const errors: FieldError[] = [];
  if (outcome !== 'lifted' && outcome !== 'kept') errors.push({ field: 'outcome', message: 'Choose Lift the ban or Keep the ban.' });
  const n = charCount(answer);
  if (n < LOCK_APPEAL.answerMin || n > LOCK_APPEAL.answerMax) errors.push({ field: 'answer', message: `Write ${LOCK_APPEAL.answerMin} to ${num(LOCK_APPEAL.answerMax)} characters.` });
  return errors;
}

/** How a sign-in began, as the admin home counts them (Z01). */
export const SIGN_IN_METHODS = { code: 'Email code', password: 'Password', passkey: 'Passkey' } as const;
export type SignInMethod = keyof typeof SIGN_IN_METHODS;

/** For the new review emails (G01): owner or admin of a business, an editor only, or someone who can't reply to reviews. */
export type BusinessRole = 'lead' | 'member' | null;
export const SIGNED_IN_WITH: Record<SignInMethod, string> = { code: 'an email code', password: 'a password', passkey: 'a passkey' };
