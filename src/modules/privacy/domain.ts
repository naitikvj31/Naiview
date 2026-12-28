/** Rules for a person's own data (section 59): what a download holds, how often, and how deleting works. Pure. */
import type { FieldError } from '../../platform/forms';
import { charCount, normalizeEmail, num, tidyText } from '../../platform/text';
import { readLocal } from '../../platform/zone';

export const EXPORT_PARTS = ['account', 'reviews', 'reports', 'signins', 'proofs'] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

/** The checkbox label, and the short name used in sentences ("a copy of your account and reviews"). */
export const PART_LABEL: Record<ExportPart, [string, string]> = {
  account: ['Account, email choices and review invites', 'account'],
  reviews: ['Reviews, with business replies and our decisions', 'reviews'],
  reports: ['Reports and helpful votes you sent', 'reports and votes'],
  signins: ['Sign-in history', 'sign-in history'],
  proofs: ['Proof files we still keep', 'proof files'],
};

/** Twice in 30 days; the link lasts 7 days; rows stay a day past the window so the count is always right. */
export const EXPORT = { perWindow: 2, windowDays: 30, linkDays: 7, keepRowDays: 31 } as const;

/** 30 days to change your mind, a reminder 3 days before. */
export const DELETION = { graceDays: 30, remindDays: 3 } as const;

export const DAY_MS = 86_400_000;

export function checkParts(values: string[]): { ok: true; parts: ExportPart[] } | { ok: false; errors: FieldError[] } {
  const parts = EXPORT_PARTS.filter((p) => values.includes(p));
  return parts.length ? { ok: true, parts } : { ok: false, errors: [{ field: 'parts', message: 'Choose at least one part to download.' }] };
}

export function partsOf(v: unknown): ExportPart[] {
  return Array.isArray(v) ? EXPORT_PARTS.filter((p) => v.includes(p)) : [];
}

/** "account, reviews and sign-in history". */
export function partList(parts: ExportPart[]): string {
  const names = parts.map((p) => PART_LABEL[p][1]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
}

export interface DeleteInput {
  keep: string;
  word: string;
}

/** The delete form. The reviews choice is asked only when there are published reviews to keep. */
export function checkDelete(f: DeleteInput, liveReviews: number): { ok: true; keepReviews: boolean } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (liveReviews > 0 && f.keep !== 'keep' && f.keep !== 'delete') errors.push({ field: 'keep', message: 'Choose what happens to your published reviews.' });
  if (f.word.trim().toUpperCase() !== 'DELETE') errors.push({ field: 'word', message: 'Type DELETE to confirm.' });
  return errors.length ? { ok: false, errors } : { ok: true, keepReviews: liveReviews > 0 && f.keep === 'keep' };
}

/** What the reviews will do, in the words the page, the confirm step and the emails share. */
export function reviewsFate(keep: boolean, live: number): string | null {
  if (live === 0) return null;
  const these = live === 1 ? 'Your published review' : `Your ${live} published reviews`;
  return keep ? `${these} will stay up under the name “Former member”.` : `${these} will be deleted too.`;
}

/** "2.4 MB", "640 KB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Privacy requests (B09, B10): what someone can't do on their privacy page. Answered within 15 days, as the page says. */
export const ASK = { days: 15, bodyMin: 20, bodyMax: 2000, answerMin: 20, answerMax: 1000, openMax: 2, perDay: 3, keepDays: 365 };

export const ASK_KINDS = [
  ['correct', 'Correct something you hold about me'],
  ['access', 'Tell me what you hold or who you shared it with'],
  ['erase', 'Delete something specific'],
  ['other', 'Something else about my data'],
] as const;
export type AskKind = (typeof ASK_KINDS)[number][0];

/**
 * A nominee (India's DPDP Act, section 14): someone a person names to use their data rights if they die or can't act
 * for themselves. They ask us here; a person on the desk checks the proof before anything happens.
 */
export const NOMINEE = { nameMin: 2, nameMax: 80, perWindow: 3, windowDays: 30, asksPerDay: 3, replyDays: 30, proofMaxBytes: 5 * 1024 * 1024, bodyMax: 2000 };

export const NOMINEE_KINDS = [
  ['nominee_delete', 'Delete their account'],
  ['nominee_copy', 'Send me a copy of their data'],
] as const;
export type NomineeKind = (typeof NOMINEE_KINDS)[number][0];
export const isNomineeKind = (k: string): k is NomineeKind => NOMINEE_KINDS.some(([x]) => x === k);

/**
 * A request emailed to privacy@naiview.com by someone who can't sign in. Nothing happens until they confirm it from a
 * link sent to the account's own address. At most 3 such links in 30 days, so nobody's inbox can be filled this way.
 */
export const EMAILED = { linkHours: 72, sendsMax: 3, windowDays: 30, backdateDays: 30, copyHours: 48 } as const;

export const EMAILED_KINDS = [
  ['emailed_copy', 'Send me a copy of my data'],
  ['emailed_delete', 'Delete my account'],
] as const;
export type EmailedKind = (typeof EMAILED_KINDS)[number][0];

export function checkEmailed(f: { kind: string; received: string }, now: Date, zone: string): { ok: true; value: { kind: EmailedKind; arrivedAt: Date } } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const kind = EMAILED_KINDS.find(([k]) => k === f.kind)?.[0];
  if (!kind) errors.push({ field: 'kind', message: 'Choose what they asked for.' });
  let arrivedAt = now;
  if (f.received.trim()) {
    const at = readLocal(f.received, zone);
    if (!at) errors.push({ field: 'received', message: 'Enter a date and time.' });
    else if (at > now) errors.push({ field: 'received', message: 'It can’t be in the future.' });
    else if (now.getTime() - at.getTime() > EMAILED.backdateDays * DAY_MS) errors.push({ field: 'received', message: `Go back ${EMAILED.backdateDays} days at most.` });
    else arrivedAt = at;
  }
  return kind && !errors.length ? { ok: true, value: { kind, arrivedAt } } : { ok: false, errors };
}

export const askLabel = (k: string): string => [...ASK_KINDS, ...NOMINEE_KINDS, ...EMAILED_KINDS].find(([x]) => x === k)?.[1] ?? 'Something else about my data';

export function checkNominee(f: { name: string; email: string }): { ok: true; value: { name: string; email: string } } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const name = tidyText(f.name).replace(/\s+/g, ' ');
  const n = charCount(name);
  if (n < NOMINEE.nameMin || n > NOMINEE.nameMax) errors.push({ field: 'nomineeName', message: 'Enter their full name.' });
  const email = normalizeEmail(f.email);
  if (!email) errors.push({ field: 'nomineeEmail', message: 'Enter an email address like name@example.com.' });
  return email && !errors.length ? { ok: true, value: { name, email } } : { ok: false, errors };
}

export function checkNomineeAsk(f: { email: string; kind: string; body: string }): { ok: true; value: { email: string; kind: NomineeKind; body: string } } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const email = normalizeEmail(f.email);
  if (!email) errors.push({ field: 'theirEmail', message: 'Enter the email address of their NaiView account.' });
  const kind = NOMINEE_KINDS.find(([k]) => k === f.kind)?.[0];
  if (!kind) errors.push({ field: 'kind', message: 'Choose what you’d like us to do.' });
  const body = tidyText(f.body);
  if (charCount(body) > NOMINEE.bodyMax) errors.push({ field: 'body', message: `Use up to ${num(NOMINEE.bodyMax)} characters.` });
  return email && kind && !errors.length ? { ok: true, value: { email, kind, body } } : { ok: false, errors };
}

export type ProofType = 'application/pdf' | 'image/png' | 'image/jpeg';

/** What a file really is, from its first bytes. A name or a declared type can say anything. */
export function proofTypeOf(b: Uint8Array): ProofType | null {
  const starts = (sig: number[]) => sig.every((v, i) => b[i] === v);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  return null;
}

export function checkAsk(f: { kind: string; body: string }): { ok: true; value: { kind: AskKind; body: string } } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const kind = ASK_KINDS.find(([k]) => k === f.kind)?.[0];
  if (!kind) errors.push({ field: 'kind', message: 'Choose what you’d like us to do.' });
  const body = tidyText(f.body);
  const n = charCount(body);
  if (n < ASK.bodyMin || n > ASK.bodyMax) errors.push({ field: 'body', message: `Use ${ASK.bodyMin} to ${num(ASK.bodyMax)} characters.` });
  return kind && !errors.length ? { ok: true, value: { kind, body } } : { ok: false, errors };
}
