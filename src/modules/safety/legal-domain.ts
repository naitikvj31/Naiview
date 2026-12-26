/**
 * Legal requests (Y07, section 64): court orders, government notices and police requests, with the deadlines of India's
 * IT Rules 2021 and the BNSS. Our lawyers recheck these every quarter; this is a plan, not legal advice.
 */
import type { FieldError } from '../../platform/forms';
import { charCount, tidyText } from '../../platform/text';
import { readLocal } from '../../platform/zone';

export type LegalKind = 'court' | 'gov' | 'police' | 'privacy' | 'intimate' | 'business';
export const LEGAL_KINDS: [LegalKind, string, string][] = [
  ['court', 'Court order', 'Act within 36 hours'],
  ['gov', 'Government notice', 'Act within 36 hours'],
  ['police', 'Police or agency asks for data', 'Answer within 72 hours'],
  ['privacy', 'Complaint about someone’s private details', 'Act within 72 hours'],
  ['intimate', 'Intimate images', 'Remove within 24 hours'],
  ['business', 'Business says a review is false, no court order', 'Reply within 15 days'],
];
const HOURS: Record<LegalKind, number> = { court: 36, gov: 36, police: 72, privacy: 72, intimate: 24, business: 15 * 24 };
const isKind = (v: string): v is LegalKind => LEGAL_KINDS.some(([k]) => k === v);
export const kindName = (k: LegalKind): string => LEGAL_KINDS.find(([x]) => x === k)![1];

export type LegalDecision = 'remove' | 'hide_in' | 'keep' | 'more' | 'share';
export const DECISIONS: [LegalDecision, string][] = [
  ['remove', 'Remove everywhere'],
  ['hide_in', 'Hide in India only'],
  ['keep', 'Keep and reply'],
  ['more', 'Ask for more'],
  ['share', 'Share minimum data'],
];
const isDecision = (v: string): v is LegalDecision => DECISIONS.some(([k]) => k === v);
export const decisionName = (d: LegalDecision): string => DECISIONS.find(([k]) => k === d)![1];

/** Removing, hiding or sharing data needs a second person. Nothing changes until they approve. */
export const needsSecond = (d: LegalDecision): boolean => d === 'remove' || d === 'hide_in' || d === 'share';
/** These come with an order number that is checked with the source before anything is removed or shared. */
export const isOfficial = (k: LegalKind): boolean => k === 'court' || k === 'gov' || k === 'police';

export type LegalStatus = 'open' | 'waiting' | 'answered';
export const STATUS_NAME: Record<LegalStatus, string> = { open: 'Open', waiting: 'Waiting for a second approver', answered: 'Answered' };

export const LEGAL = {
  fromMin: 5,
  fromMax: 160,
  aboutMin: 5,
  aboutMax: 160,
  askMin: 5,
  askMax: 200,
  noteMin: 20,
  noteMax: 500,
  gagMin: 10,
  gagMax: 300,
  maxReviews: 20,
  /** A request can be logged late, but its clock still runs from when it arrived. */
  backdateDays: 30,
  /** Kept for the transparency report and any challenge; the requests hold no member data beyond review numbers. */
  keepDays: 3 * 365,
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const dueOf = (kind: LegalKind, receivedAt: Date): Date => new Date(receivedAt.getTime() + HOURS[kind] * HOUR);
export const legalRef = (n: number): string => `LR-${String(n).padStart(3, '0')}`;

/** Why a decision can't be made on this kind of request, or null. The rules of section 64. */
export function decisionBlock(kind: LegalKind, d: LegalDecision, reviews: number): string | null {
  if (kind === 'business' && (d === 'remove' || d === 'hide_in')) {
    return 'Without a court order we don’t remove a review because a business says it’s false. Choose “Keep and reply”. The business can dispute facts in Removal requests.';
  }
  if (kind === 'gov' && d === 'remove') return 'A notice from India’s government applies in India. Choose “Hide in India only”.';
  if (kind === 'police' && (d === 'remove' || d === 'hide_in')) return 'A police request asks for data, not removal. Choose “Share minimum data” or “Ask for more”.';
  if (d === 'share' && kind !== 'police' && kind !== 'court') return 'Data goes only to police or a court with a valid order.';
  if (d === 'keep' && (kind === 'court' || kind === 'gov')) return 'A court order or government notice must be followed, or challenged by our lawyers. Take it down, or ask for more.';
  if ((d === 'remove' || d === 'hide_in') && reviews === 0) return 'No reviews are linked to this request, so there is nothing to take down. Ask for more, or log it again with the review numbers.';
  return null;
}

// ---- Forms --------------------------------------------------------------------------------------------

type Checked<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };

function text(field: string, v: string, min: number, max: number, what: string, errors: FieldError[]): string {
  const t = tidyText(v);
  const n = charCount(t);
  if (n < min) errors.push({ field, message: n === 0 ? `Write ${what}.` : `Write at least ${min} characters.` });
  else if (n > max) errors.push({ field, message: `Keep it under ${max + 1} characters.` });
  return t;
}

/** Review numbers as people paste them: R-8F2K04XA, or a review link, separated by commas, spaces or lines. */
export function readReviewRefs(v: string): string[] | null {
  const parts = v.split(/[\s,]+/).filter(Boolean);
  const ids: string[] = [];
  for (const p of parts) {
    const m = /(?:^|[#/-])(?:r-)?([0-9a-z]{8})$/i.exec(p.replace(/[).]+$/, ''));
    if (!m) return null;
    const id = m[1]!.toLowerCase();
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

export interface LogForm {
  kind: string;
  from: string;
  about: string;
  ask: string;
  received: string;
  reviews: string;
}

export interface LogValues {
  kind: LegalKind;
  sender: string;
  about: string;
  ask: string;
  receivedAt: Date;
  reviews: string[];
}

export function checkLog(f: LogForm, now: Date, zone: string): Checked<LogValues> {
  const errors: FieldError[] = [];
  if (!isKind(f.kind)) errors.push({ field: 'kind', message: 'Choose what kind of request it is.' });
  const sender = text('from', f.from, LEGAL.fromMin, LEGAL.fromMax, 'who sent it, with any order or notice number', errors);
  const about = text('about', f.about, LEGAL.aboutMin, LEGAL.aboutMax, 'what it is about', errors);
  const ask = text('ask', f.ask, LEGAL.askMin, LEGAL.askMax, 'what they ask for', errors);
  let receivedAt = now;
  if (f.received.trim()) {
    const at = readLocal(f.received, zone);
    if (!at) errors.push({ field: 'received', message: 'Enter a date and time.' });
    else if (at.getTime() > now.getTime()) errors.push({ field: 'received', message: 'It can’t be in the future.' });
    else if (now.getTime() - at.getTime() > LEGAL.backdateDays * DAY) errors.push({ field: 'received', message: `Go back ${LEGAL.backdateDays} days at most.` });
    else receivedAt = at;
  }
  const reviews = readReviewRefs(f.reviews);
  if (!reviews) errors.push({ field: 'reviews', message: 'Use review numbers like R-8F2K04XA, or review links.' });
  else if (reviews.length > LEGAL.maxReviews) errors.push({ field: 'reviews', message: `Link ${LEGAL.maxReviews} reviews at most. Log a second request for the rest.` });
  return errors.length ? { ok: false, errors } : { ok: true, value: { kind: f.kind as LegalKind, sender, about, ask, receivedAt, reviews: reviews! } };
}

export interface DecideForm {
  decision: string;
  source: boolean;
  number: boolean;
  tell: boolean;
  gag: string;
  note: string;
}

export interface DecideValues {
  decision: LegalDecision;
  numberChecked: boolean;
  tell: boolean;
  gag: string;
  note: string;
}

export function checkDecide(f: DecideForm, kind: LegalKind, reviews: number): Checked<DecideValues> {
  const errors: FieldError[] = [];
  if (!f.source) errors.push({ field: 'source', message: 'Confirm where the request came from.' });
  const decision = isDecision(f.decision) ? f.decision : null;
  if (decision && isOfficial(kind) && needsSecond(decision) && !f.number) errors.push({ field: 'number', message: 'Check the order or notice number with the court or department before acting.' });
  if (!decision) errors.push({ field: 'decision', message: 'Choose a decision.' });
  else {
    const block = decisionBlock(kind, decision, reviews);
    if (block) errors.push({ field: 'decision', message: block });
  }
  const gag = f.tell ? '' : text('gag', f.gag, LEGAL.gagMin, LEGAL.gagMax, 'the part of the order that says not to tell them', errors);
  const note = text('note', f.note, LEGAL.noteMin, LEGAL.noteMax, 'a note on why', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { decision: decision!, numberChecked: f.number, tell: f.tell, gag, note } };
}

export interface LiftForm {
  source: boolean;
  note: string;
}

/** Lifting a hide: the order ended or was withdrawn, confirmed the same way the order came in. */
export function checkLift(f: LiftForm): Checked<{ note: string }> {
  const errors: FieldError[] = [];
  if (!f.source) errors.push({ field: 'lift_source', message: 'Confirm through the official channel that the order ended or was withdrawn.' });
  const note = text('lift_note', f.note, LEGAL.noteMin, LEGAL.noteMax, 'a note on why', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { note } };
}

/** Only an approved India-only hide that hid something can be lifted, once. */
export const canLift = (x: { decision: LegalDecision | null; status: LegalStatus; removed: number; liftedAt: Date | null }) =>
  x.decision === 'hide_in' && x.status === 'answered' && x.removed > 0 && !x.liftedAt;

/** The start and name of the quarter a moment falls in, for the transparency report. India time, as the report is filed there. */
export function reportQuarter(now: Date): { from: Date; to: Date; name: string } {
  const ist = new Date(now.getTime() + 5.5 * HOUR);
  const y = ist.getUTCFullYear();
  const q = Math.floor(ist.getUTCMonth() / 3);
  const from = new Date(Date.UTC(y, q * 3, 1) - 5.5 * HOUR);
  const to = new Date(Date.UTC(y, q * 3 + 3, 1) - 5.5 * HOUR);
  return { from, to, name: `Q${q + 1} ${y}` };
}
