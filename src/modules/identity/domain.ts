/** Sign-in rules and every message a person can see (section 28). Pure: no database, no HTTP. */
import type { FieldError } from '../../platform/forms';
import { isFreeEmailDomain, looksLikePhoneAttempt, normalizeDomain, normalizeEmail } from '../../platform/text';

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

export function validateDetails(input: DetailsInput, audience: Audience): { ok: true; value: DetailsOk } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const name = input.name.trim().replace(/\s+/g, ' ');
  const letters = (name.match(/\p{L}/gu) ?? []).length;
  if (!name) errors.push({ field: 'name', message: MSG.nameEmpty });
  else if (letters < 2) errors.push({ field: 'name', message: MSG.nameShort });
  else if ([...name].length > 60) errors.push({ field: 'name', message: MSG.nameLong });

  const style = ['full', 'first_initial', 'initials'].includes(input.displayStyle) ? (input.displayStyle as DetailsOk['displayStyle']) : null;
  if (!style) errors.push({ field: 'display', message: MSG.displayEmpty });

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
