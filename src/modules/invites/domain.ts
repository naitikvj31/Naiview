/** Review invites (section 17): the rules, and reading a customer file. No database here. */
import { normalizeEmail } from '../../platform/text';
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
  /** Reminders go out in daytime, India time. */
  remindHours: [10, 19] as const,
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
  if (v.length > 40 || !/^[\p{L}\p{M}][\p{L}\p{M}' .’-]*$/u.test(v)) return { ok: false, message: MSG.nameBad };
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

const IST_MS = 330 * 60_000;

/** The first moment of this month and of the next, India time. Invites a month are counted between them. */
export function monthOf(now: Date): { start: Date; next: Date } {
  const ist = new Date(now.getTime() + IST_MS);
  const start = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_MS;
  const next = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + 1, 1) - IST_MS;
  return { start: new Date(start), next: new Date(next) };
}

/** Whether it's daytime in India, when reminders may go. */
export function daytimeInIndia(now: Date): boolean {
  const h = new Date(now.getTime() + IST_MS).getUTCHours();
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
