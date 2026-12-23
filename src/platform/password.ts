/**
 * Passwords (section 43): stored only as Argon2id hashes, and checked against known leaks with a k-anonymity range
 * query, so neither the password nor its full hash leaves NaiView.
 */
import { argon2id } from '@noble/hashes/argon2.js';
import type { AppConfig } from './config';
import { b64urlDecode, b64urlEncode, randomBytes } from './crypto';

/** OWASP's first Argon2id setting: 19 MiB, 2 passes, 1 lane. About 70 ms of CPU, so each guess costs the guesser too. */
const COST = { m: 19456, t: 2, p: 1 };
const PHC = /^\$argon2id\$v=19\$m=(\d{4,6}),t=(\d{1,2}),p=(\d)\$([\w-]{22})\$([\w-]{43})$/;

/** NIST asks for one form of each character, so “é” typed two ways is the same password. */
const normal = (pw: string) => new TextEncoder().encode(pw.normalize('NFKC'));

function derive(pw: string, salt: Uint8Array, cost: { m: number; t: number; p: number }): Uint8Array {
  return argon2id(normal(pw), salt, { ...cost, dkLen: 32 });
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return ['', 'argon2id', 'v=19', `m=${COST.m},t=${COST.t},p=${COST.p}`, b64urlEncode(salt), b64urlEncode(derive(pw, salt, COST))].join('$');
}

let dummy: string | null = null;

/** Checks a password against its stored hash. With no hash it does the same work, so timing can't tell who has an account. */
export function verifyPassword(pw: string, stored: string | null): boolean {
  const m = PHC.exec(stored ?? (dummy ??= hashPassword('no account has this password')));
  if (!m) return false;
  const got = derive(pw, b64urlDecode(m[4]!), { m: Number(m[1]), t: Number(m[2]), p: Number(m[3]) });
  const want = b64urlDecode(m[5]!);
  let diff = got.length ^ want.length;
  for (let i = 0; i < want.length; i++) diff |= (got[i] ?? 0) ^ want[i]!;
  return diff === 0 && stored !== null;
}

/** Whether a password is in a known leak. Null when the check couldn't run: the caller refuses rather than guesses. */
export interface LeakCheck {
  leaked(pw: string): Promise<boolean | null>;
}

/**
 * Have I Been Pwned's range API: only the first 5 characters of the SHA-1 go out, and padding hides how many matches
 * came back. If it can't answer, the person tries again in a minute.
 */
export function pwnedPasswords(fetcher: typeof fetch = fetch): LeakCheck {
  return {
    async leaked(pw) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', normal(pw)));
      const hex = [...digest].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
      try {
        const res = await fetcher(`https://api.pwnedpasswords.com/range/${hex.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(5000) });
        if (!res.ok) return null;
        const rest = hex.slice(5);
        for (const line of (await res.text()).split('\n')) {
          const [suffix, count] = line.trim().split(':');
          if (suffix === rest && Number(count) > 0) return true;
        }
        return false;
      } catch {
        return null;
      }
    },
  };
}

/** Locally and in tests nothing goes out: a few passwords from real leaks stand in for the full list. */
export const localLeaks: LeakCheck = {
  async leaked(pw) {
    return ['password password', 'correct horse battery staple', '123456789012345', 'qwertyuiopasdfghjkl', 'iloveyouiloveyou'].includes(pw.normalize('NFKC').toLowerCase());
  },
};

export function leakCheckFor(config: AppConfig): LeakCheck {
  return config.env === 'production' ? pwnedPasswords() : localLeaks;
}
