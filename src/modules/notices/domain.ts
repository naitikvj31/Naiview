/** Rules for announcing a change to the terms, the privacy notice or the subprocessors. Pure, no I/O. */
import type { FieldError } from '../../platform/forms';
import { tidyText } from '../../platform/text';

export type NoticeKind = 'terms' | 'privacy' | 'subprocessor';
export type PolicyDoc = Exclude<NoticeKind, 'subprocessor'>;

export const NOTICE = {
  /** Days of notice, counted from the day a second person approves. */
  leadDays: 30,
  /** The latest date allowed, so a typo can't announce a change for 2207. */
  maxDays: 366,
  maxChanges: 5,
  changeChars: 200,
  /** People queued per announcement each time the outbox runs, every 5 minutes: 3,000 an hour. */
  batch: 250,
  perHour: 3000,
  /** An address nobody confirmed is deleted after this. */
  confirmDays: 3,
  /** Sign-ups from one connection in an hour, and links sent to one address in a day. */
  perIpHour: 5,
  perAddressDay: 3,
} as const;

export const DOC_NAME: Record<PolicyDoc, string> = { terms: 'terms of use', privacy: 'privacy notice' };
export const DOC_PATH: Record<PolicyDoc, string> = { terms: '/terms', privacy: '/privacy' };
export const SUBPROCESSORS_PATH = '/trust/subprocessors';

/** Who handles personal data for NaiView today, from the services the code and the backup job use. */
export const CURRENT_SUBPROCESSORS = [
  {
    company: 'Cloudflare',
    purpose: 'Runs the site and stores its files, blocks attacks, and checks a visitor is a person when sign-in is flooded',
    data: 'Every page request, with its IP address and browser details. Proof files and backups, encrypted',
    region: 'Worldwide, nearest the visitor',
  },
  { company: 'Amazon Web Services (Amazon SES)', purpose: 'Sends our emails', data: 'Email addresses and what each email says', region: 'India' },
  { company: 'GitHub (GitHub Actions)', purpose: 'Runs the nightly backup', data: 'A copy of the database while the backup runs. It’s encrypted before it’s stored', region: 'Mostly the United States' },
] as const;

const DAY = 86_400_000;

/** Notice dates are calendar days, the same everywhere, so they are kept and compared as UTC days like 2027-01-20. */
export const utcDay = (at: Date): string => at.toISOString().slice(0, 10);
const addDays = (ymd: string, n: number): string => utcDay(new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY));

/** The first day a change approved at `now` may take effect. */
export const earliestDay = (now: Date): string => addDays(utcDay(now), NOTICE.leadDays);

const LABEL = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "20 Jan 2027". */
export const dayLabel = (ymd: string): string => LABEL.format(new Date(`${ymd}T00:00:00Z`)).replace('Sept', 'Sep');

function realDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return !!m && utcDay(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))) === s;
}

function checkDay(field: string, s: string, now: Date, errors: FieldError[]): void {
  if (!realDay(s)) errors.push({ field, message: 'Enter the date it takes effect.' });
  else if (s < earliestDay(now)) errors.push({ field, message: `Pick ${dayLabel(earliestDay(now))} or later, so everyone gets 30 days’ notice.` });
  else if (s > addDays(utcDay(now), NOTICE.maxDays)) errors.push({ field, message: 'Pick a date within a year.' });
}

export interface PolicyForm {
  doc: string;
  changes: string;
  date: string;
}

export interface SubprocessorForm {
  company: string;
  purpose: string;
  data: string;
  region: string;
  date: string;
}

export type Announce =
  | { kind: PolicyDoc; changes: string[]; effectiveOn: string }
  | { kind: 'subprocessor'; company: string; purpose: string; data: string; region: string; effectiveOn: string };

type Checked = { ok: true; value: Announce } | { ok: false; errors: FieldError[] };

export function checkPolicy(f: PolicyForm, now: Date): Checked {
  const errors: FieldError[] = [];
  if (f.doc !== 'terms' && f.doc !== 'privacy') errors.push({ field: 'doc', message: 'Choose the terms of use or the privacy notice.' });
  const lines = f.changes.split('\n').map((l) => tidyText(l).replace(/\s+/g, ' ')).filter(Boolean);
  if (!lines.length) errors.push({ field: 'changes', message: 'Say what changes, one change on each line.' });
  else if (lines.length > NOTICE.maxChanges) errors.push({ field: 'changes', message: `Keep it to ${NOTICE.maxChanges} lines. The page itself has the detail.` });
  else if (lines.some((l) => [...l].length > NOTICE.changeChars)) errors.push({ field: 'changes', message: `Keep each line under ${NOTICE.changeChars} characters.` });
  checkDay('policy_date', f.date, now, errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { kind: f.doc as PolicyDoc, changes: lines, effectiveOn: f.date } };
}

const SUB_FIELDS = [
  ['company', 80, 'Enter the company’s name.'],
  ['purpose', 160, 'Say what it will do for NaiView.'],
  ['data', 200, 'Say which personal data it will see.'],
  ['region', 80, 'Say where it will handle the data.'],
] as const;

export function checkSubprocessor(f: SubprocessorForm, now: Date): Checked {
  const errors: FieldError[] = [];
  const v = { company: '', purpose: '', data: '', region: '' };
  for (const [field, max, missing] of SUB_FIELDS) {
    const s = tidyText(f[field]).replace(/\s+/g, ' ');
    if (!s) errors.push({ field, message: missing });
    else if ([...s].length > max) errors.push({ field, message: `Keep it under ${max} characters.` });
    v[field] = s;
  }
  checkDay('sub_date', f.date, now, errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { kind: 'subprocessor', ...v, effectiveOn: f.date } };
}

/** What the change is, in one line, for the desk and the Approvals page. */
export function noticeWhat(a: { kind: NoticeKind; company: string | null; effectiveOn: string }): string {
  const on = dayLabel(a.effectiveOn);
  return a.kind === 'subprocessor' ? `${a.company} becomes a subprocessor on ${on}` : `Changes to the ${DOC_NAME[a.kind]} on ${on}`;
}
