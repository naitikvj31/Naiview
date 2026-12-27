/** Review invites (section 17): the rules, and reading a customer file. No database here. */
import type { FieldError } from '../../platform/forms';
import { FIRST_NAME, normalizeEmail } from '../../platform/text';
import { localHour } from '../../platform/zone';
import type { LinkStatus } from './tables';

export const INVITE = {
  /** Free plan (section 74). Paid plans raise it when billing exists. */
  perMonth: 50,
  daysMax: 30,
  remindAfterDays: 4,
  // One resend: with the first email it makes the 2 that one person may get in 30 days.
  resendsMax: 1,
  /** Invite emails one person may get in 30 days, from every business together. */
  perPersonIn30Days: 2,
  rowsMax: 1000,
  fileMaxBytes: 512 * 1024,
  /** How long a checked file waits to be sent. */
  draftMinutes: 60,
  /** The customer's email and name go this long after the link ends. */
  scrubAfterDays: 30,
  /** Wrong links from one network before checks pause, per 15 minutes. */
  missesPer15Min: 10,
  testsPerDay: 5,
  /** Reminders go out in daytime in the sender's zone, from 10 am to 7 pm. */
  remindHours: [10, 19] as const,
  /** Open invites listed on the person's reviews page. More than this is rare: each business sends one per person. */
  waitingShown: 10,
  /** A review ring helped the business: no invites for this long (O04, G16). */
  pauseDays: 30,
} as const;

/** 15 random bytes, base64url: 20 characters. */
export const CODE = /^[A-Za-z0-9_-]{20}$/;
export const LINK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const MSG = {
  nameEmpty: 'Enter the customer’s first name.',
  nameBad: 'Use letters only in the first name, like Riya.',
  emailEmpty: 'Enter the customer’s email.',
  emailBad: 'Check the email. It should look like name@company.com.',
  ownDomain: (domain: string) => `That email is at ${domain}, your own company. People who work for you can’t review your product.`,
  staff: 'NaiView team addresses can’t be invited.',
  days: 'Choose 1 to 30 days.',
  consent: 'Confirm this person bought or used the product and agreed to hear from you.',
  open: 'This person already has an open invite for this product. Resend it from the list below.',
  stopped: 'This person asked not to get review invites from NaiView, so we won’t send one.',
  tooMany: 'This person can’t get another invite this month. Nobody gets more than 2 in 30 days.',
  none: (until: string) => `You’ve used this month’s invites. More on ${until}.`,
  paused: (until: string) => `Review invites are paused until ${until}: our checks linked a group of fake accounts to reviews of your products. Your page and reviews stay up.`,
  closed: (until: string) => `Review collection is closed until ${until}, so invites, review links and QR codes don’t work. Your page and published reviews stay up.`,
  fileEmpty: 'Choose a CSV file.',
  fileBig: 'The file is over 500 KB. Split it and check each part.',
  fileType: 'Choose a CSV file. To use an Excel file, save it as CSV first.',
  fileRows: 'The file has more than 1,000 rows. Split it and check each part.',
  fileNoEmail: 'We couldn’t find an email column. Add a header row with “First name” and “Email”.',
  fileNothing: 'The file has no rows we can invite.',
  confirm: {
    bought: 'Confirm these people bought or used the product.',
    everyone: 'Confirm you’re inviting everyone in the file.',
    permission: 'Confirm you have permission to email them.',
    no_reward: 'Confirm you’re not offering anything for a review.',
  },
  testsDone: 'You can send 5 tests a day. Try again tomorrow.',
  draftGone: 'That check has expired. Upload the file again.',
};

/** Hi Riya: letters, marks, spaces, dots, apostrophes and hyphens. No digits or links can ride along into our email. */
export function cleanFirstName(raw: string): { ok: true; value: string } | { ok: false; message: string } {
  const v = raw.replace(/\s+/g, ' ').trim();
  if (!v) return { ok: false, message: MSG.nameEmpty };
  if (v.length > 40 || !FIRST_NAME.test(v)) return { ok: false, message: MSG.nameBad };
  return { ok: true, value: v };
}

export interface Domains {
  own: string | null;
  staff: string;
}

/** Checks one email. Returns the normalised address, or why it can't be invited. */
export function checkEmail(raw: string, d: Domains): { ok: true; value: string } | { ok: false; message: string } {
  if (!raw.trim()) return { ok: false, message: MSG.emailEmpty };
  const email = normalizeEmail(raw);
  if (!email) return { ok: false, message: MSG.emailBad };
  const domain = email.split('@')[1]!;
  if (domain === d.staff) return { ok: false, message: MSG.staff };
  if (d.own && (domain === d.own || domain.endsWith(`.${d.own}`))) return { ok: false, message: MSG.ownDomain(d.own) };
  return { ok: true, value: email };
}

/** RFC 4180 records: quoted fields, doubled quotes, commas, CRLF or LF. A leading byte-order mark is dropped. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',' || ch === ';' || ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim()));
}

export interface Customer {
  /** The row number a spreadsheet shows, header included. */
  row: number;
  firstName: string;
  email: string;
}

export interface FileCheck {
  ok: true;
  customers: Customer[];
  problems: { row: number; message: string }[];
  /** Rows in the file, not counting the header or empty rows. */
  rows: number;
  duplicates: number;
}

const short = (v: string) => (v.length > 60 ? `${v.slice(0, 57)}…` : v);

/** Reads a customer file: finds the columns, checks each row, and drops repeats of the same email. */
export function readCustomers(text: string, d: Domains): FileCheck | { ok: false; message: string } {
  // Spreadsheet numbering counts blank rows too, so each record keeps its place before blanks drop out.
  const records = parseCsv(text)
    .map((cells, i) => ({ cells, row: i + 1 }))
    .filter((r) => r.cells.some((c) => c !== ''));
  if (!records.length) return { ok: false, message: MSG.fileNothing };
  const first = records[0]!.cells;
  const header = first.some((c) => /^e-?mail/i.test(c));
  let emailCol: number;
  let nameCol: number;
  let fullName = false;
  if (header) {
    emailCol = first.findIndex((c) => /^e-?mail/i.test(c));
    nameCol = first.findIndex((c) => /first.?name/i.test(c));
    if (nameCol < 0) {
      nameCol = first.findIndex((c, i) => i !== emailCol && /name|customer/i.test(c));
      fullName = true;
    }
  } else {
    emailCol = first.findIndex((c) => c.includes('@'));
    nameCol = first.findIndex((_, i) => i !== emailCol);
    fullName = true;
  }
  if (emailCol < 0) return { ok: false, message: MSG.fileNoEmail };
  const body = header ? records.slice(1) : records;
  if (body.length > INVITE.rowsMax) return { ok: false, message: MSG.fileRows };

  const customers: Customer[] = [];
  const problems: FileCheck['problems'] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const { cells: r, row } of body) {
    const rawEmail = r[emailCol] ?? '';
    const rawName = nameCol >= 0 ? (r[nameCol] ?? '') : '';
    const email = checkEmail(rawEmail, d);
    if (!email.ok) {
      problems.push({ row, message: email.message === MSG.emailBad ? `the email doesn’t look right (${short(rawEmail)}).` : lower(email.message) });
      continue;
    }
    const name = cleanFirstName(fullName ? (rawName.split(/\s+/)[0] ?? '') : rawName);
    if (!name.ok) {
      problems.push({ row, message: name.message === MSG.nameEmpty ? 'there’s no first name.' : `the first name has numbers or symbols (${short(rawName)}).` });
      continue;
    }
    if (seen.has(email.value)) {
      duplicates++;
      continue;
    }
    seen.add(email.value);
    customers.push({ row, firstName: name.value, email: email.value });
  }
  return { ok: true, customers, problems, rows: body.length, duplicates };
}

function lower(m: string): string {
  return m.charAt(0).toLowerCase() + m.slice(1);
}

/** What the business sees for a link: Sent, Opened, Used, Ended or Cancelled. An open link past its end is Ended. */
export type ShownStatus = 'sent' | 'opened' | LinkStatus;
export function shownStatus(l: { status: LinkStatus; expiresAt: Date; openedAt: Date | null }, now: Date): Exclude<ShownStatus, 'open'> {
  if (l.status !== 'open') return l.status;
  if (l.expiresAt <= now) return 'ended';
  return l.openedAt ? 'opened' : 'sent';
}

/** The first moment of this month and of the next, UTC, the same for every team member. Invites a month are counted between them. */
export function monthOf(now: Date): { start: Date; next: Date } {
  return { start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), next: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)) };
}

/** Whether it's daytime in the zone, when reminders may go. */
export function daytimeIn(now: Date, zone: string): boolean {
  const h = localHour(now, zone);
  return h >= INVITE.remindHours[0] && h < INVITE.remindHours[1];
}

/** A fair sample: every customer has the same chance, whatever the order of the file. */
export function randomSample<T>(items: T[], n: number, random: (max: number) => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, n);
}

// ---- The business's own invite email (K07) ----------------------------------------------------------------

export const MESSAGE = {
  subject: [10, 80],
  body: [40, 1000],
  signOff: [2, 40],
  /** One reminder only: with the first email that's the 2 one person may get in 30 days. */
  remindMax: 28,
} as const;

export interface MessageForm {
  subject: string;
  body: string;
  signOff: string;
  remind: boolean;
  remindDays: string;
}

export interface Message {
  subject: string;
  body: string;
  signOff: string;
  remindDays: number | null;
}

/** Where a business starts: NaiView's own invite, in its own words. */
export function starterMessage(business: string): MessageForm {
  const team = `The ${business} team`;
  return {
    subject: 'How’s {product} working for you?',
    body: 'Hi {first_name}, {business} asked us to invite you to review {product}. Tell other buyers what works and what doesn’t, good or bad. It takes about 5 minutes: {link}',
    signOff: [...team].length <= MESSAGE.signOff[1] ? team : [...business].slice(0, MESSAGE.signOff[1]).join('').trim(),
    remind: true,
    remindDays: String(INVITE.remindAfterDays),
  };
}

export const asForm = (m: Message): MessageForm => ({ subject: m.subject, body: m.body, signOff: m.signOff, remind: m.remindDays !== null, remindDays: String(m.remindDays ?? INVITE.remindAfterDays) });

/** Text as it will be sent: look-alike forms folded and invisible characters dropped, so the checks see what the customer will. */
const visible = (s: string) => s.normalize('NFKC').replace(/\p{Cf}/gu, '');
const oneLine = (s: string) => visible(s).replace(/\s+/g, ' ').trim();
const paragraphs = (s: string) =>
  visible(s)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const FIELD = /\{(first_name|product|business|link)\}/g;
const RATING = /\b(5|five)[\s-]*stars?\b|5\s*स्टार|\b(positive|good|great|nice|best|5-star)\s+(review|feedback|rating)s?\b/i;
const GATING = /\bonly if\b|\bif you (liked|loved|enjoyed)\b|\bif (you are |you're |you’re |you were )?(happy|satisfied)\b|\bhappy with\b/i;
const REWARD = /\b(discount|cash\s?back|coupon|voucher|free|gift cards?|gifts?|rewards?|prizes?|offer|win|paytm|upi)\b|% off|छूट|इनाम/i;
/** Any web address: a scheme, www, or name.name. A typo like “minutes.It” matches too, and the error quotes it. */
const WEB = /https?:\/\/\S*|www\.\S*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b(?:\/\S*)?/i;
const length = (s: string) => [...s].length;
const shouting = (s: string) => {
  const letters = s.replace(FIELD, '').replace(/[^A-Za-z]/g, '');
  return letters.length > 20 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.6;
};
/** A {field} NaiView can't fill, or a lone brace. */
const strayBrace = (s: string) => {
  const rest = s.replace(FIELD, '');
  if (!/[{}]/.test(rest)) return null;
  return /\{[^{}]*\}/.exec(rest)?.[0] ?? '{';
};

/** Steering words the customer would read: a rating, only happy customers, or a reward. */
function steering(s: string, where: 'message' | 'subject'): string | null {
  const t = s.replace(FIELD, ' ');
  const rating = RATING.exec(t) ?? GATING.exec(t);
  if (rating) return where === 'subject' ? `Ask for an honest review in the subject too. Remove “${rating[0]}”.` : `Ask for an honest review, not a rating or only happy customers. Remove “${rating[0]}”.`;
  const reward = REWARD.exec(t);
  if (reward) return where === 'subject' ? `Keep rewards out of the subject. Remove “${reward[0]}”.` : `Customers can’t get anything for a review. Remove “${reward[0]}”.`;
  return null;
}

/** Checks the message form. Every refusal names the field and what to change. */
export function checkMessage(f: MessageForm): { ok: true; value: Message } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const subject = oneLine(f.subject);
  const body = paragraphs(f.body);
  const signOff = oneLine(f.signOff);

  const [sMin, sMax] = MESSAGE.subject;
  const stray = strayBrace(subject);
  const subjectError =
    length(subject) < sMin || length(subject) > sMax
      ? `Write a subject of ${sMin} to ${sMax} characters. You have ${length(subject)}.`
      : /\{link\}/.test(subject) || WEB.test(subject)
        ? 'Keep links out of the subject.'
        : stray
          ? `NaiView can’t fill ${stray} in the subject. Use {first_name}, {product} or {business}.`
          : (steering(subject, 'subject') ?? (shouting(subject) ? 'Write the subject in normal sentences, not capitals.' : null));
  if (subjectError) errors.push({ field: 'subject', message: subjectError });

  const [bMin, bMax] = MESSAGE.body;
  const links = body.match(/\{link\}/g)?.length ?? 0;
  const strayB = strayBrace(body);
  const bodyError =
    length(body) < bMin
      ? `Write at least ${bMin} characters. You have ${length(body)}.`
      : length(body) > bMax
        ? `Keep it to ${bMax.toLocaleString('en-US')} characters. You have ${length(body).toLocaleString('en-US')}.`
        : links === 0
          ? 'Add {link} where the review link should go.'
          : links > 1
            ? 'Use {link} only once.'
            : strayB
              ? `NaiView can’t fill ${strayB}. Use {first_name}, {product}, {business} or {link}.`
              : WEB.test(body.replace(FIELD, ' '))
                ? `Only the review link can be in the message. Remove “${WEB.exec(body.replace(FIELD, ' '))![0]}”.`
                : (steering(body, 'message') ?? (shouting(body) ? 'Write in normal sentences, not capitals.' : null));
  if (bodyError) errors.push({ field: 'body', message: bodyError });

  const [gMin, gMax] = MESSAGE.signOff;
  const signError =
    length(signOff) < gMin || length(signOff) > gMax
      ? `Add a sign-off of ${gMin} to ${gMax} characters, like your name and team.`
      : /[{}]/.test(signOff)
        ? 'Write the sign-off as plain text, like your name and team.'
        : WEB.test(signOff) || /@|\d{6,}/.test(signOff)
          ? 'Keep contact details and links out of the sign-off.'
          : null;
  if (signError) errors.push({ field: 'sign_off', message: signError });

  let remindDays: number | null = null;
  if (f.remind) {
    remindDays = /^\d{1,2}$/.test(f.remindDays.trim()) ? Number(f.remindDays.trim()) : 0;
    if (remindDays < 1 || remindDays > MESSAGE.remindMax) errors.push({ field: 'remind_days', message: `Choose 1 to ${MESSAGE.remindMax} days for the reminder.` });
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: { subject, body, signOff, remindDays } };
}

export interface MessageValues {
  firstName: string;
  product: string;
  business: string;
}

/** The words with names filled in, split where the link goes. Names fill in one pass, so a name can't add a field. */
export function fillMessage(m: Pick<Message, 'subject' | 'body'>, v: MessageValues): { subject: string; before: string; after: string } {
  const fill = (t: string) => t.replace(/\{(first_name|product|business)\}/g, (_, k: string) => (k === 'first_name' ? v.firstName : k === 'product' ? v.product : v.business));
  const at = m.body.indexOf('{link}');
  if (at < 0) return { subject: fill(m.subject), before: fill(m.body), after: '' };
  return { subject: fill(m.subject), before: fill(m.body.slice(0, at)), after: fill(m.body.slice(at + '{link}'.length)) };
}

// ---- Print kit (screen L03) ------------------------------------------------------------------------

export const PRINT = { wordingMax: 120 } as const;
export type PrintLang = 'en' | 'hi';

/** What printed wording can't say. Asking for a rating, a positive review, only happy customers, or offering a reward makes reviews biased. */
const WORDING: [RegExp, string][] = [
  [/\b(5|five)[\s-]*stars?\b|5\s*स्टार/i, 'Remove “5 stars”. Printed material can’t ask for a particular rating.'],
  [/\b(positive|good|great|happy|nice|best)\s+(review|feedback|rating)s?\b/i, 'Ask for an honest review, not a positive one.'],
  [/discount|cash\s?back|coupon|voucher|free gift|gift card|% off|\boffer\b|\bprize\b|\bwin\b|छूट|इनाम/i, 'Remove the reward. Customers can’t get money, discounts or gifts for a review.'],
  [/\bif you (liked|loved|enjoyed)\b|\bif (you are |you're |you’re )?happy\b|\bloved\b|\bhappy with\b/i, 'Don’t ask only happy customers. Ask everyone the same way.'],
];

export function checkWording(raw: string): string[] {
  const t = raw.trim();
  if (!t) return ['Write the line you want to print.'];
  const problems = WORDING.filter(([re]) => re.test(t)).map(([, why]) => why);
  const n = [...t].length;
  if (n > PRINT.wordingMax) problems.push(`Keep it to ${PRINT.wordingMax} characters so it fits. You have ${n}.`);
  return problems;
}

// ---- Review links (section 37) ------------------------------------------------------------------------------

export const SHARE = {
  nameMin: 3,
  nameMax: 40,
  daysMax: 365,
  eventDaysMax: 30,
  reviewsMax: 10_000,
  eventPerDay: 50,
  /** Live or paused links per product. */
  liveMax: 50,
  /** Opens a minute from one network before the link slows down for it. */
  opensPerMinute: 20,
  /** Opens from one network in ten minutes that pause the link. */
  burst: 40,
  burstWindowSec: 600,
  startsPer10Min: 20,
} as const;

export const SHARE_KINDS = [
  ['open', 'Open link'],
  ['qr', 'QR code for print'],
  ['event', 'Event link'],
  ['rep', 'Sales-rep link'],
] as const;
export type ShareKind = (typeof SHARE_KINDS)[number][0];

export const SHARE_KIND_HELP: Record<ShareKind, string> = {
  open: 'Anyone with the link can start a review. Their review shows Proof of use only if they add an invoice.',
  qr: 'For counters, packaging and invoices. Check your wording in the print kit before printing.',
  event: 'For stalls and meetups: 30 days at most, and 50 reviews a day.',
  rep: 'Name it after the rep, like “Rahul’s customers”. Only your team sees the name.',
};

export const SHARE_MSG = {
  name: 'Give the link a name of 3 to 40 characters, like “Shop counter QR”.',
  kind: 'Choose a type of link.',
  days: 'Enter a number of days from 1 to 365.',
  eventDays: 'Event links work for 30 days at most. Enter 1 to 30.',
  max: 'Enter a whole number from 1 to 10,000, or leave it empty for no limit.',
  tooMany: 'You have 50 live links for this product. End one you no longer use first.',
};

export interface ShareForm {
  name: string;
  kind: string;
  days: string;
  max: string;
}

export type ShareInput = { name: string; kind: ShareKind; days: number; maxReviews: number | null };

export function checkShareForm(f: ShareForm): { ok: true; value: ShareInput } | { ok: false; errors: { field: string; message: string }[] } {
  const errors: { field: string; message: string }[] = [];
  const name = f.name.trim().replace(/\s+/g, ' ');
  if ([...name].length < SHARE.nameMin || [...name].length > SHARE.nameMax) errors.push({ field: 'name', message: SHARE_MSG.name });
  const kind = SHARE_KINDS.find(([k]) => k === f.kind)?.[0];
  if (!kind) errors.push({ field: 'kind', message: SHARE_MSG.kind });
  const cap = kind === 'event' ? SHARE.eventDaysMax : SHARE.daysMax;
  const days = /^\d{1,3}$/.test(f.days.trim()) ? Number(f.days.trim()) : 0;
  if (days < 1 || days > cap) errors.push({ field: 'days', message: kind === 'event' ? SHARE_MSG.eventDays : SHARE_MSG.days });
  const m = f.max.trim().replace(/,/g, '');
  const maxReviews = m === '' ? null : /^\d{1,5}$/.test(m) ? Number(m) : 0;
  if (maxReviews !== null && (maxReviews < 1 || maxReviews > SHARE.reviewsMax)) errors.push({ field: 'max', message: SHARE_MSG.max });
  if (errors.length || !kind) return { ok: false, errors };
  return { ok: true, value: { name, kind, days, maxReviews } };
}

/** Crockford's letters: no I, L, O or U, so a printed code reads back the same. */
const CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const SHARE_CODE = /^[A-Z]{3}-[0-9A-HJKMNP-TV-Z]{8}$/;

/** Three letters from the product's name, so a printed code says whose it is: Patang CRM → PTN. */
export function codePrefix(name: string): string {
  const letters = name.toUpperCase().replace(/[^A-Z]/g, '');
  if (!letters) return 'NVW';
  return (letters[0]! + letters.slice(1).replace(/[AEIOU]/g, '') + letters.slice(1)).slice(0, 3).padEnd(3, 'X');
}

/** Four characters from the first 20 bits of a signature. */
export function sigChars(hex: string): string {
  const n = parseInt(hex.slice(0, 5), 16);
  let out = '';
  for (let i = 3; i >= 0; i--) out += CODE_LETTERS[(n >> (i * 5)) & 31];
  return out;
}

/** A code as someone typed it: any case, and O, I or L read as 0 or 1 in the part after the dash. */
export function readShareCode(raw: string): string {
  const up = raw.trim().toUpperCase();
  return up.length === 12 && up[3] === '-' ? up.slice(0, 4) + up.slice(4).replace(/O/g, '0').replace(/[IL]/g, '1') : up;
}

export const randomShareChars = (): string => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => CODE_LETTERS[b & 31]).join('');
