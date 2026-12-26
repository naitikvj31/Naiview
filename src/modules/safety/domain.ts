/** “Is this really NaiView?” (section 63, screen Y06): pure rules, no database. */
import type { FieldError } from '../../platform/forms';
import type { StaffRole } from '../staff';
import { charCount, normalizeEmail, num, tidyText } from '../../platform/text';
import { addWorkingDays } from '../../platform/zone';

/** Our own domain: every real NaiView link and email address is on it. */
export const DOMAIN = 'naiview.com';

export const SCAM = { reportMin: 20, reportMax: 1000, checksPerHour: 30, reportsPerHour: 5, keepDays: 365, answerWorkingDays: 1, acksPerAddressPerDay: 3 };

/** The addresses NaiView sends from, and what each sends (docs/EMAIL.md). */
const SENDERS: Record<string, string> = {
  'account@naiview.com': 'sign-in codes and account emails',
  'security@naiview.com': 'security notices',
  'trust@naiview.com': 'review decisions and replies to reports',
  'invites@invite.naiview.com': 'review invites, as “NaiView for” the business that asked',
  'hello@naiview.com': 'news for businesses',
  'team@naiview.com': 'business team emails',
  'billing@naiview.com': 'billing emails',
  'support@naiview.com': 'replies to help requests',
  'grievance@naiview.com': 'replies to legal complaints',
};

/** What a scammer asks for. Any of them means it’s a scam, whoever sent it. */
export const ASKS: [string, string][] = [
  ['remove', 'Pay to remove or hide a review'],
  ['stars', 'Pay for more stars, a better rank or a badge'],
  ['code', 'Share a password or a code we sent you'],
  ['app', 'Install an app or share your screen'],
  ['pay', 'Pay a person by UPI, a gift card or crypto'],
];

export type Pasted = { kind: 'email'; email: string; host: string } | { kind: 'link'; host: string; https: boolean } | { kind: 'phone' } | { kind: 'unclear' };

export function readPasted(raw: string): Pasted {
  const s = raw.trim().slice(0, 500);
  if (!s) return { kind: 'unclear' };
  const bare = s.replace(/^mailto:/i, '');
  if (/^[^\s/@]+@[^\s/@]+$/.test(bare)) {
    const email = normalizeEmail(bare);
    return email ? { kind: 'email', email, host: email.split('@')[1]! } : { kind: 'unclear' };
  }
  const digits = s.replace(/\D/g, '');
  // Only digits and separators: a phone number, or nothing we can read. A bare 12345 would otherwise parse as an IP address.
  if (/^[+\d\s().-]+$/.test(s) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return digits.length >= 7 && digits.length <= 15 ? { kind: 'phone' } : { kind: 'unclear' };
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return { kind: 'unclear' };
    return { kind: 'link', host: url.hostname.replace(/\.$/, ''), https: url.protocol === 'https:' && /^https:\/\//i.test(s) };
  } catch {
    return { kind: 'unclear' };
  }
}

/** Optimal string alignment distance: a swap of two letters counts as one change. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

/** Ours, a lookalike (our name inside it, or close in spelling, or look-alike letters), or someone else’s. */
export function judgeHost(host: string, domain: string): 'ours' | 'lookalike' | 'other' {
  const h = host.toLowerCase();
  if (h === domain || h.endsWith(`.${domain}`)) return 'ours';
  const name = domain.split('.')[0]!;
  if (h.split('.').some((l) => l.startsWith('xn--'))) return 'lookalike';
  if (h.replace(/[^a-z0-9]/g, '').includes(name)) return 'lookalike';
  const labels = h.split('.').slice(0, -1);
  const words = [...labels, ...labels.flatMap((l) => l.split('-')), ...labels.map((l) => l.replace(/-/g, ''))];
  return words.some((w) => w.length >= name.length - 2 && distance(w, name) <= 2) ? 'lookalike' : 'other';
}

export type Verdict =
  | { kind: 'staff' }
  | { kind: 'sender'; address: string; what: string }
  | { kind: 'ours-unknown'; address: string }
  | { kind: 'lookalike'; host: string }
  | { kind: 'ours-link'; https: boolean }
  | { kind: 'other'; host: string }
  | { kind: 'phone' }
  | { kind: 'unclear' };

/** Everything but a staff address, which needs the staff list. */
export function verdictOf(p: Pasted, domain: string): Verdict | { kind: 'ask-staff'; email: string } {
  if (p.kind === 'phone' || p.kind === 'unclear') return p;
  const judged = judgeHost(p.host, domain);
  if (judged === 'lookalike') return { kind: 'lookalike', host: p.host };
  if (judged === 'other') return { kind: 'other', host: p.host };
  if (p.kind === 'link') return { kind: 'ours-link', https: p.https };
  return SENDERS[p.email] ? { kind: 'sender', address: p.email, what: SENDERS[p.email]! } : { kind: 'ask-staff', email: p.email };
}

export interface ReportForm {
  text: string;
  email: string;
  asked: string[];
}

export function checkReport(f: ReportForm): { ok: true; text: string; email: string | null; asked: string[] } | { ok: false; errors: { field: string; message: string }[] } {
  const errors: { field: string; message: string }[] = [];
  const text = tidyText(f.text);
  const n = charCount(text);
  if (n < SCAM.reportMin || n > SCAM.reportMax) errors.push({ field: 'text', message: `Tell us what happened in ${SCAM.reportMin} to ${SCAM.reportMax.toLocaleString('en-IN')} characters, with the sender and what they asked for.` });
  const email = f.email.trim() ? normalizeEmail(f.email) : null;
  if (f.email.trim() && !email) errors.push({ field: 'email', message: 'Enter an email address like you@company.com, or leave it empty.' });
  const asked = ASKS.map(([k]) => k).filter((k) => f.asked.includes(k));
  return errors.length ? { ok: false, errors } : { ok: true, text, email, asked };
}

export const reportNumber = (n: number) => `SC-${n}`;

/** When a reporter who left an email hears back: the next working day. */
export const answerBy = (at: Date) => addWorkingDays(at, SCAM.answerWorkingDays);

// ---- Grievance Officer -------------------------------------------------------------------------------

export const GRIEVANCE = { bodyMin: 30, bodyMax: 2000, decisionMin: 20, decisionMax: 1000, days: 15, remindDaysBefore: 2, perHour: 3, perAddressPerDay: 3, keepDays: 365 };

/** The Grievance Officer: who decides grievances and hears the 36-hour orders. At launch the founder, as a trust lead. */
export const GRIEVANCE_DESK: readonly StaffRole[] = ['trust_lead'];

export const GRIEVANCE_TOPICS = [
  ['content', 'A review, reply or other content on NaiView'],
  ['data', 'How NaiView handles my personal data'],
  ['account', 'My account or a decision about it'],
  ['other', 'Something else'],
] as const;
type GrievanceTopic = (typeof GRIEVANCE_TOPICS)[number][0];

export interface GrievanceForm {
  topic: string;
  link: string;
  body: string;
  name: string;
  email: string;
}

export interface Grievance {
  topic: GrievanceTopic;
  link: string;
  body: string;
  name: string;
  email: string;
}

export function checkGrievance(f: GrievanceForm): { ok: true; value: Grievance } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const topic = GRIEVANCE_TOPICS.find(([k]) => k === f.topic)?.[0];
  if (!topic) errors.push({ field: 'topic', message: 'Choose what it is about.' });
  const link = tidyText(f.link).replace(/\s+/g, '');
  if (charCount(link) > 300) errors.push({ field: 'link', message: 'Use up to 300 characters.' });
  const body = tidyText(f.body);
  const n = charCount(body);
  if (n < GRIEVANCE.bodyMin || n > GRIEVANCE.bodyMax) errors.push({ field: 'body', message: `Use ${GRIEVANCE.bodyMin} to ${num(GRIEVANCE.bodyMax)} characters.` });
  const name = tidyText(f.name).replace(/\s+/g, ' ');
  if (charCount(name) < 2 || charCount(name) > 80) errors.push({ field: 'name', message: 'Use 2 to 80 characters.' });
  const email = normalizeEmail(f.email);
  if (!email) errors.push({ field: 'email', message: 'Enter an email address like name@example.com.' });
  if (errors.length || !topic || !email) return { ok: false, errors };
  return { ok: true, value: { topic, link, body, name, email } };
}

/** What a grievance is about, as the email and the desk say it. */
export const topicLabel = (t: string): string => GRIEVANCE_TOPICS.find(([k]) => k === t)?.[1] ?? 'Something else';
