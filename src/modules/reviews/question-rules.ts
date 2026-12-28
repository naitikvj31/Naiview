/** The question bank's rules (section 55, K11): optional extra questions on the review form. Pure functions only. */
import type { FieldError } from '../../platform/forms';
import { charCount, containsPhone, tidyText } from '../../platform/text';

export type QuestionKind = 'stars' | 'thumbs';
export type QuestionState = 'live' | 'off' | 'replaced';
export type ChangeKind = 'add' | 'change' | 'on' | 'off';

/** `perReview`: the most extra questions one reviewer meets, those for every category included, so a review stays quick. */
export const BANK = { perReview: 4, textMin: 3, textMax: 40, whyMin: 10, whyMax: 300 } as const;

export interface ExtraQuestion {
  id: string;
  text: string;
  kind: QuestionKind;
}

/** An answer carries the words it answered, so a later wording never changes what an old review says. */
export interface ExtraAnswer extends ExtraQuestion {
  /** Stars: 1 to 5. Thumbs: 1 is up, 0 is down. */
  value: number;
}

export const KIND_NAME: Record<QuestionKind, string> = { stars: '1 to 5 stars', thumbs: 'Thumbs up or down' };

/** Taps only: there is no text to screen, and anything that isn't one of these is no answer. */
export const EXTRA_CHOICES: Record<QuestionKind, [value: string, label: string][]> = {
  stars: [...['1', '2', '3', '4', '5'].map((n): [string, string] => [n, n]), ['na', 'Didn’t use it']],
  thumbs: [['up', 'Liked it'], ['down', 'Didn’t like it'], ['na', 'Didn’t use it']],
};

/** The answers to the questions asked, from the form's values by question id. */
export function extraAnswersOf(asked: readonly ExtraQuestion[], form: Record<string, string>): ExtraAnswer[] {
  return asked.flatMap(({ id, text, kind }): ExtraAnswer[] => {
    const v = form[id] ?? '';
    if (kind === 'stars') return /^[1-5]$/.test(v) ? [{ id, text, kind, value: Number(v) }] : [];
    return v === 'up' || v === 'down' ? [{ id, text, kind, value: v === 'up' ? 1 : 0 }] : [];
  });
}

export const extraFormValue = (a: ExtraAnswer): string => (a.kind === 'stars' ? String(a.value) : a.value ? 'up' : 'down');
export const extraAnswerText = (a: ExtraAnswer): string => (a.kind === 'stars' ? `${a.value} of 5` : a.value ? 'Liked it' : 'Didn’t like it');

// ---- What staff may write ---------------------------------------------------------------------------

const PERSONAL = /\b(phone|mobile number|email|address|salary|income|religion|caste|age|aadhaar|pan|gender|date of birth|birthday)\b/i;
const LEADING = /\b(best|love|loved|amazing|awesome|great|excellent|worst|terrible|perfect)\b/i;

export const tidyLine = (s: string): string => tidyText(s).replace(/\s+/g, ' ');
export const sameWords = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export function checkQuestionText(raw: string): FieldError[] {
  const text = tidyLine(raw);
  const err = (message: string): FieldError[] => [{ field: 'text', message }];
  const n = charCount(text);
  if (n < BANK.textMin || n > BANK.textMax) return err(`Name it in ${BANK.textMin} to ${BANK.textMax} characters, like “Mobile app”. You have ${n}.`);
  if (!/^[A-Za-z0-9][A-Za-z0-9 &,'’()/-]*$/.test(text) || containsPhone(text)) return err('Use letters, numbers and simple punctuation only.');
  const personal = PERSONAL.exec(text);
  if (personal) return err(`Reviews never ask for personal data. Remove “${personal[0]}”.`);
  const leading = LEADING.exec(text);
  if (leading) return err(`Keep it neutral. “${leading[0]}” pushes people toward an answer.`);
  return [];
}

export function checkWhy(raw: string): FieldError[] {
  const n = charCount(tidyLine(raw));
  return n < BANK.whyMin || n > BANK.whyMax ? [{ field: 'why', message: `Say why in ${BANK.whyMin} to ${BANK.whyMax} characters. You have ${n}.` }] : [];
}

type Scoped = { categoryId: string | null };

/** Whether one more question fits: every category's own questions plus those asked in all categories. */
export function hasRoom(asked: readonly Scoped[], categoryId: string | null): boolean {
  const everywhere = asked.filter((q) => q.categoryId === null).length;
  const own = new Map<string, number>();
  for (const q of asked) if (q.categoryId) own.set(q.categoryId, (own.get(q.categoryId) ?? 0) + 1);
  const most = categoryId ? (own.get(categoryId) ?? 0) : Math.max(0, ...own.values());
  return everywhere + most < BANK.perReview;
}

/** Whether two questions can meet on one form. */
export const meets = (a: string | null, b: string | null): boolean => a === null || b === null || a === b;
