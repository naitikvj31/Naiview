/** Rules for a person's own data (section 59): what a download holds, how often, and how deleting works. Pure. */
import type { FieldError } from '../../platform/forms';
import { charCount, num, tidyText } from '../../platform/text';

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

export const askLabel = (k: string): string => ASK_KINDS.find(([x]) => x === k)?.[1] ?? 'Something else about my data';

export function checkAsk(f: { kind: string; body: string }): { ok: true; value: { kind: AskKind; body: string } } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const kind = ASK_KINDS.find(([k]) => k === f.kind)?.[0];
  if (!kind) errors.push({ field: 'kind', message: 'Choose what you’d like us to do.' });
  const body = tidyText(f.body);
  const n = charCount(body);
  if (n < ASK.bodyMin || n > ASK.bodyMax) errors.push({ field: 'body', message: `Use ${ASK.bodyMin} to ${num(ASK.bodyMax)} characters.` });
  return kind && !errors.length ? { ok: true, value: { kind, body } } : { ok: false, errors };
}
