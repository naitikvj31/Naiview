/** Security reports from the trust center (J10): pure rules, no database. */
import type { FieldError } from '../../platform/forms';
import { charCount, normalizeEmail, num, tidyText } from '../../platform/text';
import { addWorkingDays } from '../../platform/zone';

/** The first reply comes within 3 working days, as /trust/security says. */
export const SEC_REPORT = {
  titleMin: 5,
  titleMax: 120,
  bodyMin: 30,
  bodyMax: 5000,
  placeMax: 300,
  noteMin: 5,
  noteMax: 500,
  perHour: 3,
  acksPerAddressPerDay: 3,
  answerWorkingDays: 3,
  /** The reporter's email goes this long after closing, so the team can still write about the fix. */
  emailDays: 30,
  keepDays: 365,
};

export const SECURITY_REPORT_PATH = '/trust/security/report';

export interface SecurityReportForm {
  title: string;
  body: string;
  place: string;
  email: string;
}

export interface SecurityReportValues {
  title: string;
  body: string;
  place: string | null;
  email: string | null;
}

export function checkSecurityReport(f: SecurityReportForm): { ok: true; value: SecurityReportValues } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const title = tidyText(f.title).replace(/\s+/g, ' ');
  if (charCount(title) < SEC_REPORT.titleMin || charCount(title) > SEC_REPORT.titleMax) errors.push({ field: 'title', message: `Say what the problem is in ${SEC_REPORT.titleMin} to ${SEC_REPORT.titleMax} characters.` });
  const body = tidyText(f.body);
  if (charCount(body) < SEC_REPORT.bodyMin || charCount(body) > SEC_REPORT.bodyMax) errors.push({ field: 'body', message: `Describe what you found in ${SEC_REPORT.bodyMin} to ${num(SEC_REPORT.bodyMax)} characters, with the steps to see it.` });
  const place = tidyText(f.place).replace(/\s+/g, ' ');
  if (charCount(place) > SEC_REPORT.placeMax) errors.push({ field: 'place', message: `Keep the page or URL under ${SEC_REPORT.placeMax} characters.` });
  const email = f.email.trim() ? normalizeEmail(f.email) : null;
  if (f.email.trim() && !email) errors.push({ field: 'email', message: 'Enter an email address like you@company.com, or leave it empty.' });
  return errors.length ? { ok: false, errors } : { ok: true, value: { title, body, place: place || null, email } };
}

export function checkClose(note: string): { ok: true; note: string } | { ok: false; error: string } {
  const n = tidyText(note);
  return charCount(n) < SEC_REPORT.noteMin || charCount(n) > SEC_REPORT.noteMax
    ? { ok: false, error: `Say what happened in ${SEC_REPORT.noteMin} to ${SEC_REPORT.noteMax} characters: fixed, not a problem, or a duplicate.` }
    : { ok: true, note: n };
}

/** Shown as SEC-0001. */
export const securityRef = (n: number) => `SEC-${String(n).padStart(4, '0')}`;

/** When a reporter who left an email hears back. */
export const securityAnswerBy = (at: Date) => addWorkingDays(at, SEC_REPORT.answerWorkingDays);
