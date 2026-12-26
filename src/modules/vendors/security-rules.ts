/** Company security (Y04, section 61): extra domains, a second step for everyone, and session limits. Pure. */
import type { FieldError } from '../../platform/forms';
import { isDisposableEmailDomain, isFreeEmailDomain } from '../../platform/text';

export const SECURITY = {
  /** A new domain is looked up every hour for this long before it counts as not found. */
  proveHours: 72,
  /** A proved domain is looked up again this often, and loses its place after the record is gone this long. */
  recheckHours: 24,
  extraDomains: 10,
  /** "Check now" presses per business per hour. */
  checksPerHour: 10,
  /** Teammates without a second step get this long from their next visit. */
  stepGraceDays: 7,
  days: { min: 1, max: 30 },
  idle: { min: 15, max: 240 },
} as const;

export const RECORD_PREFIX = 'naiview-verify=';

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** A domain a business adds: its own, real, and not already on NaiView. `taken` says who has it, if anyone. */
export function checkNewDomain(input: string, taken: 'ours' | 'other' | null): { ok: true; domain: string } | { ok: false; error: string } {
  const d = input.trim().toLowerCase().replace(/\.$/, '');
  if (!d) return { ok: false, error: 'Enter a domain your company owns, like patanglabs.co.in.' };
  if (/[/:@\s]/.test(d)) return { ok: false, error: 'Enter just the domain, like patanglabs.co.in, without https:// or a path.' };
  if (!DOMAIN.test(d)) return { ok: false, error: `“${d}” isn’t a domain. Check the spelling.` };
  if (isFreeEmailDomain(d) || isDisposableEmailDomain(d)) return { ok: false, error: `${d} is a public email service. Add a domain your company owns.` };
  if (taken === 'ours') return { ok: false, error: `${d} is already added.` };
  if (taken === 'other') return { ok: false, error: `${d} belongs to another business on NaiView. If it’s yours, contact support.` };
  return { ok: true, domain: d };
}

export interface SecurityForm {
  everyoneStep: boolean;
  days: string;
  idle: string;
}

export interface SecurityValues {
  everyoneStep: boolean;
  /** Null: NaiView's usual 30 days. */
  days: number | null;
  /** Null: no limit. */
  idle: number | null;
}

const whole = (s: string) => (/^\d{1,4}$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

export function checkSecurityForm(f: SecurityForm): { ok: true; value: SecurityValues } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const days = f.days.trim() ? whole(f.days) : null;
  const idle = f.idle.trim() ? whole(f.idle) : null;
  if (days !== null && !(days >= SECURITY.days.min && days <= SECURITY.days.max)) errors.push({ field: 'days', message: 'Choose 1 to 30 days, or leave it empty.' });
  if (idle !== null && !(idle >= SECURITY.idle.min && idle <= SECURITY.idle.max)) errors.push({ field: 'idle', message: 'Choose 15 to 240 minutes, or leave it empty.' });
  return errors.length ? { ok: false, errors } : { ok: true, value: { everyoneStep: f.everyoneStep, days, idle } };
}

/** The lines for the owners' email (F14) and the audit log: only what changed. */
export function securityChanges(before: SecurityValues, after: SecurityValues): string[] {
  const out: string[] = [];
  if (before.everyoneStep !== after.everyoneStep) out.push(after.everyoneStep ? 'Two-step sign-in is now required for everyone' : 'Two-step sign-in is no longer required for everyone');
  if (before.days !== after.days) out.push(after.days ? `People stay signed in for at most ${after.days} ${after.days === 1 ? 'day' : 'days'}` : 'People stay signed in for NaiView’s usual 30 days');
  if (before.idle !== after.idle) out.push(after.idle ? `People are signed out after ${after.idle} minutes without activity` : 'No sign-out for inactivity');
  return out;
}

/** The strictest rule wins when a person is on more than one team. */
export function strictest(rules: { days: number | null; idle: number | null }[]): { days: number | null; idle: number | null } {
  const least = (xs: (number | null)[]) => xs.reduce<number | null>((m, x) => (x === null ? m : m === null ? x : Math.min(m, x)), null);
  return { days: least(rules.map((r) => r.days)), idle: least(rules.map((r) => r.idle)) };
}
