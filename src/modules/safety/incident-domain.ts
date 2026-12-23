/** Security incidents (X06): severity, the clocks an incident starts, and form checks. */
import type { FieldError } from '../../platform/forms';
import { charCount, formatMoment, listText, tidyText } from '../../platform/text';
import { inZone, readLocal } from '../../platform/zone';

export type Severity = 'sev1' | 'sev2' | 'sev3' | 'sev4';
export const SEVERITIES: [Severity, string, string][] = [
  ['sev1', 'SEV1', 'Data breach, site down or a live mass fake-review attack. Start within 15 minutes.'],
  ['sev2', 'SEV2', 'One feature down or suspicious admin activity. Start within 1 hour.'],
  ['sev3', 'SEV3', 'Slow pages or one account taken over. Start the same working day.'],
  ['sev4', 'SEV4', 'A small bug with a security angle. Fix it in the next sprint.'],
];
const isSeverity = (v: string): v is Severity => SEVERITIES.some(([k]) => k === v);
export const sevName = (s: Severity): string => SEVERITIES.find(([k]) => k === s)![1];
/** These two get a blameless review within 5 days. */
export const needsReview = (s: Severity): boolean => s === 'sev1' || s === 'sev2';

export type IncidentState = 'open' | 'contained' | 'closed';
export const STATE_NAME: Record<IncidentState, string> = { open: 'Open', contained: 'Contained', closed: 'Closed' };

/** Was personal data breached? It decides which clocks run. */
export type Breach = 'unknown' | 'no' | 'yes';
export const BREACH: [Breach, string][] = [
  ['unknown', 'Not known yet'],
  ['no', 'No'],
  ['yes', 'Yes'],
];
const isBreach = (v: string): v is Breach => BREACH.some(([k]) => k === v);

export type Party = 'certin' | 'board' | 'people' | 'eu' | 'businesses';
export const PARTY_NAME: Record<Party, string> = {
  certin: 'CERT-In',
  board: 'Data Protection Board',
  people: 'Affected people',
  eu: 'EU or UK regulator',
  businesses: 'Businesses',
};
const PARTIES = Object.keys(PARTY_NAME) as Party[];
const isParty = (v: string): v is Party => (PARTIES as string[]).includes(v);

export interface Told {
  how: 'told' | 'skipped';
  at: string;
  note: string;
  by: string;
}

export const INCIDENT = {
  titleMin: 10,
  titleMax: 80,
  summaryMin: 20,
  summaryMax: 1000,
  impactMax: 600,
  stepMin: 3,
  stepMax: 80,
  detailMax: 400,
  noteMin: 10,
  noteMax: 300,
  reviewMin: 40,
  reviewMax: 3000,
  /** CERT-In directions of April 2022: within 6 hours of noticing. */
  certInHours: 6,
  /** DPDP Rules and GDPR: a full report within 72 hours of learning of a personal data breach (approx.; confirm with a lawyer). */
  breachHours: 72,
  reviewDays: 5,
  backdateDays: 7,
  /** Closed incidents are deleted after this. They hold no member data, only what the team wrote. */
  keepDays: 3 * 365,
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export interface SecurityIncident {
  id: string;
  number: number;
  title: string;
  summary: string;
  impact: string;
  severity: Severity;
  state: IncidentState;
  breach: Breach;
  noticedAt: Date;
  breachAt: Date | null;
  told: Partial<Record<Party, Told>>;
  leadId: string;
  commsId: string | null;
  scribeId: string | null;
  containedAt: Date | null;
  closedAt: Date | null;
  review: string | null;
  createdAt: Date;
}

export const incidentRef = (n: number): string => `INC-${String(n).padStart(4, '0')}`;

const certInDue = (x: Pick<SecurityIncident, 'noticedAt'>): Date => new Date(x.noticedAt.getTime() + INCIDENT.certInHours * HOUR);
export const reviewDue = (x: Pick<SecurityIncident, 'containedAt'>): Date | null => (x.containedAt ? new Date(x.containedAt.getTime() + INCIDENT.reviewDays * DAY) : null);

type Tone = 'ok' | 'warn' | 'bad' | 'neutral';
export interface Clock {
  party: Party;
  /** When it is due, in words. */
  due: string;
  status: string;
  tone: Tone;
  /** When and how it was settled. */
  note: string;
  /** Must be settled before the incident can close. */
  pending: boolean;
}

const hoursText = (ms: number): string => {
  const m = Math.max(1, Math.round(ms / MIN));
  return m < 60 ? `${m} min` : m < 100 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / (24 * 60))} days`;
};

const BREACH_ONLY = 'Only if personal data was breached';

/** Every party, what it is owed and where it stands. Personal-data clocks run only once a breach is found. */
export function clocksOf(x: SecurityIncident, now: Date): Clock[] {
  const row = (party: Party, due: string, dueAt: Date | null, open: Omit<Clock, 'party' | 'due' | 'note'>): Clock => {
    const t = x.told[party];
    if (!t) return { party, due, note: '', ...open };
    if (t.how === 'skipped') return { party, due, status: 'Not needed', tone: 'neutral', note: t.note, pending: false };
    const at = new Date(t.at);
    const late = dueAt && at.getTime() > dueAt.getTime() ? at.getTime() - dueAt.getTime() : 0;
    return { party, due, status: late ? `Told ${hoursText(late)} late` : 'Told', tone: late ? 'warn' : 'ok', note: `${formatMoment(at)}: ${t.note}`, pending: false };
  };
  const timed = (party: Party, dueAt: Date, rule: string): Clock => {
    const left = dueAt.getTime() - now.getTime();
    return row(party, `${rule}: ${formatMoment(dueAt)}`, dueAt, left < 0 ? { status: `Late by ${hoursText(-left)}`, tone: 'bad', pending: true } : { status: `${hoursText(left)} left`, tone: 'warn', pending: true });
  };
  const breachDue = x.breachAt ? new Date(x.breachAt.getTime() + INCIDENT.breachHours * HOUR) : null;
  const breachRow = (party: Party, rule: string, timedRule: boolean): Clock => {
    if (x.breach === 'no') return row(party, BREACH_ONLY, null, { status: 'No breach found', tone: 'ok', pending: false });
    if (x.breach === 'unknown') return row(party, BREACH_ONLY, null, { status: 'Breach not decided', tone: 'warn', pending: true });
    if (timedRule && breachDue) return timed(party, breachDue, rule);
    return row(party, rule, null, { status: 'Not told yet', tone: 'warn', pending: true });
  };
  return [
    timed('certin', certInDue(x), `${INCIDENT.certInHours} hours after noticing`),
    breachRow('board', `Without delay; full report within ${INCIDENT.breachHours} hours`, true),
    breachRow('people', 'Without delay', false),
    breachRow('eu', `Within ${INCIDENT.breachHours} hours, if EU or UK residents were hit`, true),
    row('businesses', 'A status page note, if they noticed', null, { status: 'Not told', tone: 'neutral', pending: false }),
  ];
}

/** Null when it can close. Otherwise what to do first: answer the breach question, then settle every legal clock. */
export function closeBlock(x: SecurityIncident, now: Date): string | null {
  const open = clocksOf(x, now).filter((c) => c.pending);
  if (!open.length) return null;
  return x.breach === 'unknown' ? 'Decide if personal data was breached first.' : `Record ${listText(open.map((c) => PARTY_NAME[c.party]))} first: told, or not needed.`;
}

/** Parties the notice form offers: not yet settled, and for breach parties only once a breach is found. */
export const openParties = (x: SecurityIncident): Party[] =>
  PARTIES.filter((p) => !x.told[p] && (p === 'certin' || p === 'businesses' || x.breach === 'yes'));

// ---- Forms --------------------------------------------------------------------------------------------

type Checked<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };

function text(field: string, v: string, min: number, max: number, what: string, errors: FieldError[]): string {
  const t = tidyText(v);
  const n = charCount(t);
  if (n < min) errors.push({ field, message: n === 0 ? `Write ${what}.` : `Write at least ${min} characters.` });
  else if (n > max) errors.push({ field, message: `Keep it under ${max + 1} characters.` });
  return t;
}

/** Blank means now; never in the future, and at most 7 days back. */
function when(field: string, v: string, now: Date, zone: string, errors: FieldError[]): Date {
  if (!v.trim()) return now;
  const at = readLocal(v, zone);
  if (!at) errors.push({ field, message: 'Enter a date and time.' });
  else if (at.getTime() > now.getTime()) errors.push({ field, message: 'It can’t be in the future.' });
  else if (now.getTime() - at.getTime() > INCIDENT.backdateDays * DAY) errors.push({ field, message: `Go back ${INCIDENT.backdateDays} days at most.` });
  else return at;
  return now;
}

export interface OpenForm {
  title: string;
  severity: string;
  noticed: string;
  summary: string;
  breach: string;
}

export function checkOpen(f: OpenForm, now: Date, zone: string): Checked<{ title: string; severity: Severity; noticedAt: Date; summary: string; breach: Breach }> {
  const errors: FieldError[] = [];
  const title = text('title', f.title, INCIDENT.titleMin, INCIDENT.titleMax, 'a short name', errors);
  if (!isSeverity(f.severity)) errors.push({ field: 'severity', message: 'Choose a severity.' });
  const noticedAt = when('noticed', f.noticed, now, zone, errors);
  const summary = text('summary', f.summary, INCIDENT.summaryMin, INCIDENT.summaryMax, 'what happened', errors);
  if (!isBreach(f.breach)) errors.push({ field: 'breach', message: 'Choose one.' });
  return errors.length ? { ok: false, errors } : { ok: true, value: { title, severity: f.severity as Severity, noticedAt, summary, breach: f.breach as Breach } };
}

export interface StepForm {
  at: string;
  step: string;
  detail: string;
}

export function checkStep(f: StepForm, now: Date, zone: string): Checked<{ at: Date; step: string; detail: string }> {
  const errors: FieldError[] = [];
  const at = when('at', f.at, now, zone, errors);
  const step = text('step', f.step, INCIDENT.stepMin, INCIDENT.stepMax, 'what happened', errors);
  const detail = text('detail', f.detail, 0, INCIDENT.detailMax, '', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { at, step, detail } };
}

export interface AssessForm {
  severity: string;
  breach: string;
  impact: string;
}

export function checkAssess(f: AssessForm): Checked<{ severity: Severity; breach: Breach; impact: string }> {
  const errors: FieldError[] = [];
  if (!isSeverity(f.severity)) errors.push({ field: 'severity', message: 'Choose a severity.' });
  if (!isBreach(f.breach)) errors.push({ field: 'breach', message: 'Choose one.' });
  const impact = text('impact', f.impact, 0, INCIDENT.impactMax, '', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { severity: f.severity as Severity, breach: f.breach as Breach, impact } };
}

export interface NoticeForm {
  party: string;
  how: string;
  at: string;
  note: string;
}

export function checkNotice(f: NoticeForm, open: Party[], now: Date, zone: string): Checked<{ party: Party; how: 'told' | 'skipped'; at: Date; note: string }> {
  const errors: FieldError[] = [];
  if (!isParty(f.party) || !open.includes(f.party)) errors.push({ field: 'party', message: 'Choose who.' });
  if (f.how !== 'told' && f.how !== 'skipped') errors.push({ field: 'how', message: 'Choose one.' });
  const at = when('notice-at', f.at, now, zone, errors);
  const note = text('note', f.note, INCIDENT.noteMin, INCIDENT.noteMax, f.how === 'skipped' ? 'why it isn’t needed' : 'how you told them', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { party: f.party as Party, how: f.how as 'told' | 'skipped', at, note } };
}

/** SEV1 and SEV2 can't close without one; for the others it is optional, but a short one is no review. */
export function checkReview(v: string, severity: Severity): Checked<string> {
  if (!tidyText(v) && !needsReview(severity)) return { ok: true, value: '' };
  const errors: FieldError[] = [];
  const t = text('review', v, INCIDENT.reviewMin, INCIDENT.reviewMax, 'the review', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: t };
}

export interface Step {
  at: Date;
  step: string;
  detail: string;
}

/** Plain text for CERT-In's reporting format, in India time since CERT-In reads it there. */
export function certInDraft(x: SecurityIncident, steps: Step[], lead: string): string {
  return inZone('Asia/Kolkata', () => {
    const lines = [
      `Organisation: NaiView (naiview.com)`,
      `Our reference: ${incidentRef(x.number)}`,
      `Incident: ${x.title}`,
      `Noticed: ${formatMoment(x.noticedAt)} IST`,
      `Severity: ${sevName(x.severity)}. State: ${STATE_NAME[x.state]}${x.containedAt ? ` since ${formatMoment(x.containedAt)} IST` : ''}`,
      `Personal data breached: ${BREACH.find(([k]) => k === x.breach)![1]}`,
      '',
      `What happened: ${x.summary}`,
    ];
    if (x.impact) lines.push('', `Impact: ${x.impact}`);
    if (steps.length) lines.push('', 'Timeline (IST):', ...steps.map((s) => `- ${formatMoment(s.at)}: ${s.step}${s.detail ? `. ${s.detail}` : ''}`));
    lines.push('', `Contact: ${lead}, security@naiview.com`);
    return lines.join('\n');
  });
}
