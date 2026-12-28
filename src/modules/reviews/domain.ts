/** Writing a review, step by step (section 48): options, rules and every message. Pure functions only. */
import type { FieldError } from '../../platform/forms';
import { charCount, containsContactDetails, hostBelongsTo, mostlyCapitals, num, tidyText } from '../../platform/text';
import { addWorkingDays } from '../../platform/zone';
import { type ExtraAnswer, extraAnswersOf, type ExtraQuestion } from './question-rules';
import type { DecisionAction, EditReason, PartRatings, ProofAnswer, ProofType, ReportReason, ReviewerBadge, ReviewWords } from './tables';

export type Opt = [value: string, label: string];

export const RELATIONSHIP: (company: string) => Opt[] = (company) => [
  ['use_now', 'I use it now'],
  ['used_before', 'I used it before'],
  ['employee', `I work for ${company}`],
  ['competitor', 'I work for a competitor or reseller'],
];
export const ROLES: Opt[] = [
  ['owner', 'Owner or founder'],
  ['manager', 'Manager'],
  ['user', 'Everyday user'],
  ['admin', 'Admin or IT'],
  ['consultant', 'Consultant or partner'],
  ['other', 'Other'],
];
export const FREQUENCY: Opt[] = [
  ['daily', 'Every day'],
  ['weekly', 'A few times a week'],
  ['monthly', 'A few times a month'],
  ['rarely', 'Less often'],
];
export const DURATION: Opt[] = [
  ['lt1m', 'Under 1 month'],
  ['1_6m', '1–6 months'],
  ['6_12m', '6–12 months'],
  ['1_2y', '1–2 years'],
  ['2y_plus', '2+ years'],
];
export const COMPANY_SIZE: Opt[] = [
  ['1_10', '1–10 people'],
  ['11_50', '11–50 people'],
  ['51_200', '51–200 people'],
  ['201_1000', '201–1,000 people'],
  ['1000_plus', 'More than 1,000 people'],
];
export const INDUSTRY: Opt[] = [
  ['retail', 'Retail'],
  ['manufacturing', 'Manufacturing'],
  ['real_estate', 'Real estate'],
  ['it', 'IT and software'],
  ['education', 'Education'],
  ['healthcare', 'Healthcare'],
  ['finance', 'Finance and insurance'],
  ['logistics', 'Logistics'],
  ['hospitality', 'Hospitality'],
  ['marketing', 'Marketing and media'],
  ['services', 'Professional services'],
  ['other', 'Other'],
];
export const PARTS: [keyof PartRatings, string][] = [
  ['ease_of_use', 'Everyday use'],
  ['support', 'Support'],
  ['value', 'Value for money'],
  ['features', 'Features'],
  ['setup', 'Getting started'],
];
/** Star meanings (section 48). */
export const STAR_WORDS: Record<number, [string, string]> = {
  5: ['Excellent', 'Hard to fault for what we need'],
  4: ['Good', 'Works well, with small problems'],
  3: ['Average', 'Does the job, with clear gaps'],
  2: ['Below average', 'Works, but problems cost us time'],
  1: ['Poor', 'Doesn’t do the job for us'],
};
export const DISPLAY: Opt[] = [
  ['full', 'Full name'],
  ['first_initial', 'First name and initial'],
  ['anonymous', 'No name, only your role and company size'],
];

const LIMITS = {
  title: [10, 80],
  likes: [40, 2000],
  dislikes: [20, 2000],
  problem: [0, 2000],
} as const;

// ---- Parts taken down after a copyright notice -----------------------------------------------------

export type ReviewPart = 'title' | 'likes' | 'dislikes' | 'problem';
export const PART_COLUMN = { title: 'title', likes: 'likesText', dislikes: 'dislikesText', problem: 'problemText' } as const;
/** What the review shows in the part's place while it is down. Only the legal desk can change a part that reads this. */
export const COPY_NOTE = 'Removed after a copyright notice.';
export const partsDown = (r: Record<(typeof PART_COLUMN)[ReviewPart], string>): ReviewPart[] => (Object.keys(PART_COLUMN) as ReviewPart[]).filter((p) => r[PART_COLUMN[p]] === COPY_NOTE);
/** The writer's new words, with the note kept wherever a part is down. */
export const keepDown = <T extends Record<ReviewPart, string>>(words: T, down: readonly ReviewPart[]): T => ({ ...words, ...Object.fromEntries(down.map((p) => [p, COPY_NOTE])) });
/** Why a person reads a new review first: words this writer sent about this product before are down for copyright. */
export const PART_DOWN = 'PART_DOWN';

// ---- Editing a published review (section 53) -------------------------------------------------------

/** Up to this many edits in EDIT_WINDOW_DAYS. A new edit replaces one still being checked, and still counts. */
export const EDITS_ALLOWED = 3;
export const EDIT_WINDOW_DAYS = 30;
/** Stars raised this soon after the business replied: a moderator looks first. */
export const STARS_AFTER_REPLY_DAYS = 30;

export const EDIT_REASON_OPTS: (company: string) => [EditReason, string][] = (company) => [
  ['mistake', 'I fixed a mistake or added detail'],
  ['changed', 'My experience changed'],
  ['fixed', 'The business fixed a problem I mentioned'],
  ['asked', `${company} asked me to update it`],
];

export interface EditForm {
  rating: string;
  likes: string;
  dislikes: string;
  reason: string;
  offered: string;
}

export type EditCheck =
  | { ok: true; value: ReviewWords & { reason: EditReason } }
  | { ok: false; errors: FieldError[] }
  /** The business offered something: the edit stops here and is never published. */
  | { ok: false; offered: true };

/** The edit form's rules: the same text rules as the review form, a reason, and nothing offered for it. */
export function validateEdit(f: EditForm, live: ReviewWords, company: string): EditCheck {
  const errors: StepError[] = [];
  if (!/^[1-5]$/.test(f.rating)) errors.push({ step: 0, field: 'rating', message: 'Choose an overall star rating.' });
  const likesDown = live.likes === COPY_NOTE;
  const dislikesDown = live.dislikes === COPY_NOTE;
  const likes = likesDown ? COPY_NOTE : tidyText(f.likes);
  const dislikes = dislikesDown ? COPY_NOTE : tidyText(f.dislikes);
  if (!likesDown) textRule(errors, 'likes', likes, 'Tell us what it does well, in at least 40 characters.');
  if (!dislikesDown) textRule(errors, 'dislikes', dislikes, 'Tell us where it lets you down, in at least 20 characters.');
  const reason = EDIT_REASON_OPTS(company).find(([k]) => k === f.reason)?.[0];
  if (!reason) errors.push({ step: 0, field: 'reason', message: 'Choose why you’re editing.' });
  else if (reason === 'asked') {
    if (f.offered === 'yes') return { ok: false, offered: true };
    if (f.offered !== 'no') errors.push({ step: 0, field: 'offered', message: `Tell us whether ${company} offered or gave you anything.` });
  }
  const value = { rating: Number(f.rating), likes, dislikes };
  if (!errors.length && value.rating === live.rating && likes === live.likes && dislikes === live.dislikes) {
    errors.push({ step: 0, field: likesDown ? 'rating' : 'likes', message: 'Nothing has changed yet. Change the stars or the words, then send.' });
  }
  if (errors.length) return { ok: false, errors: errors.map(({ field, message }) => ({ field, message })) };
  return { ok: true, value: { ...value, reason: reason! } };
}

export const STEPS = ['About you', 'What works', 'Rate each part', 'In your words', 'Check and send'] as const;

/** One tap per need. A need left blank or never needed is not an answer. */
export const NEED_ANSWERS: Opt[] = [
  ['yes', 'Works'],
  ['no', 'Doesn’t work'],
  ['na', 'Didn’t need it'],
];

/** Thumbs on the product's own features: optional, and up to this many in one review (section 48). */
export const FEATURE_THUMBS_MAX = 5;
export const THUMB_ANSWERS: Opt[] = [
  ['up', 'Liked it'],
  ['down', 'Didn’t like it'],
  ['na', 'Didn’t use it'],
];

export interface ReviewForm {
  relationship: string;
  role: string;
  frequency: string;
  duration: string;
  companySize: string;
  industry: string;
  /** By need id. */
  needs: Record<string, string>;
  rating: string;
  parts: Record<string, string>;
  /** By the feature's words. */
  features: Record<string, string>;
  /** The question bank's extra questions, by question id. */
  extras: Record<string, string>;
  recommend: string;
  title: string;
  likes: string;
  dislikes: string;
  problem: string;
  outsideReward: string;
  display: string;
  honest: boolean;
}

export const EMPTY_FORM: ReviewForm = {
  relationship: '', role: '', frequency: '', duration: '', companySize: '', industry: '', needs: {}, rating: '',
  parts: {}, features: {}, extras: {}, recommend: '', title: '', likes: '', dislikes: '', problem: '', outsideReward: '',
  display: '', honest: false,
};

export interface ValidReview {
  relationship: 'use_now' | 'used_before';
  role: string;
  frequency: string;
  duration: string;
  companySize: string | null;
  industry: string | null;
  needAnswers: Record<string, boolean>;
  rating: number;
  parts: PartRatings;
  featureThumbs: Record<string, boolean>;
  extraAnswers: ExtraAnswer[];
  recommend: number;
  title: string;
  likes: string;
  dislikes: string;
  problem: string;
  display: 'full' | 'first_initial' | 'anonymous';
}

export interface StepError extends FieldError {
  step: number;
}

const has = (opts: Opt[], v: string) => opts.some(([k]) => k === v);

function textRule(errors: StepError[], field: 'title' | 'likes' | 'dislikes' | 'problem', value: string, tooShort: string) {
  const [min, max] = LIMITS[field];
  const n = charCount(value);
  if (n < min) errors.push({ step: 4, field, message: tooShort });
  else if (n > max) errors.push({ step: 4, field, message: `Keep this under ${num(max)} characters. It has ${num(n)}.` });
  else if (containsContactDetails(value)) errors.push({ step: 4, field, message: 'Remove phone numbers, email addresses and links. Reviews are public.' });
  // The note must always mean the legal desk took the part down.
  else if (value === COPY_NOTE) errors.push({ step: 4, field, message: 'Write this in your own words.' });
  else if (mostlyCapitals(value)) errors.push({ step: 4, field, message: 'Write in normal sentences, not mostly capital letters.' });
}

/**
 * Every rule in section 48, enforced on the server with the same messages the form shows.
 * Errors come back in step order, so "Send" can jump to the first step with a problem.
 */
export function validateReview(
  f: ReviewForm,
  names: { product: string; company: string },
  needIds: string[] = [],
  features: readonly string[] = [],
  /** Parts down after a copyright notice: they hold the note, so the text rules don't apply. */
  down: readonly ReviewPart[] = [],
  /** The question bank's questions on this form. All optional; an answer to any other is ignored. */
  extras: readonly ExtraQuestion[] = [],
): { ok: true; value: ValidReview } | { ok: false; errors: StepError[] } {
  const errors: StepError[] = [];
  const P = names.product;

  // Step 1: about you
  if (!f.relationship || !has(RELATIONSHIP(names.company), f.relationship)) {
    errors.push({ step: 1, field: 'relationship', message: `Choose how you know ${P}.` });
  } else if (f.relationship === 'employee' || f.relationship === 'competitor') {
    errors.push({
      step: 1,
      field: 'relationship',
      message: `People who work for ${names.company}, a competitor or a reseller can’t review ${P}. Thank you for being honest.`,
    });
  }
  if (!has(ROLES, f.role)) errors.push({ step: 1, field: 'role', message: 'Choose your role with it.' });
  if (!has(FREQUENCY, f.frequency)) errors.push({ step: 1, field: 'frequency', message: 'Choose how often you use it.' });
  if (!has(DURATION, f.duration)) errors.push({ step: 1, field: 'duration', message: 'Choose how long you have used it.' });
  else if (f.duration === 'lt1m') {
    errors.push({ step: 1, field: 'duration', message: `Use ${P} for at least a month before you review it, so your review can help others.` });
  }
  if (f.companySize && !has(COMPANY_SIZE, f.companySize)) errors.push({ step: 1, field: 'companySize', message: 'Choose a company size from the list.' });
  if (f.industry && !has(INDUSTRY, f.industry)) errors.push({ step: 1, field: 'industry', message: 'Choose an industry from the list.' });

  // Step 2: does it do the job? Needs are optional; only this category's needs count.
  const needAnswers: Record<string, boolean> = {};
  for (const id of needIds) {
    const v = f.needs[id];
    if (v === 'yes' || v === 'no') needAnswers[id] = v === 'yes';
  }
  const rating = Number(f.rating);
  if (!/^[1-5]$/.test(f.rating)) errors.push({ step: 2, field: 'rating', message: 'Choose an overall star rating.' });
  const recommend = Number(f.recommend);
  if (!/^(10|[0-9])$/.test(f.recommend)) errors.push({ step: 2, field: 'recommend', message: 'Choose how strongly you recommend it, from 0 to 10.' });

  // Step 3: each part
  const parts = {} as PartRatings;
  for (const [key, label] of PARTS) {
    const v = f.parts[key] ?? '';
    if (v === 'na') parts[key] = 0;
    else if (/^[1-5]$/.test(v)) parts[key] = Number(v);
    else errors.push({ step: 3, field: `part_${key}`, message: `Rate ${label.toLowerCase()}, or choose Didn’t use it.` });
  }
  // Only the product's current features count; a thumb on anything else is ignored.
  const featureThumbs: Record<string, boolean> = {};
  for (const name of features) {
    const v = f.features[name];
    if (v === 'up' || v === 'down') featureThumbs[name] = v === 'up';
  }
  const thumbs = Object.keys(featureThumbs).length;
  if (thumbs > FEATURE_THUMBS_MAX) {
    errors.push({ step: 3, field: 'features', message: `Rate up to ${FEATURE_THUMBS_MAX} features. You rated ${thumbs}: choose Didn’t use it for the rest.` });
  }

  // Step 4: in the reviewer's words
  const title = tidyText(f.title).replace(/\n+/g, ' ');
  const likes = tidyText(f.likes);
  const dislikes = tidyText(f.dislikes);
  const problem = tidyText(f.problem);
  if (!down.includes('title')) textRule(errors, 'title', title, 'Write a title of 10 to 80 characters.');
  if (!down.includes('likes')) textRule(errors, 'likes', likes, 'Tell us what it does well, in at least 40 characters.');
  if (!down.includes('dislikes')) textRule(errors, 'dislikes', dislikes, 'Tell us where it lets you down, in at least 20 characters.');
  if (!down.includes('problem')) textRule(errors, 'problem', problem, '');

  // Step 5: outside rewards, name and send
  if (f.outsideReward !== 'no' && f.outsideReward !== 'yes') {
    errors.push({ step: 5, field: 'outsideReward', message: 'Tell us whether anyone outside NaiView gave you anything for this review.' });
  } else if (f.outsideReward === 'yes') {
    errors.push({ step: 5, field: 'outsideReward', message: 'Reviews with a reward from outside NaiView can’t be published. Thank you for telling us.' });
  }
  if (!has(DISPLAY, f.display)) errors.push({ step: 5, field: 'display', message: 'Choose how your name shows.' });
  if (!f.honest) errors.push({ step: 5, field: 'honest', message: 'Tick the box to confirm this review is honest and your own.' });

  if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.step - b.step) };
  return {
    ok: true,
    value: {
      relationship: f.relationship as ValidReview['relationship'],
      role: f.role,
      frequency: f.frequency,
      duration: f.duration,
      companySize: f.companySize || null,
      industry: f.industry || null,
      needAnswers,
      rating,
      parts,
      featureThumbs,
      extraAnswers: extraAnswersOf(extras, f.extras),
      recommend,
      title,
      likes,
      dislikes,
      problem,
      display: f.display as ValidReview['display'],
    },
  };
}

/** Stars and the 0-10 answer disagree: shown as a warning, never a block (section 48). */
export function starsDisagree(rating: number, recommend: number): boolean {
  return (rating >= 4 && recommend <= 4) || (rating <= 2 && recommend >= 8);
}

export interface Suggestion {
  key: string;
  label: string;
  done: boolean;
}

/** The five live writing suggestions. They never block sending. */
export function writingSuggestions(f: Pick<ReviewForm, 'title' | 'likes' | 'dislikes' | 'problem'>): { items: Suggestion[]; label: string; done: number } {
  const both = `${f.likes} ${f.problem}`;
  const items: Suggestion[] = [
    { key: 'example', label: 'Give a real example: a number, a time or a task', done: /\d|\bhours?\b|\bdays?\b|\bweeks?\b|\bminutes?\b|\btask/i.test(both) },
    { key: 'who', label: 'Say who uses it and what for', done: /\b(we|our|team|i use|my team|sales|staff|accounts|support)\b/i.test(both) },
    { key: 'dislike', label: 'Name one thing that lets you down', done: charCount(f.dislikes) >= 20 },
    { key: 'clean', label: 'No contact details or links', done: !containsContactDetails([f.title, f.likes, f.dislikes, f.problem].join(' ')) },
    { key: 'long', label: 'Aim for 300 characters or more in total', done: charCount(f.likes) + charCount(f.dislikes) + charCount(f.problem) >= 300 },
  ];
  const done = items.filter((i) => i.done).length;
  const label = done >= 5 ? 'Very helpful' : done >= 3 ? 'Good' : 'Getting started';
  return { items, label, done };
}

export function labelOf(opts: Opt[], v: string | null | undefined): string | null {
  return opts.find(([k]) => k === v)?.[1] ?? null;
}

export const REPLY_MIN = 20;
export const REPLY_MAX = 2000;

/** Reply rate (section 11): shown on the product page, never used in ranking. */
export const REPLY_RATE = { windowDays: 365, graceDays: 2, minReviews: 3 } as const;

/**
 * Share of reviews answered within two days, over the last 12 months. A review younger than two days
 * is left out until its two days are up. Null when too few reviews count for the number to mean much.
 */
export function replyRate(rows: { publishedAt: Date; repliedAt: Date | null }[], now: Date): number | null {
  const day = 86_400_000;
  const from = now.getTime() - REPLY_RATE.windowDays * day;
  const to = now.getTime() - REPLY_RATE.graceDays * day;
  const counted = rows.filter((r) => r.publishedAt.getTime() >= from && r.publishedAt.getTime() <= to);
  if (counted.length < REPLY_RATE.minReviews) return null;
  const quick = counted.filter((r) => r.repliedAt && r.repliedAt.getTime() - r.publishedAt.getTime() <= REPLY_RATE.graceDays * day).length;
  return Math.round((quick / counted.length) * 100);
}

/** Asking for a review or rating to change, in either word order, within one sentence. */
const ASKS_FOR_CHANGE =
  /\b(chang|updat|edit|remov|delet|rais|improv|increas|revis|withdraw|take down)\w*\b[^.!?\n]{0,40}\b(review|rating|stars?)\b|\b(review|rating|stars?)\b[^.!?\n]{0,40}\b(chang|updat|edit|remov|delet|rais|improv|increas|revis|withdraw|take down)/i;
const OFFERS = /\b(refund|discount|gift|voucher|cash ?back|coupon|credit|reward|compensat\w*|free (month|months|plan|upgrade|subscription|year))\b|₹|\brs\.? ?\d|\binr\b|\$ ?\d/i;
// "FIR" (a police report) only in capitals: in Hinglish "fir" means "then".
const THREATS = /\b(sue|suing|legal action|legal notice|lawyer|defamation|police|court)\b/i;
const POLICE_REPORT = /\bFIR\b/;

/**
 * Section 11: a business's reply passes the same policy check as reviews. No personal data or contact
 * details, no threats, and nothing offered in exchange for changing or removing a review. Asking a
 * reviewer to look again after a fix is fine; paying them to is not.
 */
export function checkReply(text: string): FieldError[] {
  const n = charCount(text);
  const err = (message: string): FieldError[] => [{ field: 'reply', message }];
  if (n < REPLY_MIN) return err(`Write at least ${REPLY_MIN} characters.`);
  if (n > REPLY_MAX) return err(`Keep it under ${num(REPLY_MAX)} characters.`);
  if (containsContactDetails(text)) return err('Remove phone numbers, emails and links. Buyers reach you through the website buttons on your page.');
  if (THREATS.test(text) || POLICE_REPORT.test(text)) return err('Replies can’t threaten the reviewer. If a review breaks a rule, report it instead.');
  if (ASKS_FOR_CHANGE.test(text) && OFFERS.test(text)) return err('Replies can’t offer anything in exchange for changing or removing a review.');
  if (mostlyCapitals(text)) return err('Write in normal sentence case, not capitals.');
  return [];
}

// ---- Reports on published reviews (section 49 K04, section 26) ------------------------------------

/** A review's public id: 8 lowercase letters or digits (randomId(8)). Checked before any lookup. */
export const isPublicId = (v: string | undefined): v is string => !!v && /^[0-9a-z]{8}$/.test(v);

export const REPORT_MIN = 20;
export const REPORT_MAX = 500;

/** What each reason means, in the words the form shows. */
export const REPORT_REASON_TEXT: Record<ReportReason, string> = {
  fake: 'It looks fake, or the writer never used this product',
  conflict: 'Written by the business, its staff or a competitor',
  personal_data: 'It shares someone’s personal details',
  abuse: 'Threats, hate or harassment',
  wrong_product: 'It is about a different product or company',
  other: 'It breaks another review guideline',
  not_customer: 'The writer was never our customer',
  duplicate: 'The same person reviewed us more than once',
  extortion: 'The writer asked for money or favours to change it',
};

/** The same reasons in a few words, for the desk's tables. */
export const REPORT_REASON_SHORT: Record<ReportReason, string> = {
  fake: 'It looks fake',
  conflict: 'Business, staff or a rival',
  personal_data: 'Shares personal details',
  abuse: 'Threats, hate or harassment',
  wrong_product: 'About a different product',
  other: 'Another guideline',
  not_customer: 'Never their customer',
  duplicate: 'Same person reviewed twice',
  extortion: 'Asked for money or favours',
};

/** Reasons a member of the public can pick, and reasons the reviewed business can pick. */
export const MEMBER_REASONS = ['fake', 'conflict', 'personal_data', 'abuse', 'wrong_product', 'other'] as const satisfies readonly ReportReason[];
export const VENDOR_REASONS = ['not_customer', 'conflict', 'duplicate', 'wrong_product', 'personal_data', 'abuse', 'extortion'] as const satisfies readonly ReportReason[];

/** Personal data, threats and extortion are decided within 24 hours (section 26). */
export function reportPriority(reason: ReportReason): 'urgent' | 'standard' {
  return reason === 'personal_data' || reason === 'abuse' || reason === 'extortion' ? 'urgent' : 'standard';
}

/** When the Trust desk must decide: 24 hours for urgent reports, else 5 working days. */
export function reportDueAt(now: Date, priority: 'urgent' | 'standard'): Date {
  return priority === 'urgent' ? new Date(now.getTime() + 24 * 3_600_000) : addWorkingDays(now, 5);
}

/** Removal requests from a business: 7 days for the reviewer to answer, then 3 working days for a senior to decide. */
export const REQUEST = { answerDays: 7, decideDays: 3, answerMax: 1000, pauseAfter: 5, pauseDays: 30 } as const;

export function requestDates(now: Date): { respondBy: Date; dueAt: Date } {
  const respondBy = new Date(now.getTime() + REQUEST.answerDays * 86_400_000);
  return { respondBy, dueAt: addWorkingDays(respondBy, REQUEST.decideDays) };
}

export function checkReport(input: { reason: string; details: string }, allowed: readonly ReportReason[]): FieldError[] {
  const errors: FieldError[] = [];
  if (!(allowed as readonly string[]).includes(input.reason)) errors.push({ field: 'reason', message: 'Choose what is wrong with this review.' });
  const n = charCount(input.details);
  if (n < REPORT_MIN) errors.push({ field: 'details', message: `Tell us what is wrong in at least ${REPORT_MIN} characters, so the person checking knows where to look.` });
  else if (n > REPORT_MAX) errors.push({ field: 'details', message: `Keep it under ${REPORT_MAX} characters.` });
  return errors;
}

/** How much a review counts in rankings, by verification level (section 8). */
export function trustWeight(level: number): number {
  return [0.5, 0.8, 1.0, 1.2][Math.max(0, Math.min(3, level))]!;
}

const PROOF_LABEL: Record<string, string> = {
  work_email: 'work email',
  linkedin: 'LinkedIn',
  invoice: 'invoice',
  order: 'order',
  vendor_invite: 'vendor invite',
  screenshot: 'screenshot',
};

/** How the proof is named on a review's chip: "invoice", "work email"… */
export function proofOf(r: { proofMethod: string | null }): string {
  return PROOF_LABEL[r.proofMethod ?? ''] ?? 'proof of use';
}

/** The proof line an email shows for a published review, in the words of its chip. */
export function proofLine(r: { verificationLevel: number; proofMethod: string | null }): string {
  if (r.verificationLevel >= 3) return `Proof of use · ${proofOf(r)}`;
  if (r.verificationLevel === 2) return `Verified · ${proofOf(r)}`;
  if (r.verificationLevel === 1) return 'Email confirmed';
  return 'Not verified yet';
}

// ---- Proof of use ---------------------------------------------------------------------------------

export const PROOF = { maxBytes: 5 * 1024 * 1024, filesPerHour: 20, draftHours: 24, maxDays: 30 } as const;

/** What a file really is, from its first bytes. A name or a declared type can say anything. */
export function proofTypeOf(b: Uint8Array): ProofType | null {
  const starts = (sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

const FILE_KIND: Record<ProofType, string> = { 'application/pdf': 'PDF', 'image/png': 'PNG picture', 'image/jpeg': 'JPG picture', 'image/webp': 'WebP picture' };

/** "PDF, 210 KB": all we show of a file. Its name is never kept, because names often hold personal details. */
export function describeFile(p: { contentType: ProofType; size: number }): string {
  const size = p.size >= 1_000_000 ? `${(p.size / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(p.size / 1000))} KB`;
  return `${FILE_KIND[p.contentType]}, ${size}`;
}

// ---- A person decides ------------------------------------------------------------------------------

export const DESK = {
  dueHours: 24,
  claimMinutes: 30,
  /** Reviews riskier than this go to a senior moderator. */
  seniorRisk: 60,
  fixDays: 30,
  proofDays: 14,
  appealDays: 30,
} as const;

/** Reason codes, in the words the desk shows. The email's words for each are in views/email. */
export const DECISION_REASONS = {
  personal_info: 'Contact details in the text',
  no_proof: 'No proof that they use it',
  off_topic: 'Not about their own experience',
  abuse: 'Abuse, hate or threats',
  wrong_product: 'About a different product or company',
  conflict: 'Works for the business, or competes with it',
  incentive_hidden: 'Got a reward and didn’t say so',
  fake: 'Not written by a real user',
} as const;
export type DecisionReason = keyof typeof DECISION_REASONS;

/** Stored for a removal a court or government ordered (Y07). Not a guideline reason: it can't be chosen on the desk or appealed. */
export const ORDER_REASON = 'legal_order';

/** What a reviewer can put right, and what they can't. */
export const FIX_REASONS = ['personal_info', 'no_proof', 'off_topic', 'abuse'] as const satisfies readonly DecisionReason[];
export const REJECT_REASONS = ['fake', 'conflict', 'incentive_hidden', 'wrong_product', 'off_topic', 'abuse'] as const satisfies readonly DecisionReason[];

export interface DecisionForm {
  action: string;
  proof: string;
  fixReason: string;
  rejectReason: string;
  note: string;
  teamNote: string;
}

export interface ValidDecision {
  action: DecisionAction;
  proof: ProofAnswer | null;
  reason: DecisionReason | null;
  note: string;
  teamNote: string;
}

const NOTE_MAX = 1000;

export function checkDecision(f: DecisionForm, ctx: { hasProof: boolean; appeal: boolean; product: string }): { ok: true; value: ValidDecision } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const allowed: DecisionAction[] = ctx.appeal ? ['publish', 'reject'] : ['publish', 'fix', 'reject'];
  const action = allowed.find((a) => a === f.action);
  if (!action) errors.push({ field: 'action', message: 'Choose what happens to this review.' });

  const proof = ctx.hasProof ? ((['invoice', 'screenshot', 'no'] as const).find((a) => a === f.proof) ?? null) : null;
  if (ctx.hasProof && !proof && action !== 'reject') errors.push({ field: 'proof', message: `Open the proof and say if it shows they use ${ctx.product}.` });

  let reason: DecisionReason | null = null;
  // An appeal answers in the moderator's own words; the first decision already named the reason.
  if (!ctx.appeal && action === 'fix') {
    reason = FIX_REASONS.find((r) => r === f.fixReason) ?? null;
    if (!reason) errors.push({ field: 'fixReason', message: 'Choose what they need to change.' });
    else if (reason === 'no_proof' && proof && proof !== 'no') errors.push({ field: 'fixReason', message: 'You said the file shows they use it. Choose another reason.' });
  }
  if (!ctx.appeal && action === 'reject') {
    reason = REJECT_REASONS.find((r) => r === f.rejectReason) ?? null;
    if (!reason) errors.push({ field: 'rejectReason', message: 'Choose why it can’t be published.' });
  }

  const note = tidyText(f.note);
  const teamNote = tidyText(f.teamNote);
  if (ctx.appeal && charCount(note) < 20) errors.push({ field: 'note', message: 'Explain your answer in at least 20 characters. The reviewer reads it.' });
  if (charCount(note) > NOTE_MAX) errors.push({ field: 'note', message: `Keep the note under ${num(NOTE_MAX)} characters.` });
  if (charCount(teamNote) > NOTE_MAX) errors.push({ field: 'teamNote', message: `Keep the note under ${num(NOTE_MAX)} characters.` });
  if (errors.length || !action) return { ok: false, errors };
  return { ok: true, value: { action, proof, reason, note, teamNote } };
}

export const APPEAL_MIN = 20;
export const APPEAL_MAX = 1000;

export function checkAppeal(body: string): FieldError[] {
  const n = charCount(body);
  if (n < APPEAL_MIN) return [{ field: 'body', message: `Tell us what we got wrong, in at least ${APPEAL_MIN} characters.` }];
  if (n > APPEAL_MAX) return [{ field: 'body', message: `Keep it under ${num(APPEAL_MAX)} characters.` }];
  return [];
}

// ---- Reports, decided (section 26) -----------------------------------------------------------------

/**
 * What a person can do about a reported review. Hiding is for while privacy or safety may be at risk and leaves the
 * reports open; the other three close every open report on the review.
 */
const REPORT_OUTCOMES = ['keep', 'hide', 'change', 'remove'] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

/** What a writer can put right in a published review, and what takes it down for good. */
export const CHANGE_REASONS = ['personal_info', 'abuse', 'off_topic'] as const satisfies readonly DecisionReason[];
export const REMOVE_REASONS = ['fake', 'conflict', 'incentive_hidden', 'wrong_product', 'personal_info', 'abuse', 'off_topic'] as const satisfies readonly DecisionReason[];

export interface ReportDecisionForm {
  outcome: string;
  reason: string;
  note: string;
  teamNote: string;
}

export interface ValidReportDecision {
  outcome: ReportOutcome;
  reason: DecisionReason | null;
  note: string;
  teamNote: string;
}

const PART_MAX = 120;

/**
 * `canHide`: the review is live and a report says it shares personal details, threatens or asks for money.
 * `waitingUntil`: a removal request's reviewer still has time to answer, so nothing but hiding can be decided yet.
 */
export function checkReportDecision(
  f: ReportDecisionForm,
  ctx: { canHide: boolean; waitingUntil: string | null },
): { ok: true; value: ValidReportDecision } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const outcome = REPORT_OUTCOMES.find((o) => o === f.outcome);
  if (!outcome) errors.push({ field: 'outcome', message: 'Choose what happens to this review.' });
  else if (outcome === 'hide' && !ctx.canHide) errors.push({ field: 'outcome', message: 'Hide first only a live review reported for personal details, threats or money asked.' });
  else if (outcome !== 'hide' && ctx.waitingUntil) errors.push({ field: 'outcome', message: `The reviewer can answer until ${ctx.waitingUntil}. Until then you can only hide it.` });

  const pick = (list: readonly DecisionReason[]) => list.find((r) => r === f.reason) ?? null;
  const reason = outcome === 'change' ? pick(CHANGE_REASONS) : outcome === 'remove' ? pick(REMOVE_REASONS) : null;
  if ((outcome === 'change' || outcome === 'remove') && !reason) errors.push({ field: 'reason', message: 'Choose the rule it breaks.' });

  const note = tidyText(f.note);
  const teamNote = tidyText(f.teamNote);
  const n = charCount(note);
  if (outcome === 'hide') {
    if (n < 3 || n > PART_MAX) errors.push({ field: 'note', message: `Say what it shows, such as “someone’s phone number”, in under ${PART_MAX} characters.` });
  } else if (n < 20) errors.push({ field: 'note', message: 'Explain why in at least 20 characters. Both sides read it.' });
  else if (n > NOTE_MAX) errors.push({ field: 'note', message: `Keep it under ${num(NOTE_MAX)} characters.` });
  if (charCount(teamNote) > NOTE_MAX) errors.push({ field: 'teamNote', message: `Keep the note under ${num(NOTE_MAX)} characters.` });
  if (errors.length || !outcome) return { ok: false, errors };
  return { ok: true, value: { outcome, reason, note, teamNote } };
}

/** Why a review is gone, as its public note says it. The date is written in by the caller. */
const PUBLIC_REASON: Record<(typeof REMOVE_REASONS)[number], (product: string) => string> = {
  fake: (p) => `the writer didn’t use ${p}`,
  conflict: () => 'the writer works for, or competes with, this business',
  incentive_hidden: () => 'the writer got something for it and didn’t say so',
  wrong_product: () => 'it was about a different product or company',
  personal_info: () => 'it shared someone’s contact details',
  abuse: () => 'it contained abuse, hate or threats',
  off_topic: () => 'it wasn’t about the writer’s own experience',
};

export function publicNote(reason: (typeof REMOVE_REASONS)[number], product: string, date: string): string {
  return `A review was removed here on ${date} because ${PUBLIC_REASON[reason](product)}.`;
}

export function checkAnswer(text: string): FieldError[] {
  return charCount(text) > REQUEST.answerMax ? [{ field: 'answer', message: `Keep it under ${num(REQUEST.answerMax)} characters.` }] : [];
}

/** How a review, a decision and an appeal are named to people: "R-8F2K04XA". */
export const reviewRef = (publicId: string): string => `R-${publicId.toUpperCase()}`;
export const decisionRef = (publicId: string): string => `D-${publicId.toUpperCase()}`;
export const appealRef = (publicId: string): string => `P-${publicId.toUpperCase()}`;

/** A report's short reference for emails and support, from its id. */
export function reportRef(id: string): string {
  return `T-${id.replace(/-/g, '').slice(-6).toUpperCase()}`;
}

/** A business's report is a removal request, and is named as one: "Q-3T8B9A". */
export function requestRef(id: string): string {
  return `Q-${id.replace(/-/g, '').slice(-6).toUpperCase()}`;
}

export function isOwnCompany(viewer: { emailDomain: string }, listing: { websiteDomain: string }): boolean {
  return hostBelongsTo(viewer.emailDomain, listing.websiteDomain);
}

// ---- Reviewer badges (section 49) ------------------------------------------------------------------

/** What each badge is called and its rule, as the reviewer and the public badges page show it. */
export const BADGE_RULES: Record<ReviewerBadge, { name: string; rule: string }> = {
  first_review: { name: 'First review', rule: 'Your first review is live.' },
  trusted: { name: 'Trusted reviewer', rule: 'Level 2: 3 live reviews with proof of use, none removed. Level 3: 10 live reviews, most with proof of use, none removed.' },
  category_expert: { name: 'Category expert', rule: '5 live reviews with proof of use in one category, more helpful to buyers than the category’s typical review.' },
  helpful_voice: { name: 'Helpful voice', rule: '100 helpful votes from other buyers.' },
};

/** What the badge rules read from a reviewer's reviews. */
export interface ReviewerFacts {
  live: number;
  liveWithProof: number;
  removed: number;
  helpful: number;
  /** Categories the reviewer has live reviews in; the median is filled only where 5 have proof. */
  categories: { id: string; name: string; withProof: number; helpfulAvg: number; median: number | null }[];
}

export interface EarnedBadge {
  badge: ReviewerBadge;
  scope: string;
  level: number;
}

/** Every badge a reviewer meets the rule for now. */
export function badgesMet(f: ReviewerFacts): EarnedBadge[] {
  const out: EarnedBadge[] = [];
  if (f.live >= 1) out.push({ badge: 'first_review', scope: '', level: 1 });
  if (f.removed === 0) {
    if (f.live >= 10 && f.liveWithProof * 2 > f.live) out.push({ badge: 'trusted', scope: '', level: 3 });
    else if (f.liveWithProof >= 3) out.push({ badge: 'trusted', scope: '', level: 2 });
  }
  for (const c of f.categories) {
    if (c.withProof >= 5 && c.median !== null && c.helpfulAvg > c.median) out.push({ badge: 'category_expert', scope: c.id, level: 1 });
  }
  if (f.helpful >= 100) out.push({ badge: 'helpful_voice', scope: '', level: 1 });
  return out;
}

/** How far the reviewer is from each badge's next step, for their own page. */
export function badgeProgress(f: ReviewerFacts, trustedLevel: number): Record<ReviewerBadge, { done: number; of: number; note?: string }> {
  const best = Math.max(0, ...f.categories.map((c) => c.withProof));
  return {
    first_review: { done: Math.min(f.live, 1), of: 1 },
    trusted:
      f.removed > 0
        ? { done: Math.min(f.liveWithProof, 3), of: 3, note: 'Not while one of your reviews is removed.' }
        : trustedLevel >= 2
          ? { done: Math.min(f.live, 10), of: 10, note: 'For level 3, most of them with proof of use.' }
          : { done: Math.min(f.liveWithProof, 3), of: 3 },
    category_expert: { done: Math.min(best, 5), of: 5 },
    helpful_voice: { done: Math.min(f.helpful, 100), of: 100 },
  };
}

/** The badge's full name: “Trusted reviewer, level 2”, “Category expert: CRM”. */
export function badgeName(b: EarnedBadge, categoryName?: string): string {
  const name = BADGE_RULES[b.badge].name;
  if (b.badge === 'trusted') return `${name}, level ${b.level}`;
  if (b.badge === 'category_expert') return `${name}: ${categoryName ?? 'a category'}`;
  return name;
}

/** Why it was earned, as the C22 email says it after “Hi Aarav,”. */
export function badgeReason(b: EarnedBadge, categoryName?: string): string {
  if (b.badge === 'first_review') return 'your first review is live';
  if (b.badge === 'trusted') return b.level >= 3 ? 'you have 10 live reviews, most with proof of use, and none was removed' : '3 of your live reviews have proof of use, and none was removed';
  if (b.badge === 'category_expert') return `5 of your live reviews in ${categoryName ?? 'one category'} have proof of use, and buyers find them more helpful than most`;
  return 'other buyers have marked your reviews helpful 100 times';
}
