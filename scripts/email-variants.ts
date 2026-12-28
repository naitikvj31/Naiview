/**
 * Every form an email can take. A template reads differently when a value is missing, a yes/no changes or one of a few
 * fixed words is picked, so the Hindi check and the side-by-side page (docs/HINDI-EMAILS.md) go through all of them.
 */
import { EMAILS, type EmailKey } from '../src/views/email/templates';

type Values = Record<string, unknown>;

const OWN_WORDS = { subject: 'Kavya, how is LedgerLeaf?', before: 'Hi Kavya,\nTwo minutes: ', after: ' Thanks!', signOff: 'Arjun, Brightdesk Labs' };
const NOTE = 'Please take out the phone number.';

/** The fixed words and the gaps, by email. Yes/no values are found from the sample. */
const FORMS: Partial<Record<EmailKey, Record<string, unknown[]>>> = {
  A03: { removed: ['your password and 1 passkey', ''] },
  A17: { method: ['app', 'passkey'] },
  B03: { reviews: [3, 1, 0] },
  B06: { reviews: [3, 1, 0] },
  B15: { why: ['appeal', 'unlocked'], about: ['lock', 'ban'], answer: ['Your invoices show the reviews are genuine.', ''] },
  B16: { doc: ['privacy notice', 'terms of use'] },
  B19: { about: ['lock', 'ban'] },
  B20: { about: ['lock', 'ban'] },
  B22: { what: ['copy', 'delete'] },
  C03: { moderatorNote: [undefined, NOTE] },
  C05: { asked: ['proof', 'change'] },
  C06: { moderatorNote: [NOTE, undefined] },
  C07: { moderatorNote: [undefined, NOTE] },
  C11: { words: [140, 0] },
  C15: { requestId: ['Q-3T8B', undefined] },
  C16: { moderatorNote: [NOTE, undefined] },
  C19: { moderatorNote: [NOTE, undefined], appealPath: ['/appeals/new?d=D-3M8J', ''] },
  C21: { outcome: ['overturned', 'partly', 'upheld'], fix: [undefined, { path: '/account/reviews/8f2k04xa/fix', due: '20 Jan 2027' }] },
  C29: { more: [3, 0] },
  C28: { kind: ['answer', 'question'], moderatorNote: [NOTE, undefined] },
  E01: { message: [undefined, OWN_WORDS] },
  E03: { message: [undefined, OWN_WORDS] },
  E05: { message: [undefined, OWN_WORDS] },
  G06: { outcome: ['kept', 'removed', 'edit'] },
  G13: { what: ['category', 'name', 'logo'], outcome: ['refused', 'approved', 'taken_down'] },
  G15: { removed: [9, 0] },
};

/** The values that pick a form, which a check must leave alone when it fills in its own. */
export const choices = (key: EmailKey): string[] => {
  const sample = EMAILS[key].sample as Values;
  return [...new Set([...Object.keys(FORMS[key] ?? {}), ...Object.keys(sample).filter((k) => typeof sample[k] === 'boolean')])];
};

/** The sample first, then the sample in every other form. */
export function variantsOf(key: EmailKey): Values[] {
  const sample = EMAILS[key].sample as Values;
  return choices(key).reduce<Values[]>((all, field) => {
    const options = FORMS[key]?.[field] ?? [sample[field], !sample[field]];
    return options.flatMap((value) => all.map((v) => ({ ...v, [field]: value })));
  }, [sample]);
}
