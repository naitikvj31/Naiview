/** Support cases (H02 to H04): the rules, the words and the checks. No database here. */
import type { FieldError } from '../../platform/forms';
import { charCount } from '../../platform/text';
import { addWorkingDays } from '../../platform/zone';

export const SUPPORT = {
  subjectMin: 10,
  subjectMax: 120,
  bodyMin: 30,
  bodyMax: 2000,
  replyMin: 2,
  replyMax: 2000,
  managerMin: 10,
  managerMax: 300,
  reopenMin: 10,
  reopenMax: 500,
  ratingTextMax: 500,
  contactWhyMin: 15,
  contactWhyMax: 300,
  escalateMin: 20,
  escalateMax: 300,
  /** New cases one account may open in a day, and replies in an hour. */
  perDay: 5,
  repliesPerHour: 20,
  urgentHours: 2,
  workingDays: 2,
  /** Waiting on the person: J04 after 3 days, closed 7 days later. */
  remindDays: 3,
  closeWaitingDays: 10,
  /** Solved: the person can reopen it for 7 days, then it closes. J07 asks how we did a day after. */
  reopenDays: 7,
  rateAfterHours: 24,
  /** J13 goes this long before a reply is due. */
  warnMinutes: 60,
  keepClosedDays: 730,
} as const;

/** Files sent with a new case (H02). */
export const FILES = { max: 3, maxBytes: 10 * 1024 * 1024, keepDays: 90 } as const;
export const FILE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.txt,application/pdf,image/png,image/jpeg,text/plain';
export type FileKind = 'pdf' | 'png' | 'jpg' | 'txt';
/** The type each file is sent with: always the one found in its bytes, never the one the sender claimed. */
export const FILE_MIME: Record<FileKind, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', txt: 'text/plain; charset=utf-8' };

/** What a file really is, from its bytes: a name or a declared type can say anything. Text must be UTF-8 with no zero bytes. */
export function fileKindOf(b: Uint8Array): FileKind | null {
  const starts = (sig: number[]) => sig.every((v, i) => b[i] === v);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (starts([0xff, 0xd8, 0xff])) return 'jpg';
  if (!b.length || b.includes(0)) return null;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return 'txt';
  } catch {
    return null;
  }
}

const FILE_WORDS: Record<FileKind, string> = { pdf: 'PDF', png: 'PNG picture', jpg: 'JPG picture', txt: 'Text file' };

/** "PDF, 210 KB": all anyone sees of a file. Its name is never kept, because names often hold personal details. */
export function describeFile(f: { kind: FileKind; size: number }): string {
  const size = f.size >= 1_000_000 ? `${(f.size / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(f.size / 1000))} KB`;
  return `${FILE_WORDS[f.kind]}, ${size}`;
}

export type Status = 'open' | 'waiting' | 'solved' | 'closed';
export type As = 'business' | 'reviewer';

export const TOPICS: Record<As, [string, string][]> = {
  business: [
    ['widgets', 'Widgets and website links'],
    ['reviews', 'Reviews and replies'],
    ['removal', 'Removal requests'],
    ['account', 'Account and sign-in'],
    ['broken', 'Something is broken'],
  ],
  reviewer: [
    ['my_review', 'My review'],
    ['account', 'Account and sign-in'],
    ['scam', 'Report a scam'],
    ['broken', 'Something is broken'],
  ],
};
export const TOPIC_LABEL: Record<string, string> = Object.fromEntries([...TOPICS.business, ...TOPICS.reviewer]);

/** Business topics about one product ask which. */
export const NEEDS_PRODUCT = new Set(['widgets', 'reviews', 'removal', 'broken']);

/** Help articles that answer most cases on each topic, shown before the form is sent. */
export const ANSWERS: Record<string, string[]> = {
  widgets: ['website-links-and-visits', 'promises'],
  reviews: ['reply-to-reviews', 'report-a-review-as-a-business'],
  removal: ['report-a-review-as-a-business', 'appeal-a-decision'],
  account: ['download-or-delete-your-data'],
  my_review: ['why-is-my-review-being-checked', 'fix-a-review-we-sent-back', 'edit-a-published-review'],
  scam: ['is-this-really-naiview'],
};

/** Urgent is answered within 2 hours, any day, and only for these. */
export const URGENT: [key: string, label: string, businessOnly: boolean][] = [
  ['takeover', 'Someone else got into my account', false],
  ['down', 'NaiView is down for my whole team', false],
  ['widget', 'My widget shows wrong reviews on my live site', true],
];
export const URGENT_LABEL: Record<string, string> = Object.fromEntries(URGENT.map(([k, l]) => [k, l]));

export const TEAMS: [string, string][] = [
  ['security', 'Security'],
  ['billing', 'Billing'],
  ['trust', 'Trust desk'],
  ['engineering', 'Engineering'],
  ['legal', 'Legal'],
];
export const TEAM_LABEL: Record<string, string> = Object.fromEntries(TEAMS);

/** Saved replies on the desk: they fill the box, and the agent edits before sending. */
export const SAVED: [key: string, label: string, text: string][] = [
  [
    'takeover',
    'Account takeover: first steps',
    'Thanks for telling us quickly. Open any NaiView security email and choose “Secure my account”: it signs out every device and removes the password and passkeys on the account. Then sign in again with a code sent to your email, and add your password or passkeys again.',
  ],
  ['details', 'Need more details', 'Thanks for writing. Could you tell us the address of the page where this happened, what you clicked just before, and what you saw on screen?'],
  [
    'review_status',
    'Where a review stands',
    'Every review is read by a person on our team before it goes live, usually within 24 hours. My reviews, in your account, shows where yours is, and we email you as soon as it is decided.',
  ],
  [
    'to_trust',
    'Review problems go to the Trust desk',
    'Support can’t change or remove reviews. Use “Report this review” under the review, and our Trust desk checks it against the rules, usually the same day. You’ll get their decision by email.',
  ],
];

/** A reply that asks for a password or code, unless it is telling them never to share one. */
const ASKS = /\b(?:send|share|tell|give|provide|type|reply with)\s+(?:(?:it|them|us|me)\s+)?(?:your|the)\s+(?:password|passcode|otp|one[- ]time code|verification code|sign[- ]in code|code|pin|cvv)\b/gi;
export function asksForSecret(text: string): boolean {
  for (const m of text.matchAll(ASKS)) if (!/\b(?:never|not|don’t|don't)\b[^.!?]*$/i.test(text.slice(Math.max(0, m.index - 40), m.index))) return true;
  return false;
}

export const AFTER: [string, string][] = [
  ['open', 'Keep it open: we owe another reply'],
  ['waiting', 'Waiting on them: we asked something'],
  ['solved', 'Solved'],
];

/** Requester-facing names; a late open case says so. */
export function statusLabel(status: Status, late: boolean): string {
  if (status === 'open') return late ? 'Late' : 'Open';
  return status === 'waiting' ? 'Waiting on you' : status === 'solved' ? 'Solved' : 'Closed';
}

/** When our reply is due: 2 hours for urgent, any day; otherwise 2 working days. */
export const dueFrom = (now: Date, urgent: boolean): Date => (urgent ? new Date(now.getTime() + SUPPORT.urgentHours * 3_600_000) : addWorkingDays(now, SUPPORT.workingDays));

function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

/** Card numbers, passwords and sign-in codes never reach a person: text with one is refused, with a reason. */
function secretIn(text: string): string | null {
  const cards = text.match(/(?:\d[ -]?){13,19}/g) ?? [];
  if (cards.some((m) => luhn(m.replace(/\D/g, '')))) return 'Remove the card number. Support never needs it.';
  if (/\b(otp|passcode|pin|code)\b\s*(is|:|-|=)?\s*\d{4,8}\b/i.test(text) || /\bpassword\b\s*(is|:|-|=)\s*\S+/i.test(text)) {
    return 'Remove the password or code. NaiView support never needs them, and never asks.';
  }
  return null;
}

/** Length first, then secrets. */
export function checkText(field: string, text: string, min: number, max: number, what: string): FieldError | null {
  const n = charCount(text);
  if (n < min || n > max) return { field, message: `${what} in ${min} to ${max.toLocaleString('en-US')} characters. You have ${n.toLocaleString('en-US')}.` };
  const secret = secretIn(text);
  return secret ? { field, message: secret } : null;
}

export interface NewCase {
  as: As;
  vendorId: string | null;
  topic: string;
  productId: string | null;
  subject: string;
  body: string;
  urgent: string | null;
}

export interface Business {
  vendorId: string;
  name: string;
  products: { id: string; name: string }[];
}

/** The form's own checks. `businesses` are the ones this person is active in. */
export function checkNewCase(c: NewCase, businesses: Business[]): FieldError[] {
  const errors: FieldError[] = [];
  const biz = c.as === 'business' ? businesses.find((b) => b.vendorId === c.vendorId) : undefined;
  if (c.as === 'business' && !biz) errors.push({ field: 'who', message: 'Choose who you are writing as.' });
  if (!TOPICS[c.as].some(([k]) => k === c.topic)) errors.push({ field: 'topic', message: 'Choose what it’s about.' });
  else if (biz && NEEDS_PRODUCT.has(c.topic) && !biz.products.some((p) => p.id === c.productId)) errors.push({ field: 'product', message: 'Choose the product.' });
  const subject = checkText('subject', c.subject, SUPPORT.subjectMin, SUPPORT.subjectMax, 'Write a subject');
  if (subject) errors.push(subject);
  const body = checkText('body', c.body, SUPPORT.bodyMin, SUPPORT.bodyMax, 'Describe it');
  if (body) errors.push(body);
  if (c.urgent !== null) {
    const reason = URGENT.find(([k]) => k === c.urgent);
    if (!reason) errors.push({ field: 'urgent', message: 'Choose why it’s urgent, or send it as normal.' });
    else if (reason[2] && c.as !== 'business') errors.push({ field: 'urgent', message: 'That reason is for businesses. Choose another, or send it as normal.' });
  }
  return errors;
}

/** Support access (Y05): how long an owner may let support look, and what they may let them see. */
export const ACCESS = { hours: [1, 24, 72], keepDays: 365 } as const;
export type AccessArea = 'widgets' | 'dashboard';
export const ACCESS_AREAS: [AccessArea, string][] = [
  ['widgets', 'Widgets and badges'],
  ['dashboard', 'The whole business account'],
];
export const ACCESS_AREA_LABEL: Record<string, string> = Object.fromEntries(ACCESS_AREAS);
