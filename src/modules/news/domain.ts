/** NaiView news (M01, M03): the monthly newsletter and the transparency report every six months. Pure, no I/O. */
import type { FieldError } from '../../platform/forms';
import { num, tidyText } from '../../platform/text';
import { isSitePath } from '../../views/email/kit';

export type IssueKind = 'newsletter' | 'report';
export type IssueStatus = 'waiting' | 'approved' | 'withdrawn';

export const NEWS = {
  /** Readers queued per issue each time the outbox runs, every 5 minutes: 3,000 an hour, the pace of policy notices. */
  batch: 250,
  perHour: 3000,
  maxItems: 5,
  itemChars: 140,
  /** The lead is also the inbox preview, which shows about this much. */
  leadChars: 110,
  pathChars: 200,
  /** Who got which issue, kept long enough that an email the outbox retries never goes twice. */
  keepSendsDays: 30,
  /** Closed half-years the desk offers. Legal requests are deleted after 3 years, so older counts would come out short. */
  periodsBack: 4,
} as const;

export const TRANSPARENCY_PATH = '/trust/transparency';
export const reportPath = (period: string): string => `${TRANSPARENCY_PATH}/${period}`;

/** Months and half-years start at midnight in India, where the reports are filed. */
const IST_MS = 5.5 * 3_600_000;
const istStart = (year: number, month0: number): Date => new Date(Date.UTC(year, month0, 1) - IST_MS);

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** "December 2026" for 2026-12. */
export const monthLabel = (ym: string): string => MONTH.format(new Date(`${ym}-01T00:00:00Z`));

/** Last month, this month and next: an issue can be a little late, or written ahead. */
export function issueMonths(now: Date): string[] {
  const t = new Date(now.getTime() + IST_MS);
  return [-1, 0, 1].map((d) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + d, 1)).toISOString().slice(0, 7));
}

export interface Period {
  id: string;
  label: string;
  from: Date;
  /** The first moment that no longer counts. */
  to: Date;
}

const PERIOD_ID = /^(20[2-9][0-9])-h([12])$/;

/** One half-year: 2026-h2 is July to December 2026. */
export function periodById(id: string): Period | null {
  const m = PERIOD_ID.exec(id);
  if (!m) return null;
  const year = Number(m[1]);
  const second = m[2] === '2';
  return { id, label: second ? `July to December ${year}` : `January to June ${year}`, from: istStart(year, second ? 6 : 0), to: istStart(year, second ? 12 : 6) };
}

/** The half-years that have ended, newest first. */
export function closedPeriods(now: Date): Period[] {
  const t = new Date(now.getTime() + IST_MS);
  const current = t.getUTCFullYear() * 2 + (t.getUTCMonth() < 6 ? 0 : 1);
  const out: Period[] = [];
  for (let back = 1; back <= NEWS.periodsBack; back++) {
    const h = current - back;
    const p = periodById(`${Math.floor(h / 2)}-h${(h % 2) + 1}`);
    if (p) out.push(p);
  }
  return out;
}

/** A report's counts, frozen when a second person approves it. Nothing in it points to a person. */
export interface ReportNumbers {
  /** Reviews a person decided in the half-year. */
  checked: number;
  /** Reviews whose last decision in the half-year refused them or took them down. */
  removed: number;
  /** Removed because a real customer didn't write them. */
  fake: number;
  /** Court orders, government notices and police requests received. */
  orders: number;
  /** Removed reviews by reason code, most first. */
  reasons: [string, number][];
  /** Every legal request received, by kind. */
  requests: [string, number][];
}

/** A count this small could point someone involved to the one case it is, so reports never print it. */
const SMALL = 5;
export const smallCount = (n: number): string => (n > 0 && n < SMALL ? `Fewer than ${SMALL}` : num(n));

/** A report's table with its small rows added up in one, so it doesn't say which kind had them. */
export function foldSmall(rows: [string, number][]): [string, number][] {
  const small = rows.filter(([, n]) => n < SMALL).reduce((a, [, n]) => a + n, 0);
  const big = rows.filter(([, n]) => n >= SMALL);
  return small ? [...big, [`Other, fewer than ${SMALL} each`, small]] : big;
}

export interface IssueForm {
  month: string;
  lead: string;
  items: string;
  path: string;
}

export interface Issue {
  month: string;
  lead: string;
  items: string[];
  path: string;
}

type Checked = { ok: true; value: Issue } | { ok: false; errors: FieldError[] };

const oneLine = (s: string) => tidyText(s).replace(/\s+/g, ' ');

export function checkIssue(f: IssueForm, now: Date): Checked {
  const errors: FieldError[] = [];
  if (!issueMonths(now).includes(f.month)) errors.push({ field: 'month', message: 'Choose the month this issue is for.' });
  const lead = oneLine(f.lead);
  if (!lead) errors.push({ field: 'lead', message: 'Write the lead line.' });
  else if ([...lead].length > NEWS.leadChars) errors.push({ field: 'lead', message: `Keep it to ${NEWS.leadChars} characters, so the inbox preview shows all of it.` });
  const items = f.items.split('\n').map(oneLine).filter(Boolean);
  if (!items.length) errors.push({ field: 'items', message: 'Add at least one item, one on each line.' });
  else if (items.length > NEWS.maxItems) errors.push({ field: 'items', message: `Keep it to ${NEWS.maxItems} items.` });
  else if (items.some((l) => [...l].length > NEWS.itemChars)) errors.push({ field: 'items', message: `Keep each item to ${NEWS.itemChars} characters.` });
  const path = f.path.trim();
  // As a browser opens it: /./go/ is /go/. A % in the address could spell the same thing another way.
  const site = isSitePath(path) && !path.split(/[?#]/)[0]!.includes('%');
  const page = site ? new URL(path, 'https://naiview.com').pathname : '';
  if (!path) errors.push({ field: 'path', message: 'Enter the page Read more opens.' });
  else if (!site || path.length > NEWS.pathChars) errors.push({ field: 'path', message: 'Use a NaiView page: start with /, like /trust/how-we-check, with no spaces.' });
  // A tracked website link would count clicks for one business from an email to every reader.
  else if (/^\/+go\//i.test(page)) errors.push({ field: 'path', message: 'Link to a NaiView page, not to a business’s website.' });
  return errors.length ? { ok: false, errors } : { ok: true, value: { month: f.month, lead, items, path } };
}

/** What an issue is, in one line, for the desk and Approvals. A newsletter has a month; a report has a half-year. */
export function issueWhat(i: { month: string | null; period: string | null }): string {
  return i.month ? `NaiView in ${monthLabel(i.month)}` : `The transparency report for ${periodById(i.period ?? '')?.label ?? 'a half-year'}`;
}
