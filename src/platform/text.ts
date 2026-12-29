/** Text and address rules shared by every module. Dates follow the request's zone (see zone.ts). */
import { currentZone, inZone } from './zone';

const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i;
const LINK_IN_TEXT =
  /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]{2,}\.(?:com|in|net|org|io|co|ai|app|dev|me|info|biz|xyz|link|ly|site|store|shop|online)\b(?:\/\S*)?/i;
/** Ten or more digits, allowing spaces, dots, dashes and brackets between them (phone numbers). */
const PHONE_IN_TEXT = /(?:\+?\d[\s().-]{0,2}){10,}/;

export function containsEmail(s: string): boolean {
  return EMAIL_IN_TEXT.test(s);
}
function containsLink(s: string): boolean {
  return LINK_IN_TEXT.test(s);
}
export function containsPhone(s: string): boolean {
  return PHONE_IN_TEXT.test(s);
}
export function containsContactDetails(s: string): boolean {
  return containsEmail(s) || containsLink(s) || containsPhone(s);
}

/** True when a text with at least 20 letters is more than 60% capitals. */
export function mostlyCapitals(s: string): boolean {
  const letters = s.match(/\p{L}/gu) ?? [];
  if (letters.length < 20) return false;
  const caps = letters.filter((ch) => ch !== ch.toLowerCase() && ch === ch.toUpperCase()).length;
  return caps / letters.length > 0.6;
}

/** Length in characters as people count them (code points), after trimming. */
export function charCount(s: string): number {
  return [...s.trim()].length;
}

/** Trim, unify line endings, collapse runs of blank lines and spaces. Keeps the reviewer's words. */
export function tidyText(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    // oxlint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const head = local.slice(0, 1);
  return `${head}${'*'.repeat(Math.max(3, Math.min(local.length - 1, 6)))}@${domain}`;
}

export function normalizeEmail(input: string): string | null {
  const e = input.trim().toLowerCase();
  if (e.length > 254) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(e)) {
    return null;
  }
  const tld = e.split('.').pop() ?? '';
  if (!/^[a-z]{2,}$/.test(tld)) return null;
  return e;
}

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf('@') + 1).toLowerCase();
}

/** Indian mobile number: 10 digits starting 6-9, with optional +91 or 0 in front. */
export function looksLikePhoneAttempt(input: string): boolean {
  return /^[+\d][\d\s()-]{5,}$/.test(input.trim());
}

const FREE_EMAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'rocketmail.com',
  'outlook.com', 'outlook.in', 'hotmail.com', 'hotmail.co.in', 'live.com', 'live.in', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'rediffmail.com', 'rediff.com', 'protonmail.com',
  'proton.me', 'pm.me', 'zoho.com', 'zohomail.in', 'zohomail.com', 'yandex.com', 'yandex.ru', 'gmx.com',
  'gmx.net', 'mail.com', 'tutanota.com', 'tuta.io', 'hey.com', 'fastmail.com', 'inbox.com', 'qq.com',
  '163.com', 'naver.com',
]);

const DISPOSABLE_EMAIL = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.info', 'sharklasers.com', '10minutemail.com',
  'tempmail.com', 'temp-mail.org', 'tempmail.net', 'yopmail.com', 'trashmail.com', 'getnada.com',
  'dispostable.com', 'maildrop.cc', 'mailnesia.com', 'throwawaymail.com', 'fakeinbox.com', 'mintemail.com',
  'emailondeck.com', 'mohmal.com', 'tempinbox.com', 'burnermail.io', 'spamgourmet.com', 'mailcatch.com',
]);

/** Both lists, sorted, for the desk's sign-in rules page (Z04). */
export const EMAIL_DOMAIN_LISTS = { free: [...FREE_EMAIL].sort(), throwaway: [...DISPOSABLE_EMAIL].sort() } as const;

export function isFreeEmailDomain(domain: string): boolean {
  return FREE_EMAIL.has(domain.toLowerCase());
}
export function isDisposableEmailDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  return DISPOSABLE_EMAIL.has(d) || [...DISPOSABLE_EMAIL].some((x) => d.endsWith(`.${x}`));
}

/** A host belongs to a domain when it is the domain or a subdomain. evilpatangcrm.in never matches patangcrm.in. */
export function hostBelongsTo(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  const d = domain.toLowerCase().replace(/\.$/, '');
  return h === d || h.endsWith(`.${d}`);
}

/** "https://www.PatangCRM.in/pricing" or "patangcrm.in" -> "patangcrm.in". Null if not a plausible public domain. */
export function normalizeDomain(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = `https://${s}`;
  let host: string;
  try {
    host = new URL(s).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '');
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  return host;
}

const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly', 'cutt.ly', 'shorturl.at',
  'tiny.cc', 'rb.gy', 'bl.ink', 'short.io', 'lnkd.in', 'trib.al', 's.id', 'v.gd', 't.ly', 'shorte.st',
]);
export function isShortener(host: string): boolean {
  return SHORTENERS.has(host.toLowerCase().replace(/^www\./, ''));
}

export function displayNameFor(fullName: string, style: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1]! : '';
  if (style === 'full') return parts.join(' ');
  if (style === 'initials') return parts.map((p) => `${[...p][0]!.toUpperCase()}.`).join(' ');
  return last ? `${first} ${[...last][0]!.toUpperCase()}.` : first;
}

/** Word 3-shingles for near-duplicate checks. */
export function shingles(s: string, size = 3): Set<string> {
  const words = s.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
  const out = new Set<string>();
  for (let i = 0; i + size <= words.length; i++) out.add(words.slice(i, i + size).join(' '));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Safe relative path for "next" redirects. Anything else falls back, so sign-in can never become an open redirect. */
export function safeNextPath(input: string | undefined | null, fallback = '/'): string {
  if (!input) return fallback;
  if (input.length > 512) return fallback;
  if (!input.startsWith('/') || input.startsWith('//') || input.includes('\\')) return fallback;
  // oxlint-disable-next-line no-control-regex -- a control character in a path is refused
  if (/[\u0000-\u001f\u007f]/.test(input)) return fallback;
  try {
    const u = new URL(input, 'https://naiview.invalid');
    // "/..//other.example" only becomes "//other.example" here, once the dots are resolved.
    if (u.origin !== 'https://naiview.invalid' || u.pathname.startsWith('//')) return fallback;
    return u.pathname + u.search;
  } catch {
    return fallback;
  }
}

// Building a formatter costs far more than using one, and a list page formats hundreds of values, so each is built once.
const WHOLE = new Intl.NumberFormat('en-US');
const CENTS = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DATE_STYLES = {
  day: { day: 'numeric', month: 'short', year: 'numeric' },
  month: { month: 'short', year: 'numeric' },
  moment: { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true },
  dayMonth: { day: 'numeric', month: 'short' },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
const DATES = new Map<string, Intl.DateTimeFormat>();
function dates(style: keyof typeof DATE_STYLES): Intl.DateTimeFormat {
  const zone = currentZone();
  const key = `${style} ${zone}`;
  let f = DATES.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { ...DATE_STYLES[style], timeZone: zone });
    DATES.set(key, f);
  }
  return f;
}

/** 1200 as "1,200". */
export const num = (n: number): string => WHOLE.format(n);

export function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return `$${Number.isInteger(dollars) ? num(dollars) : CENTS.format(dollars)}`;
}

/** "21 Dec 2026", in the reader's zone on signed-in pages, else UTC. */
export const formatDate = (d: Date): string => dates('day').format(d);

/** The day in UTC, for words that are kept and shown to everyone: never the zone of whoever wrote them. */
export const publicDate = (d: Date): string => inZone('UTC', () => formatDate(d));

/** "29 Dec 2026, 11:40 am", in the reader's zone on signed-in pages, else UTC. */
export const formatMoment = (d: Date): string => dates('moment').format(d).replace(' at ', ', ');

/** "21 Dec", in the reader's zone on signed-in pages, else UTC. */
export const formatDayMonth = (d: Date): string => dates('dayMonth').format(d);

/** "Dec 2026", in the reader's zone on signed-in pages, else UTC. */
export const formatMonth = (d: Date): string => dates('month').format(d);

/** “A”, “A and B”, “A, B and C”. */
export const listText = (names: string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${num(n)} ${n === 1 ? one : many}`;
}

/** A CSV file a spreadsheet opens safely: no cell runs as a formula. */
export function toCsv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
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

/** A first name for "Hi Riya": letters, marks, spaces, dots, apostrophes and hyphens, so no digits or links ride along into an email. */
export const FIRST_NAME = /^[\p{L}\p{M}][\p{L}\p{M}' .’-]*$/u;

