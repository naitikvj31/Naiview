/**
 * Legal requests (Y07, section 64): court orders, government notices, police requests and copyright notices, with the
 * deadlines of India's IT Rules 2021, the BNSS and the Copyright Rules 2013 (rule 75). Our lawyers recheck these every
 * quarter; this is a plan, not legal advice.
 */
import type { FieldError } from '../../platform/forms';
import { charCount, formatDate, normalizeEmail, tidyText } from '../../platform/text';
import { inZone, readLocal } from '../../platform/zone';

export type LegalKind = 'court' | 'gov' | 'police' | 'privacy' | 'intimate' | 'business' | 'copyright';
export const LEGAL_KINDS: [LegalKind, string, string][] = [
  ['court', 'Court order', 'Act within 36 hours'],
  ['gov', 'Government notice', 'Act within 36 hours'],
  ['police', 'Police or agency asks for data', 'Answer within 72 hours'],
  ['privacy', 'Complaint about someone’s private details', 'Act within 72 hours'],
  ['intimate', 'Intimate images', 'Remove within 24 hours'],
  ['business', 'Business says a review is false, no court order', 'Reply within 15 days'],
  ['copyright', 'Copyright notice', 'Act within 36 hours'],
];
const HOURS: Record<LegalKind, number> = { court: 36, gov: 36, police: 72, privacy: 72, intimate: 24, business: 15 * 24, copyright: 36 };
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
/** A copyright notice takes down one part of one review, never the whole review. */
const COPY_DECISIONS: [LegalDecision, string][] = [
  ['remove', 'Remove the part it names'],
  ['keep', 'Keep and reply'],
  ['more', 'Ask for more'],
];
export const decisionsFor = (k: LegalKind): [LegalDecision, string][] => (k === 'copyright' ? COPY_DECISIONS : DECISIONS);
export const decisionName = (d: LegalDecision, k?: LegalKind): string => (k ? decisionsFor(k) : DECISIONS).find(([x]) => x === d)?.[1] ?? DECISIONS.find(([x]) => x === d)![1];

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
  /** The summary of a business's claim that the reviewer reads (L02), and what they send back. */
  claimMin: 20,
  claimMax: 1000,
  answerMin: 20,
  answerMax: 2000,
  answerDays: 7,
  /** After a counter-notice, the claimant has this long to tell us about a court case (L04). */
  claimantDays: 14,
  nameMin: 2,
  nameMax: 120,
  wordsMin: 20,
  wordsMax: 2000,
  courtMin: 5,
  courtMax: 200,
  fileMaxBytes: 5 * 1024 * 1024,
  /** Answers and counter-notices one member can send in an hour. */
  formsPerHour: 10,
  /** Evidence files and the claimant's email go this long after the case ends. */
  contactDays: 365,
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const dueOf = (kind: LegalKind, receivedAt: Date): Date => new Date(receivedAt.getTime() + HOURS[kind] * HOUR);
/** The last place on earth where a day ends (UTC−12). */
const LAST_ZONE = 'Etc/GMT+12';
/**
 * A deadline `days` away that we print as a day. It ends when that day has ended everywhere, so nobody is cut off on
 * their last day, wherever they are.
 */
export const deadlineIn = (days: number, now: Date): Date => new Date((Math.floor((now.getTime() - 12 * HOUR) / DAY) + days + 1) * DAY + 12 * HOUR - 1);
/** That day, the same for every reader. */
export const lastDay = (deadline: Date): string => inZone(LAST_ZONE, () => formatDate(deadline));
export const legalRef = (n: number): string => `LR-${String(n).padStart(3, '0')}`;

/** Why a decision can't be made on this kind of request, or null. The rules of section 64. */
export function decisionBlock(kind: LegalKind, d: LegalDecision, reviews: number): string | null {
  if (kind === 'copyright' && d === 'hide_in') return 'A copyright notice takes down only the part it names, everywhere. Choose “Remove the part it names”.';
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
  /** A copyright notice only: the part of the review it names, and who says they own the material. */
  part?: string;
  claimant?: string;
  claimantEmail?: string;
  words?: string;
}

/** The parts of a review a copyright notice can name, in the words its public page uses. */
export type CopyPart = 'title' | 'likes' | 'dislikes' | 'problem';
export const COPY_PARTS: [CopyPart, string][] = [
  ['title', 'Title'],
  ['likes', 'Does well'],
  ['dislikes', 'Lets them down'],
  ['problem', 'What changed'],
];
const isPart = (v: string): v is CopyPart => COPY_PARTS.some(([k]) => k === v);
export const partName = (p: CopyPart): string => COPY_PARTS.find(([k]) => k === p)![1];
/** The part as its writer reads it: “the title of your review”. */
export const yourPart = (p: CopyPart): string => (p === 'title' ? 'the title of your review' : `the “${partName(p)}” part of your review`);

interface CopyValues {
  part: CopyPart;
  claimant: string;
  email: string;
  words: string;
}

export interface LogValues {
  kind: LegalKind;
  sender: string;
  about: string;
  ask: string;
  receivedAt: Date;
  reviews: string[];
  copy: CopyValues | null;
}

function copyOf(f: LogForm, reviews: string[] | null, errors: FieldError[]): CopyValues | null {
  if (reviews && reviews.length !== 1) errors.push({ field: 'reviews', message: 'Name the one review the notice is about. Log a notice for each review.' });
  const part = f.part ?? '';
  if (!isPart(part)) errors.push({ field: 'part', message: 'Choose which part copies their material.' });
  const claimant = text('claimant', (f.claimant ?? '').replace(/\s+/g, ' '), LEGAL.nameMin, LEGAL.nameMax, 'the claimant’s name', errors);
  const email = normalizeEmail(f.claimantEmail ?? '');
  if (!email) errors.push({ field: 'claimantEmail', message: 'Enter the claimant’s email, like name@example.com.' });
  const words = text('words', f.words ?? '', LEGAL.wordsMin, LEGAL.wordsMax, 'what the claimant says, in their words', errors);
  return isPart(part) && email ? { part, claimant, email, words } : null;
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
  const copy = f.kind === 'copyright' ? copyOf(f, reviews, errors) : null;
  return errors.length ? { ok: false, errors } : { ok: true, value: { kind: f.kind as LegalKind, sender, about, ask, receivedAt, reviews: reviews!, copy } };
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
  // No order stands behind a copyright notice, so nothing can say not to tell them, and they need to hear to answer it.
  const mustTell = kind === 'copyright' && decision === 'remove' && !f.tell;
  if (mustTell) errors.push({ field: 'tell', message: 'The reviewer must hear about a copyright notice, so they can send a counter-notice. Turn on “Tell the reviewer”.' });
  const gag = f.tell || mustTell ? '' : text('gag', f.gag, LEGAL.gagMin, LEGAL.gagMax, 'the part of the order that says not to tell them', errors);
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

// ---- Asking the reviewer (L02) and copyright notices (L03, L04) ----------------------------------------

/** The summary of a business's claim, in words the reviewer will read. */
export function checkClaim(claim: string): Checked<{ claim: string }> {
  const errors: FieldError[] = [];
  const t = text('claim', claim, LEGAL.claimMin, LEGAL.claimMax, 'what the business claims', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { claim: t } };
}

/** The reviewer's side of a claim. */
export function checkAnswer(answer: string): Checked<{ answer: string }> {
  const errors: FieldError[] = [];
  const t = text('answer', answer, LEGAL.answerMin, LEGAL.answerMax, 'your side', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { answer: t } };
}

export function checkCounter(f: { counter: string; confirm: boolean }): Checked<{ counter: string }> {
  const errors: FieldError[] = [];
  const t = text('counter', f.counter, LEGAL.answerMin, LEGAL.answerMax, 'why the material is yours, or why you may use it', errors);
  if (!f.confirm) errors.push({ field: 'confirm', message: 'Confirm that the material is yours, or that you may use it.' });
  return errors.length ? { ok: false, errors } : { ok: true, value: { counter: t } };
}

export function checkCourt(court: string): Checked<{ court: string }> {
  const errors: FieldError[] = [];
  const t = text('court', court, LEGAL.courtMin, LEGAL.courtMax, 'the court and the case number', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { court: t } };
}

export type EvidenceType = 'application/pdf' | 'image/png' | 'image/jpeg';

/** What a file really is, from its first bytes. A name or a declared type can say anything. */
export function evidenceTypeOf(b: Uint8Array): EvidenceType | null {
  const starts = (sig: number[]) => sig.every((v, i) => b[i] === v);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  return null;
}

/** Why an evidence file can't be kept, or null. */
export function evidenceProblem(bytes: Uint8Array): string | null {
  if (bytes.length > LEGAL.fileMaxBytes) return 'This file is over 5 MB. Add a smaller one.';
  const type = evidenceTypeOf(bytes);
  if (!type) return 'We can open only PDF, JPG and PNG files.';
  // Nobody on the desk could open it, so it would count for nothing.
  if (type === 'application/pdf' && new TextDecoder('latin1').decode(bytes).includes('/Encrypt')) return 'This PDF asks for a password, so we can’t open it. Add a screenshot of it instead.';
  return null;
}

/** Where a copyright case stands, from its dates. */
export interface CopyStage {
  removedAt: Date | null;
  counterAt: Date | null;
  replyBy: Date | null;
  courtAt: Date | null;
  restoredAt: Date | null;
}

/** The claimant's 14 days have passed with no court case recorded: the part can go back up. */
export const canPutBack = (n: CopyStage, now: Date): boolean => !!n.counterAt && !!n.replyBy && !n.courtAt && !n.restoredAt && now.getTime() >= n.replyBy.getTime();
/** A court case can be recorded once a counter-notice came, until the part goes back up. */
export const canRecordCourt = (n: CopyStage): boolean => !!n.counterAt && !n.courtAt && !n.restoredAt;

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
