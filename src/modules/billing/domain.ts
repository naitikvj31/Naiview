/** Plans, prices, tax and dates (sections 4, 41 and 74). Pure, and in whole US cents throughout. */
import { type FieldError } from '../../platform/forms';
import { GST_STATES, readGstin } from '../../platform/gstin';
import type { FailReason } from '../../platform/payments';
import { charCount, normalizeEmail, num, tidyText } from '../../platform/text';
import { localDay, TEAM_ZONE } from '../../platform/zone';
import { type Buyer, type Interval, PLAN_IDS, type PaidPlan, type PlanId } from './tables';

const DAY = 86_400_000;

export interface Limits {
  seats: number;
  invitesPerMonth: number;
  automations: number;
  runsPerMonth: number;
}

/** Every plan in one place. Only what is built is here: a plan never sells something that isn't there yet. */
export const PLANS: Record<PlanId, { name: string; monthCents: number; limits: Limits }> = {
  free: { name: 'Free', monthCents: 0, limits: { seats: 1, invitesPerMonth: 50, automations: 1, runsPerMonth: 100 } },
  starter: { name: 'Starter', monthCents: 20_000, limits: { seats: 3, invitesPerMonth: 500, automations: 3, runsPerMonth: 1_000 } },
  growth: { name: 'Growth', monthCents: 60_000, limits: { seats: 10, invitesPerMonth: 3_000, automations: 10, runsPerMonth: 5_000 } },
  scale: { name: 'Scale', monthCents: 100_000, limits: { seats: 25, invitesPerMonth: 10_000, automations: 50, runsPerMonth: 50_000 } },
};

/** What every business could do before plans existed. Nobody has less until PLAN_LIMITS_FROM says so. */
const TODAY: Limits = { seats: 10, invitesPerMonth: 50, automations: 10, runsPerMonth: 100 };

export const LIMIT_LABEL: [keyof Limits, string][] = [
  ['invitesPerMonth', 'Review invites a month'],
  ['seats', 'Team places'],
  ['automations', 'Automations'],
  ['runsPerMonth', 'Automation runs a month'],
];

export function limitsFor(plan: PlanId, from: Date | null, now: Date): Limits {
  const own = PLANS[plan].limits;
  if (from && now >= from) return own;
  return Object.fromEntries(LIMIT_LABEL.map(([k]) => [k, Math.max(own[k], TODAY[k])])) as unknown as Limits;
}

export const BILLING = {
  /** Paid tools keep working this long after a failed renewal (the founder's decision, 22 Dec 2026). */
  graceDays: 7,
  /** Tries after the first, in days since it failed. All fall inside the grace. */
  retryDays: [1, 3, 6],
  /** India's central bank asks for notice at least 24 hours before a repeat charge. It goes out up to 48 hours before. */
  noticeHours: 48,
  noticeMinHours: 24,
  yearlyNoticeDays: 30,
  expiryNoticeDays: 30,
  /** An unused payment page closes after a day. */
  checkoutHours: 24,
  /** No answer from the payment company after this long counts as a failed charge. */
  silentDays: 3,
  refundDays: 60,
  /** Above this, all refunds of one payment together need a second person. */
  aloneCents: 50_000,
  checkoutsPerHour: 10,
  changesPerDay: 20,
  /** Tax records: 8 years from the end of the financial year they belong to. */
  keepYears: 8,
  keepUnpaidDays: 365,
  keepReasonDays: 365,
  keepEventDays: 400,
  /** A rate this many days old still serves, because none is published on weekends and holidays. */
  rateDays: 5,
} as const;

export const isPlan = (v: string): v is PlanId => (PLAN_IDS as readonly string[]).includes(v);
export const isPaid = (v: string): v is PaidPlan => isPlan(v) && v !== 'free';
export const isInterval = (v: string): v is Interval => v === 'month' || v === 'year';
export const rank = (p: PlanId): number => PLAN_IDS.indexOf(p);

/** A year costs this many months. */
export const YEAR_MONTHS = 10;
export const priceOf = (plan: PlanId, interval: Interval): number => PLANS[plan].monthCents * (interval === 'year' ? YEAR_MONTHS : 1);

/** "$708.00": invoices and checkouts always show both decimals. */
export function money(cents: number): string {
  const n = Math.abs(cents);
  return `${cents < 0 ? '−' : ''}$${num(Math.floor(n / 100))}.${String(n % 100).padStart(2, '0')}`;
}

export const per = (i: Interval): string => (i === 'year' ? 'a year' : 'a month');

/** a × b ÷ c to the nearest whole number, halves up, without ever leaving whole numbers. */
export function share(a: number, b: number, c: number): number {
  return Number((2n * BigInt(a) * BigInt(b) + BigInt(c)) / (2n * BigInt(c)));
}

// ---- Tax -------------------------------------------------------------------------------------------------

export interface Tax {
  cgst: number;
  sgst: number;
  igst: number;
}

/**
 * Indian GST at 18%, for a business in India with a GSTIN. The same state as ours: CGST and SGST at 9% each, rounded
 * alike because the two must be equal. Another state: IGST. Everyone else: none.
 */
export function taxOn(netCents: number, buyer: Pick<Buyer, 'country' | 'gstin'>, sellerGstin: string): Tax {
  if (buyer.country !== 'IN' || !buyer.gstin) return { cgst: 0, sgst: 0, igst: 0 };
  if (buyer.gstin.slice(0, 2) === sellerGstin.slice(0, 2)) {
    const half = share(netCents, 9, 100);
    return { cgst: half, sgst: half, igst: 0 };
  }
  return { cgst: 0, sgst: 0, igst: share(netCents, 18, 100) };
}

export interface Amounts {
  netCents: number;
  cgstCents: number;
  sgstCents: number;
  igstCents: number;
  totalCents: number;
}

export function amountsFor(netCents: number, buyer: Pick<Buyer, 'country' | 'gstin'>, sellerGstin: string): Amounts {
  const t = taxOn(netCents, buyer, sellerGstin);
  return { netCents, cgstCents: t.cgst, sgstCents: t.sgst, igstCents: t.igst, totalCents: netCents + t.cgst + t.sgst + t.igst };
}

/**
 * The part of a payment one refund gives back, tax and all. Each tax is worked out on everything refunded so far, so
 * refunds in pieces add up to exactly what was paid.
 */
export function refundPart(paid: Amounts, beforeCents: number, amountCents: number): Amounts {
  const upTo = (tax: number, refunded: number) => share(tax, refunded, paid.totalCents);
  const of = (tax: number) => upTo(tax, beforeCents + amountCents) - upTo(tax, beforeCents);
  const cgst = of(paid.cgstCents);
  const igst = of(paid.igstCents);
  return { netCents: amountCents - 2 * cgst - igst, cgstCents: cgst, sgstCents: cgst, igstCents: igst, totalCents: amountCents };
}

export const taxOf = (a: Amounts): number => a.cgstCents + a.sgstCents + a.igstCents;

/** Paise for a total in cents at a rate in rupees × 10,000. */
export const inPaise = (cents: number, rateE4: number): number => share(cents, rateE4, 10_000);

/** "₹59,613.60", grouped as India does. */
export const rupees = (paise: number): string => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const rateText = (rateE4: number): string => `₹${(rateE4 / 10_000).toFixed(4)}`;

/** "84.2" or "84.2015" to rupees × 10,000. Null when it isn't a believable rate. */
export function readRate(raw: string): number | null {
  const m = /^(\d{2,3})(?:\.(\d{1,4}))?$/.exec(raw.trim());
  return m ? Number(m[1]) * 10_000 + Number((m[2] ?? '').padEnd(4, '0')) : null;
}

// ---- Dates -----------------------------------------------------------------------------------------------

/** The next renewal: the same day of the month, or the month's last day when it has no such day. */
export function nextEnd(from: Date, anchorDay: number, interval: Interval): Date {
  const months = from.getUTCMonth() + (interval === 'year' ? 12 : 1);
  const year = from.getUTCFullYear();
  const last = new Date(Date.UTC(year, months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, months, Math.min(anchorDay, last), from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds(), from.getUTCMilliseconds()));
}

export interface Proration {
  daysLeft: number;
  days: number;
  netCents: number;
}

/** Moving up now costs the difference in price for the days left, today included. */
export function prorate(from: PaidPlan, to: PaidPlan, interval: Interval, start: Date, end: Date, now: Date): Proration {
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY));
  const daysLeft = Math.min(days, Math.max(1, Math.ceil((end.getTime() - now.getTime()) / DAY)));
  return { days, daysLeft, netCents: share(priceOf(to, interval) - priceOf(from, interval), daysLeft, days) };
}

/** When the grace's next try is, or null when none is left. */
export function retryAt(failedAt: Date, tries: number): Date | null {
  const d = BILLING.retryDays[tries];
  return d === undefined ? null : new Date(failedAt.getTime() + d * DAY);
}

/** The end of the last month a card works, from "2027-01". */
export function expiryEnd(yyyyMm: string): Date {
  const [y, m] = yyyyMm.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1));
}

/** India's financial year, April to March, as an invoice number writes it: "26-27". Indian law sets the day, so Indian time does. */
export function financialYear(at: Date): string {
  const [y, m] = localDay(at, TEAM_ZONE).split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Records from before this moment may go: their financial year ended more than 8 years ago. */
export function keepSince(now: Date): Date {
  const [y, m] = localDay(now, TEAM_ZONE).split('-').map(Number) as [number, number];
  return new Date(Date.UTC((m >= 4 ? y : y - 1) - BILLING.keepYears, 3, 1) - 330 * 60_000);
}

export const invoiceNumber = (series: string, seq: number): string => `${series}/${String(seq).padStart(4, '0')}`;
/** The number in an address: slashes would split the path. */
export const numberSlug = (number: string): string => number.replace(/\//g, '-');
export const numberFromSlug = (slug: string): string | null => {
  const m = /^(NV|CN)-(\d{2}-\d{2})-(\d{4,7})$/.exec(slug);
  return m ? `${m[1]}/${m[2]}/${m[3]}` : null;
};

// ---- Forms -----------------------------------------------------------------------------------------------

const COUNTRY_CODES =
  'AD AE AF AG AI AL AM AO AR AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GG GH GI GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS YE ZA ZM ZW'.split(' ');
const REGION = new Intl.DisplayNames('en', { type: 'region' });
export const countryName = (code: string): string => REGION.of(code) ?? code;
/** India first, then the rest by name. */
export const COUNTRIES: [string, string][] = COUNTRY_CODES.map((c): [string, string] => [c, countryName(c)]).sort((a, b) => (a[0] === 'IN' ? -1 : b[0] === 'IN' ? 1 : a[1].localeCompare(b[1])));
export const STATES: [string, string][] = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]));

export interface DetailsForm {
  legalName: string;
  address: string;
  country: string;
  state: string;
  gstin: string;
  email: string;
}

const LINE = (s: string) => s.replace(/\s+/g, ' ').trim();

export function checkDetails(f: DetailsForm): { ok: true; value: Buyer & { email: string } } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const legalName = LINE(f.legalName);
  const address = LINE(f.address);
  if (charCount(legalName) < 2 || charCount(legalName) > 100) errors.push({ field: 'legalName', message: 'Enter the legal name, 2 to 100 characters.' });
  if (charCount(address) < 10 || charCount(address) > 200) errors.push({ field: 'address', message: 'Enter the address, 10 to 200 characters.' });
  const india = f.country === 'IN';
  if (!COUNTRY_CODES.includes(f.country)) errors.push({ field: 'country', message: 'Choose a country.' });
  if (india && !GST_STATES[f.state]) errors.push({ field: 'state', message: 'Choose a state.' });
  let gstin: string | null = null;
  if (f.gstin.trim()) {
    const g = readGstin(f.gstin);
    if (!india) errors.push({ field: 'gstin', message: 'Only a business in India has a GSTIN. Clear it, or choose India.' });
    else if (!g.ok) {
      errors.push({
        field: 'gstin',
        message: { format: 'A GSTIN has 15 characters: 2 digits for the state, your 10-character PAN, then 3 more.', state: 'The first 2 digits aren’t a state code.', check: 'One character is wrong: the last one doesn’t fit the rest.' }[g.why],
      });
    } else if (GST_STATES[f.state] && g.state !== f.state) errors.push({ field: 'gstin', message: `This GSTIN is for ${GST_STATES[g.state]}, and you chose ${GST_STATES[f.state]}.` });
    else gstin = g.gstin;
  }
  const email = normalizeEmail(f.email);
  if (!email) errors.push({ field: 'email', message: 'Check the email. It should look like accounts@company.com.' });
  return errors.length || !email ? { ok: false, errors } : { ok: true, value: { legalName, address, country: f.country, state: india ? f.state : null, gstin, email } };
}

export const LEAVE_REASONS: [string, string][] = [
  ['price', 'Too expensive'],
  ['feature', 'Missing a feature'],
  ['reviews', 'Not getting enough reviews'],
  ['moving', 'Moving to another tool'],
  ['short', 'Only needed it for a while'],
  ['other', 'Something else'],
];
export const NOTE_MAX = 300;

export const REFUND_REASON: Record<'twice' | 'after_cancel' | 'other', string> = { twice: 'Charged twice', after_cancel: 'Charged after cancelling', other: 'Something else' };
export type RefundReason = keyof typeof REFUND_REASON;

export function checkRefundAsk(f: { reason: string; note: string }): { ok: true; reason: RefundReason; note: string | null } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const note = tidyText(f.note);
  if (!Object.hasOwn(REFUND_REASON, f.reason)) errors.push({ field: 'reason', message: 'Choose a reason.' });
  if (charCount(note) > 500) errors.push({ field: 'note', message: 'Keep the note under 500 characters.' });
  else if (f.reason === 'other' && charCount(note) < 20) errors.push({ field: 'note', message: 'Tell us what happened, in 20 characters or more.' });
  return errors.length ? { ok: false, errors } : { ok: true, reason: f.reason as RefundReason, note: note || null };
}

/** "$100", "100.50" to cents. */
export function readCents(raw: string): number | null {
  const m = /^\$?(\d{1,6})(?:\.(\d{1,2}))?$/.exec(raw.replace(/,/g, '').trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

/** Why a payment failed, in words for the owner. */
const FAIL_TEXT: Record<FailReason | 'no_answer', string> = {
  declined: 'The bank declined it',
  expired: 'The card or UPI mandate has expired',
  limit: 'It is over the limit your bank allows',
  cancelled: 'It was cancelled at the bank',
  other: 'The payment company couldn’t take it',
  no_answer: 'The payment company didn’t answer',
};
export const failText = (r: string | null): string => FAIL_TEXT[r as FailReason] ?? FAIL_TEXT.other;

/** A saved way to pay is shown by its label, so a label that could hold a full card number or a UPI ID is never kept. */
export const safeLabel = (label: string): string => (/\d{5}|\d[ -]?\d{4}[ -]?\d|@/.test(label) || label.length > 40 ? 'Saved payment method' : label);
