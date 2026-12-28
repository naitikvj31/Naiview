/**
 * Two-step sign-in rules (J08): authenticator app codes (RFC 6238, 6 digits every 30 seconds), backup codes, and the
 * words the screens use. Pure: no database, so the codes can be checked against the RFC's own test values.
 */
import { randomId, timingSafeEqual } from '../../platform/crypto';

export const TWO_STEP = {
  period: 30,
  digits: 6,
  /** Codes from one step either side are taken too, for a phone clock a little off. */
  window: 1,
  secretBytes: 20,
  backupCodes: 10,
  /** Suggest new backup codes when this few are left. */
  lowCodes: 3,
  /** App codes pause after this many wrong in a row; backup codes and passkeys still work. */
  maxWrong: 5,
  pauseMin: 15,
  /** Backup code guesses per account in an hour. */
  backupTriesPerHour: 10,
  /** How long a sign-in waits for its second step, and how many tries it gets. */
  pendingMin: 10,
  pendingTries: 10,
  /** “Don’t ask again on this browser” lasts this long. */
  rememberDays: 90,
  /** With it on, a new sign-in email needs a second step given this recently (section 58). */
  changeMinutes: 10,
  /** A business's team changes and removal requests need a second step given within this (J08). */
  businessHours: 12,
  /** Days a business team member has, from joining, to turn it on before those changes need it. */
  graceDays: 7,
  /** New backup codes made to replace the old must be saved within this, or made again. */
  newCodesMin: 15,
  /** Unfinished setups are cleared after a day. */
  setupHours: 24,
} as const;

export type TwoStepMethod = 'app' | 'passkey';

export const TWO_STEP_MSG = {
  codeEmpty: 'Enter the 6 digits shown in your app, or a backup code.',
  appCodeEmpty: 'Enter the 6 digits shown in your app.',
  codeWrong: 'That code did not match. Check that your phone sets the time automatically, then try the newest code.',
  backupWrong: 'That backup code did not match, or it was used already.',
  paused: `Too many wrong codes. App codes are paused for ${TWO_STEP.pauseMin} minutes. A backup code or a passkey still works.`,
  backupLimit: 'Too many wrong backup codes. Try again in an hour, or use a passkey.',
  saveFirst: 'Save your backup codes first. They are the only way in if you lose your phone.',
  noPasskey: 'Add a passkey first, then choose it as your second step.',
  pendingGone: 'That sign-in took too long. Sign in again.',
  lastPasskey: 'Your passkey is your second step. Turn off two-step sign-in, or add another passkey, before you remove this one.',
} as const;

/** What a second step just before one change is for, as the confirm page says it: “Give your second step to …”. */
export const ACT_TEXT: Record<string, string> = {
  off: 'turn off two-step sign-in',
  codes: 'make new backup codes',
  passkey: 'remove this passkey',
  recent: 'make this change',
  email: 'change your sign-in email',
};

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 without padding: the form authenticator apps read. */
export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(s: string): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of s.toUpperCase().replace(/[\s=-]/g, '')) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('not base32');
    value = ((value << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

/** The key as people type it from the screen: groups of four. */
export const spacedKey = (b32: string) => b32.replace(/(.{4})(?=.)/g, '$1 ');

/** RFC 4226: the 6-digit code for one counter value. */
export async function hotp(secret: Uint8Array<ArrayBuffer>, counter: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) {
    msg[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const off = mac[19]! & 0xf;
  const bin = ((mac[off]! & 0x7f) << 24) | (mac[off + 1]! << 16) | (mac[off + 2]! << 8) | mac[off + 3]!;
  return String(bin % 10 ** TWO_STEP.digits).padStart(TWO_STEP.digits, '0');
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / TWO_STEP.period);

/**
 * The step a code belongs to, if it is right for now or one step either side and newer than the last one taken.
 * Taking only newer steps means a code seen over someone's shoulder can't be used again.
 */
export async function matchStep(secret: Uint8Array<ArrayBuffer>, code: string, nowMs: number, lastStep: number): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepAt(nowMs);
  let found: number | null = null;
  for (let s = now - TWO_STEP.window; s <= now + TWO_STEP.window; s++) {
    // Every candidate is worked out, so the time taken doesn't say which one matched.
    if (timingSafeEqual(await hotp(secret, s), code) && s > lastStep && found === null) found = s;
  }
  return found;
}

/** What the person's app reads from the QR code. */
export function otpauthUri(secretB32: string, account: string): string {
  // SHA-1, 6 digits and 30 seconds are what every app assumes, so leaving them out keeps the QR code small.
  return `otpauth://totp/NaiView:${encodeURIComponent(account)}?secret=${secretB32}&issuer=NaiView`;
}

/** Crockford's letters: no I, L, O or U, so nothing reads as something else. */
const CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const makeBackupCodes = (): string[] => Array.from({ length: TWO_STEP.backupCodes }, () => randomId(8, CODE_LETTERS));

/** Shown as K7Q2-9TMB. */
export const showBackupCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** A typed backup code as it is stored, or null: spaces and the dash go, and O, I and L read as 0 and 1. */
export function readBackupCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(s) ? s : null;
}

/** What a typed code is: six digits from the app, a backup code, or neither. */
export function codeKind(input: string): 'app' | 'backup' | null {
  const s = input.replace(/\s/g, '');
  if (/^\d{6}$/.test(s)) return 'app';
  return readBackupCode(input) ? 'backup' : null;
}
