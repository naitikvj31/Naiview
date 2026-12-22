/** Rules for what the Trust desk writes into the catalog. */
import type { FieldError } from '../../platform/forms';
import { charCount, tidyText } from '../../platform/text';

/** A category's needs fit on one filter row and in a reviewer's form. */
export const MAX_NEEDS = 8;

const PHRASE_MAX = 48;

export interface NeedInput {
  name: string;
  phrase: string;
}

export function checkNeed(f: NeedInput): { ok: true; value: NeedInput } | { ok: false; errors: FieldError[] } {
  const name = tidyText(f.name).replace(/\n/g, ' ');
  const phrase = tidyText(f.phrase).replace(/\n/g, ' ');
  const errors: FieldError[] = [];
  const n = charCount(name);
  if (n < 3 || n > 32) errors.push({ field: 'name', message: 'Use 3 to 32 characters. Badges show it.' });
  else if (!needSlug(name)) errors.push({ field: 'name', message: 'Use letters or numbers.' });
  const p = charCount(phrase);
  if (p < 3 || p > PHRASE_MAX) errors.push({ field: 'phrase', message: `Use 3 to ${PHRASE_MAX} characters. It ends a page title.` });
  return errors.length ? { ok: false, errors } : { ok: true, value: { name, phrase } };
}

/** The address part made from a need's first name: "Works with Tally" is works-with-tally. It never changes after. */
export function needSlug(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
}
